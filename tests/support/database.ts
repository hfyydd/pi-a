import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

export interface TempDatabase {
  db: DatabaseSync;
  dir: string;
  path: string;
  cleanup: () => void;
}

export function createTempDatabase(name = "harness"): TempDatabase {
  const dir = Deno.makeTempDirSync({ prefix: "pi-a-harness-" });
  const path = join(dir, `${name}.sqlite`);
  const db = new DatabaseSync(path);

  return {
    db,
    dir,
    path,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore close races in cleanup
      }
      Deno.removeSync(dir, { recursive: true });
    },
  };
}
