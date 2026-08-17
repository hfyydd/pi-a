// tests/support/sandbox.ts
// 安全测试的 HOME 沙箱：把 HOME 指到临时目录后再加载应用模块，
// 使 db.ts / file_snapshot.ts 等在模块顶层读取 HOME 的单例全部落进沙箱，
// 绝不触碰真实 ~/.pi-a。
// 单例共享：deno test 默认同进程跑所有文件，两个测试文件必须共用同一沙箱，
// 否则后加载的文件会命中先加载文件的模块缓存（指向已被清理的目录）。
// 临时目录交给系统清理（与 tests/skill-partitions.test.ts 同策略）。

import type { DatabaseSync } from "node:sqlite";

export interface Sandbox {
  home: string;
  /** initDb 完成后 resolve；首次调用时开始加载 */
  ready: Promise<DatabaseSync>;
}

let sandbox: Sandbox | null = null;

export function useSandboxHome(): Sandbox {
  if (sandbox) return sandbox;

  const home = Deno.makeTempDirSync({ prefix: "pi-a-safety-" });
  Deno.env.set("HOME", home);

  const ready = (async () => {
    const db = await import("../../src/infra/db.ts");
    return db.initDb();
  })();

  sandbox = { home, ready };
  return sandbox;
}
