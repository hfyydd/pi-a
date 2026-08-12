// src/agent/tools/git.ts
// Git 集成工具集（对标 Codex）：git_status, git_diff, git_log (只读) 与 git_commit (写操作)

import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { getDb } from "../../infra/db.ts";
import { sessionContext } from "../../infra/context.ts";

/** 获取当前会话绑定的工作空间目录 */
function getWorkspaceDir(): string {
  const sessionId = sessionContext.getStore()?.sessionId;
  let workspaceDir = Deno.cwd();
  if (sessionId) {
    try {
      const db = getDb();
      const conv = db.prepare("SELECT workspace_id FROM conversations WHERE id = ?").get(sessionId) as
        | { workspace_id?: string }
        | undefined;
      if (conv?.workspace_id) {
        const ws = db.prepare("SELECT dir_path FROM workspaces WHERE id = ?").get(conv.workspace_id) as
          | { dir_path: string }
          | undefined;
        if (ws?.dir_path) {
          workspaceDir = ws.dir_path;
        }
      }
    } catch (e) {
      console.error("[git-tool] 获取工作空间路径失败:", e);
    }
  }
  return workspaceDir;
}

/** 路径安全检查：防止 `..` 越界或 Shell 符号注入 */
function sanitizePathArg(path?: string): string | null {
  if (!path) return null;
  const trimmed = path.trim();
  if (trimmed.includes("..") || trimmed.startsWith("/") || /[;&|><$`\n\r]/.test(trimmed)) {
    throw new Error(`非法路径参数 "${trimmed}"：禁止包含 ".."、绝对路径或 Shell 危险符号`);
  }
  return trimmed;
}

/** 执行 git 命令（无 shell 逃逸，参数原生传递） */
async function runGitCmd(args: string[], cwd: string): Promise<string> {
  try {
    const cmd = new Deno.Command("git", {
      args,
      cwd,
      stdout: "piped",
      stderr: "piped",
    });
    const { code, stdout, stderr } = await cmd.output();
    const outText = new TextDecoder().decode(stdout).trim();
    const errText = new TextDecoder().decode(stderr).trim();
    if (code !== 0) {
      return `❌ git ${args[0]} 失败 (code ${code}):\n${errText || outText || "无详细错误信息"}`;
    }
    return outText || errText || "(命令执行成功，无终端输出)";
  } catch (e) {
    return `❌ git 执行抛出异常: ${(e as Error).message}`;
  }
}

// 1. git_status
const gitStatusSchema = Type.Object({
  short: Type.Optional(Type.Boolean({ description: "是否使用简短格式 output (-s)" })),
});

export const gitStatusTool: AgentTool<typeof gitStatusSchema, any> = {
  name: "git_status",
  label: "Git 状态查看",
  description: "查看当前工作空间 Git 仓的变更状态（只读）。",
  parameters: gitStatusSchema,
  execute: async (_id, p) => {
    const cwd = getWorkspaceDir();
    const args = p.short ? ["status", "-s"] : ["status"];
    const text = await runGitCmd(args, cwd);
    return { content: [{ type: "text", text }], details: { cwd } };
  },
};

// 2. git_diff
const gitDiffSchema = Type.Object({
  staged: Type.Optional(Type.Boolean({ description: "是否查看已暂存的变动 (--staged)" })),
  path: Type.Optional(Type.String({ description: "可选：特定相对路径" })),
});

export const gitDiffTool: AgentTool<typeof gitDiffSchema, any> = {
  name: "git_diff",
  label: "Git Diff 变动对比",
  description: "查看当前工作空间的 Git 差异（只读）。",
  parameters: gitDiffSchema,
  execute: async (_id, p) => {
    const cwd = getWorkspaceDir();
    const args = ["diff"];
    if (p.staged) args.push("--staged");
    if (p.path) {
      const cleanPath = sanitizePathArg(p.path);
      if (cleanPath) args.push("--", cleanPath);
    }
    const text = await runGitCmd(args, cwd);
    return { content: [{ type: "text", text }], details: { cwd } };
  },
};

// 3. git_log
const gitLogSchema = Type.Object({
  maxCount: Type.Optional(Type.Number({ description: "要查看的最大提交记录数（默认 10，上限 50）" })),
  oneline: Type.Optional(Type.Boolean({ description: "是否使用单行简短格式 (--oneline)" })),
});

export const gitLogTool: AgentTool<typeof gitLogSchema, any> = {
  name: "git_log",
  label: "Git 提交历史",
  description: "查看当前工作空间最近的 Git 提交日志（只读）。",
  parameters: gitLogSchema,
  execute: async (_id, p) => {
    const cwd = getWorkspaceDir();
    const count = Math.min(Math.max(1, p.maxCount ?? 10), 50);
    const args = ["log", `-n${count}`];
    if (p.oneline) args.push("--oneline");
    const text = await runGitCmd(args, cwd);
    return { content: [{ type: "text", text }], details: { cwd } };
  },
};

// 4. git_commit
const gitCommitSchema = Type.Object({
  message: Type.String({ description: "提交日志信息 (commit message)" }),
  addAll: Type.Optional(Type.Boolean({ description: "提交前是否自动 git add -A 暂存所有变更（默认 true）" })),
});

export const gitCommitTool: AgentTool<typeof gitCommitSchema, any> = {
  name: "git_commit",
  label: "Git 提交操作",
  description: "将已修改文件提交至 Git 仓库（写操作，需权限确认）。",
  parameters: gitCommitSchema,
  execute: async (_id, p) => {
    const cwd = getWorkspaceDir();
    const msg = p.message?.trim();
    if (!msg) {
      return { content: [{ type: "text", text: "❌ Commit 消息不能为空" }], details: { error: true } };
    }

    const addAll = p.addAll !== false;
    if (addAll) {
      const addRes = await runGitCmd(["add", "-A"], cwd);
      if (addRes.startsWith("❌")) {
        return { content: [{ type: "text", text: `git add 失败:\n${addRes}` }], details: { error: true } };
      }
    }

    const text = await runGitCmd(["commit", "-m", msg], cwd);
    return { content: [{ type: "text", text }], details: { cwd } };
  },
};
