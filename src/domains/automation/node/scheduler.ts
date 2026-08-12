// src/domains/automation/node/scheduler.ts
// 自动化调度器。对照 08 计划功能 8 + WorkBuddy 子系统⑬。
// 30s 扫描一次，对 next_run <= now 的 cron 自动化触发执行。
// cron 解析：5 段 "分 时 日 月 周"，支持 * / 数字 / */n / a-b / a,b。

import {
  listEnabledCronAutomations, listEnabledIntervalAutomations, listEnabledOnceAutomations,
  listDueAutomations, updateAutomation, createRun, finishRun, type Automation, type RunStatus,
} from "./store.ts";
import { createConversation, appendMessage, getMessages } from "../../session/node/store.ts";
import { provider } from "../../../agent/provider.ts";

let timer: ReturnType<typeof setInterval> | null = null;

/** 简单 cron 字段匹配：field 是 cron 段，value 是当前值 */
function matchField(field: string, value: number): boolean {
  if (field === "*") return true;
  if (field.startsWith("*/")) {
    const step = parseInt(field.slice(2), 10);
    return step > 0 && value % step === 0;
  }
  if (field.includes(",")) {
    return field.split(",").some((f) => matchField(f, value));
  }
  if (field.includes("-")) {
    const [a, b] = field.split("-").map(Number);
    return value >= a && value <= b;
  }
  return parseInt(field, 10) === value;
}

/** 判断 cron 表达式是否匹配给定时间 */
export function matchCron(expr: string, d: Date): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [m, h, dom, mon, dow] = parts;
  return matchField(m, d.getMinutes()) &&
    matchField(h, d.getHours()) &&
    matchField(dom, d.getDate()) &&
    matchField(mon, d.getMonth() + 1) &&
    matchField(dow, d.getDay());
}

/** 计算从 from 之后下一个匹配 cron 的时间（分钟级，最多扫 7 天） */
export function nextCronTime(expr: string, from: Date): Date | null {
  const t = new Date(from);
  t.setSeconds(0, 0);
  t.setMinutes(t.getMinutes() + 1); // 从下一分钟开始
  const limit = from.getTime() + 7 * 24 * 60 * 60 * 1000;
  while (t.getTime() < limit) {
    if (matchCron(expr, t)) return t;
    t.setMinutes(t.getMinutes() + 1);
  }
  return null;
}

/** 检查自动化是否在有效日期范围内 */
function isWithinValidity(a: Automation, now: number): boolean {
  if (a.validFrom && now < a.validFrom) return false;
  if (a.validUntil && now > a.validUntil) return false;
  return true;
}

/** 自动化完成后的通知送达机制 (Sprint 3 Task 5) */
function notifyAutomationResult(a: Automation, status: RunStatus, summary: string | null): void {
  // 1. Webhook 通知（10s 超时，失败仅记日志不阻塞）
  if (a.actionConfig?.webhookUrl) {
    const url = a.actionConfig.webhookUrl;
    try {
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          automationId: a.id,
          automationName: a.name,
          status,
          summary,
          finishedAt: Date.now(),
        }),
        signal: AbortSignal.timeout(10000),
      }).catch((err) => {
        console.error(`[automation-webhook] Webhook 通知发送失败 (${url}):`, err.message);
      });
    } catch (e) {
      console.error("[automation-webhook] Webhook 通知抛出异常:", e);
    }
  }

  // 2. 微信推送通道
  if (a.pushToWxmp) {
    try {
      fetch("http://127.0.0.1:18000/wxmp-push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `[自动化运行完成] ${a.name}`,
          summary: summary || "无执行摘要",
          status,
        }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => {
        // 静默降级
      });
    } catch {}
  }
}

/** 执行自动化并把对话落库（user 提示词 + assistant 回复），供手动触发与调度共用。 */
export async function runAutomationWithPersistence(a: Automation, convId: string, runId: string): Promise<void> {
  const prompt = a.actionType === "skill"
    ? `【执行技能】${a.actionConfig.skill || ""}`
    : (a.prompt || a.actionConfig.prompt || "");
  if (!prompt) {
    finishRun(runId, "completed", "无提示词，跳过");
    notifyAutomationResult(a, "completed", "无提示词，跳过");
    return;
  }
  // 落库用户提示词（与正常聊天 /api/prompt 一致）
  appendMessage(convId, "user", prompt);
  // 挂接消息持久化（assistant / 工具调用落库到 SQLite）
  const unsub = await provider.attachPersistence(convId);
  try {
    await provider.prompt(convId, prompt, { mode: "craft", permission: a.permission || "default" });
    await new Promise((r) => setTimeout(r, 3000));
    const msgs = getMessages(convId);
    const last = msgs.filter((m) => m.role === "assistant").pop();
    const sum = last?.content ? last.content.slice(0, 60) : "已触发执行";
    finishRun(runId, "completed", sum);
    notifyAutomationResult(a, "completed", sum);
  } catch (e) {
    const errText = (e as Error).message;
    finishRun(runId, "failed", errText);
    notifyAutomationResult(a, "failed", errText);
  } finally {
    setTimeout(() => { try { unsub(); } catch {} }, 20000);
  }
}

/** 触发执行一个自动化：创建临时会话 → 落库执行 → 记录运行结果 */
async function executeAutomation(a: Automation): Promise<void> {
  if (!a.prompt && !a.actionConfig.prompt && a.actionType !== "skill") return;
  const conv = createConversation(`[自动] ${a.name}`, "automation", a.workspaceId);
  const run = createRun(a.id, conv.id);
  await runAutomationWithPersistence(a, conv.id, run.id);
}

/** 初始化自动化的 next_run */
export function initAutomationNextRun(a: Automation): void {
  if (!a.enabled || a.triggerType !== "cron") return;
  const now = Date.now();
  if (!isWithinValidity(a, now)) return;
  if (a.scheduleType === "once") {
    const t = a.triggerConfig.onceAt;
    if (t && t > now) updateAutomation(a.id, { nextRun: t });
    else if (t && t <= now) updateAutomation(a.id, { nextRun: null, enabled: false });
  } else if (a.scheduleType === "interval") {
    const mins = a.triggerConfig.intervalMinutes ?? 30;
    updateAutomation(a.id, { nextRun: now + mins * 60 * 1000 });
  } else if (a.scheduleType === "cron" && a.triggerConfig.cron) {
    const nt = nextCronTime(a.triggerConfig.cron, new Date());
    if (nt) updateAutomation(a.id, { nextRun: nt.getTime() });
  }
}

// file_watch 防抖记录表（id -> timestamp）
const watchTimer = new Map<string, number>();

function matchGlobPattern(filename: string, pattern?: string): boolean {
  if (!pattern || pattern === "*" || pattern === "*.*") return true;
  const regexStr = "^" + pattern.replace(/\./g, "\\.").replace(/\*/g, ".*") + "$";
  return new RegExp(regexStr, "i").test(filename);
}

/** 5s 轮询检测 file_watch 文件改动 */
async function checkFileWatchAutomations(): Promise<void> {
  const { listEnabledFileWatchAutomations } = await import("./store.ts");
  const watchList = listEnabledFileWatchAutomations();
  const now = Date.now();

  for (const a of watchList) {
    const watchPath = a.triggerConfig.path;
    if (!watchPath) continue;

    try {
      const stat = await Deno.stat(watchPath).catch(() => null);
      if (!stat) continue;

      let latestMtime = stat.mtime ? stat.mtime.getTime() : 0;

      if (stat.isDirectory) {
        for await (const entry of Deno.readDir(watchPath)) {
          if (entry.isFile && matchGlobPattern(entry.name, a.triggerConfig.pattern)) {
            const entryStat = await Deno.stat(`${watchPath}/${entry.name}`).catch(() => null);
            if (entryStat && entryStat.mtime) {
              latestMtime = Math.max(latestMtime, entryStat.mtime.getTime());
            }
          }
        }
      }

      const lastTrigger = watchTimer.get(a.id) || a.lastRun || 0;
      // 防抖去重：最新修改时间晚于上次触发时间，且距离上次触发间隔超过 10 秒
      if (latestMtime > lastTrigger && (now - lastTrigger > 10000)) {
        console.log(`[file_watch] 检测到文件变更触发自动化: ${a.name} (路径: ${watchPath})`);
        watchTimer.set(a.id, now);
        updateAutomation(a.id, { lastRun: now });
        await executeAutomation(a);
      }
    } catch (e) {
      console.error(`[file_watch] 监听路径 ${watchPath} 异常:`, e);
    }
  }
}

let fileWatchTimer: ReturnType<typeof setInterval> | null = null;

/** 启动调度器（应用启动时调用一次） */
export function startScheduler(): void {
  if (timer !== null) return;
  // 初始化所有启用自动化的 next_run（若为空）
  for (const a of listEnabledCronAutomations()) {
    if (a.nextRun === null) initAutomationNextRun(a);
  }
  for (const a of listEnabledIntervalAutomations()) {
    if (a.nextRun === null) initAutomationNextRun(a);
  }
  for (const a of listEnabledOnceAutomations()) {
    if (a.nextRun === null) initAutomationNextRun(a);
  }
  timer = setInterval(async () => {
    const now = Date.now();
    const due = listDueAutomations(now).filter((a) => isWithinValidity(a, now));
    for (const a of due) {
      console.log(`[scheduler] 触发自动化: ${a.name}`);
      await executeAutomation(a);
      // 更新 lastRun / nextRun
      if (a.scheduleType === "once") {
        updateAutomation(a.id, { lastRun: now, nextRun: null, enabled: false });
      } else if (a.scheduleType === "interval") {
        const mins = a.triggerConfig.intervalMinutes ?? 30;
        updateAutomation(a.id, { lastRun: now, nextRun: now + mins * 60 * 1000 });
      } else {
        const nt = a.triggerConfig.cron ? nextCronTime(a.triggerConfig.cron, new Date(now)) : null;
        updateAutomation(a.id, { lastRun: now, nextRun: nt ? nt.getTime() : null });
      }
    }
  }, 30000);

  // 5s 轮询检测 file_watch
  fileWatchTimer = setInterval(() => {
    checkFileWatchAutomations().catch((e) => console.error("[file_watch] 错误:", e));
  }, 5000);

  console.log("[scheduler] 自动化调度器已启动（Cron 30s 扫描，FileWatch 5s 扫描）");
}

export function stopScheduler(): void {
  if (timer !== null) { clearInterval(timer); timer = null; }
  if (fileWatchTimer !== null) { clearInterval(fileWatchTimer); fileWatchTimer = null; }
}
