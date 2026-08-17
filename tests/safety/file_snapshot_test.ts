// tests/safety/file_snapshot_test.ts
// 快照与撤销链路的行为锁定：墓碑（新建文件撤销=删除）、内容回滚、
// 「撤销到此处」按最早后置快照还原、会话过滤。
// 全程运行在临时 HOME 沙箱，不触碰真实 ~/.pi-a。

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { useSandboxHome } from "../support/sandbox.ts";

const sandbox = useSandboxHome();
await sandbox.ready;
// HOME 已指向沙箱后再加载（SNAP_DIR 在模块顶层读取 HOME）
const snap = await import("../../src/infra/file_snapshot.ts");

/** 等待系统时钟走到下一毫秒，保证快照 createdAt 严格递增、测试确定性 */
async function nextMs(): Promise<number> {
  const start = Date.now();
  while (Date.now() === start) await new Promise((r) => setTimeout(r, 1));
  return Date.now();
}

Deno.test("墓碑快照：不存在的文件记空快照路径，撤销时删除新建文件", async () => {
  const p = join(sandbox.home, "tombstone-new-file.txt");

  const before = await snap.snapshotFile(p, "sess-tomb");
 assert.ok(before, "不存在的文件应记录墓碑快照而非返回 null");
  assert.equal(before.snapshotPath, "", "墓碑快照的 snapshotPath 应为空");
  assert.equal(before.originalPath, p);

  await Deno.writeTextFile(p, "后来写入的内容");
  await snap.revertFileSnapshot(before.id);
  await assert.rejects(() => Deno.stat(p), "墓碑撤销应删除新建文件");
});

Deno.test("内容快照：存在的文件复制旧内容，撤销时还原", async () => {
  const p = join(sandbox.home, "existing-file.txt");
  await Deno.writeTextFile(p, "旧内容 v1");

  const s = await snap.snapshotFile(p, "sess-content");
  assert.ok(s);
  assert.notEqual(s.snapshotPath, "", "已存在文件应有实体快照文件");

  await Deno.writeTextFile(p, "新内容 v2");
  await snap.revertFileSnapshot(s.id);
  assert.equal(await Deno.readTextFile(p), "旧内容 v1");
});

Deno.test("revertSnapshotsAfter：还原到时间点状态（最早后置快照捕获该状态）", async () => {
  const p = join(sandbox.home, "multi-write.txt");
  const q = join(sandbox.home, "created-then-reverted.txt");

  // 引擎契约：每次写入前先快照。模拟「T 时刻发出消息，随后消息产生两次写入」：
  // 基线 v1 → T → 快照A(捕获v1) → 写v2 → 快照B(捕获v2) → 写v3
  await Deno.writeTextFile(p, "v1");
  await nextMs();
  const t = await nextMs(); // T：此刻之后的所有写入都要被撤销
  await nextMs();
  const snapA = await snap.snapshotFile(p, "sess-multi");
  assert.ok(snapA);
  await Deno.writeTextFile(p, "v2");
  await nextMs();
  const snapB = await snap.snapshotFile(p, "sess-multi");
  assert.ok(snapB);
  await Deno.writeTextFile(p, "v3");
  await nextMs();

  // T 之后还新建了 q（墓碑 → 写入）
  const qTomb = await snap.snapshotFile(q, "sess-multi");
  assert.ok(qTomb);
  await nextMs();
  await Deno.writeTextFile(q, "不该存在");

  const result = await snap.revertSnapshotsAfter(t, "sess-multi");

  // p 应回到 T 时刻状态 = v1（快照A 捕获的是 T 后首次写入前的内容）
  assert.equal(await Deno.readTextFile(p), "v1");
  // q 的墓碑在 T 之后，撤销应删除它
  await assert.rejects(() => Deno.stat(q));
  assert.ok(result.files.includes(p) && result.files.includes(q));
  assert.equal(result.revertedCount, result.files.length);
});

Deno.test("listSnapshotsAfter：按会话过滤，含无会话快照", async () => {
  const base = join(sandbox.home, "session-filter");
  const pA = `${base}-a.txt`;
  const pB = `${base}-b.txt`;
  const pNull = `${base}-null.txt`;
  await Deno.writeTextFile(pA, "a");
  await Deno.writeTextFile(pB, "b");
  await Deno.writeTextFile(pNull, "n");
  await snap.snapshotFile(pA, "sess-A");

  // 先取分界时间，再等一毫秒，保证后续快照 created_at 严格大于分界值
  const mid = await nextMs();
  await nextMs();
  await snap.snapshotFile(pB, "sess-B");
  await snap.snapshotFile(pNull);

  const forA = snap.listSnapshotsAfter(mid, "sess-A")
    .filter((s) => s.originalPath.startsWith(base));
  // sess-B 不属于 sess-A；无会话快照可见
  assert.deepEqual(forA.map((s) => s.originalPath), [pNull]);

  const forB = snap.listSnapshotsAfter(mid, "sess-B")
    .filter((s) => s.originalPath.startsWith(base));
  assert.deepEqual(
    new Set(forB.map((s) => s.originalPath)),
    new Set([pB, pNull]),
  );
});
