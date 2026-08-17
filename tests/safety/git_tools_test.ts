// tests/safety/git_tools_test.ts
// git 工具安全与行为锁定：路径消毒（目录穿越/绝对路径/Shell 注入一律拒绝）、
// 空提交信息拦截、工作空间解析（会话绑定目录优先于 cwd）、真实仓库读写闭环。
// 消毒类用例不 spawn git，任何权限下都跑；集成用例在无 --allow-run 时自动 ignore。

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { useSandboxHome } from "../support/sandbox.ts";
import { sessionContext } from "../../src/infra/context.ts";

const sandbox = useSandboxHome();
const db = await sandbox.ready;
// HOME 已指向沙箱后再加载（git.ts 经 db.ts 在会话内查工作空间）
const git = await import("../../src/agent/tools/git.ts");

/** 探测当前权限是否允许 spawn git（无 --allow-run 时返回 false） */
async function canSpawnGit(): Promise<boolean> {
  try {
    const cmd = new Deno.Command("git", { args: ["--version"], stdout: "piped" });
    return (await cmd.output()).success;
  } catch {
    return false;
  }
}
const spawnable = await canSpawnGit();

/** 提取工具返回的首条文本内容（类型收窄：content 可能是 text 或 image） */
function textOf(r: { content: Array<{ type: string; text?: string }> }): string {
  const c = r.content[0];
  assert.equal(c.type, "text");
  assert.ok(typeof c.text === "string");
  return c.text;
}

Deno.test("git_diff 路径消毒：拒绝目录穿越", async () => {
  await assert.rejects(
    () => git.gitDiffTool.execute("t1", { path: "../../etc/passwd" } as never),
    /非法路径参数/,
  );
});

Deno.test("git_diff 路径消毒：拒绝绝对路径", async () => {
  await assert.rejects(
    () => git.gitDiffTool.execute("t2", { path: "/etc/hosts" } as never),
    /非法路径参数/,
  );
});

Deno.test("git_diff 路径消毒：拒绝 Shell 注入符号", async () => {
  for (const evil of ["a;rm -rf /", "a && b", "a | b", "a>b", "a`id`", "a$(id)", "a\nb"]) {
    await assert.rejects(
      () => git.gitDiffTool.execute("t3", { path: evil } as never),
      /非法路径参数/,
    );
  }
});

Deno.test("git_commit：空提交信息直接拦截，不触发任何 git 命令", async () => {
  const r = await git.gitCommitTool.execute("t4", { message: "   " });
  assert.ok(textOf(r).includes("不能为空"));
});

Deno.test({
  name: "git 工具集成：工作空间解析 + status/diff/log 只读 + commit 写入",
  ignore: !spawnable,
  fn: async () => {
    // 建真实临时仓库
    const repoDir = join(sandbox.home, "repo");
    await Deno.mkdir(repoDir);
    const sh = async (...args: string[]) => {
      const cmd = new Deno.Command("git", {
        args, cwd: repoDir, stdout: "piped", stderr: "piped",
      });
      const { code, stderr } = await cmd.output();
      if (code !== 0) throw new Error(`git ${args.join(" ")}: ${new TextDecoder().decode(stderr)}`);
    };
    await sh("init");
    await sh("config", "user.email", "test@pi-a.local");
    await sh("config", "user.name", "pi-a-test");
    await Deno.writeTextFile(join(repoDir, "a.txt"), "line1\n");
    await sh("add", "-A");
    await sh("commit", "-m", "init: first commit");

    // 会话绑定该工作空间
    const wsId = crypto.randomUUID();
    const convId = crypto.randomUUID();
    db.prepare(
      "INSERT INTO workspaces (id, name, dir_path, last_opened_at, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run(wsId, "test-ws", repoDir, Date.now(), Date.now());
    db.prepare(
      "INSERT INTO conversations (id, title, category, created_at, updated_at, workspace_id) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(convId, "git 测试会话", "assistant", Date.now(), Date.now(), wsId);

    const run = <T>(fn: () => Promise<T>) => sessionContext.run({ sessionId: convId }, fn);

    // 工作空间解析：details.cwd 必须是绑定的仓库目录
    const status = await run(() => git.gitStatusTool.execute("t5", {}));
    assert.equal((status.details as { cwd: string }).cwd, repoDir);

    // diff：干净树无差异 → 命令成功无输出；改文件后指定相对路径可见差异
    const clean = await run(() => git.gitDiffTool.execute("t6", {}));
    assert.ok(!textOf(clean).startsWith("❌"), `干净树不应报错: ${textOf(clean)}`);
    await Deno.writeTextFile(join(repoDir, "a.txt"), "line1\nline2 modified\n");
    const diff = await run(() => git.gitDiffTool.execute("t7", { path: "a.txt" }));
    assert.ok(textOf(diff).includes("+line2 modified"), `应包含新增行: ${textOf(diff).slice(0, 200)}`);

    // log：单行格式含初始提交
    const log = await run(() => git.gitLogTool.execute("t8", { oneline: true, maxCount: 5 }));
    assert.ok(textOf(log).includes("init: first commit"));

    // commit：默认 addAll，提交后 log 可见
    const commit = await run(() => git.gitCommitTool.execute("t9", { message: "test: pi-a 自动化提交" }));
    assert.ok(!textOf(commit).startsWith("❌"), `提交不应失败: ${textOf(commit)}`);
    const log2 = await run(() => git.gitLogTool.execute("t10", { oneline: true, maxCount: 1 }));
    assert.ok(textOf(log2).includes("test: pi-a 自动化提交"));
  },
});
