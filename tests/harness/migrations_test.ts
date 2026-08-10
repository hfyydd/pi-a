import { strict as assert } from "node:assert";

import { createTempDatabase } from "../support/database.ts";

const REQUIRED_TABLES = [
  "schema_migrations",
  "harness_runs",
  "harness_steps",
  "harness_tool_invocations",
  "harness_tool_attempts",
  "harness_policy_decisions",
  "harness_policy_grants",
  "harness_gates",
  "harness_events",
  "harness_checkpoints",
  "harness_context_segments",
  "harness_evaluations",
  "harness_artifact_links",
  "harness_artifact_relations",
];

async function loadHarnessMigrations() {
  try {
    return await import("../../src/harness/store/migrations.ts");
  } catch (error) {
    assert.fail(
      `Harness migrations module missing or unloadable: ${(error as Error).message}`,
    );
  }
}

Deno.test("applyHarnessMigrations creates harness schema version 1 with sqlite pragmas", async () => {
  const tempDb = createTempDatabase("create");
  try {
    const mod = await loadHarnessMigrations();
    assert.equal(mod.HARNESS_SCHEMA_VERSION, 1);
    assert.equal(typeof mod.applyHarnessMigrations, "function");

    mod.applyHarnessMigrations(tempDb.db);

    const tables = tempDb.db.prepare(`
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name LIKE 'harness_%' OR name = 'schema_migrations'
      ORDER BY name
    `).all() as Array<{ name: string }>;
    const tableNames = new Set(tables.map((row) => row.name));
    for (const tableName of REQUIRED_TABLES) {
      assert.equal(tableNames.has(tableName), true, `missing table ${tableName}`);
    }

    const migrationRow = tempDb.db.prepare(`
      SELECT version
      FROM schema_migrations
      WHERE name = ?
    `).get("harness") as { version: number } | undefined;
    assert.equal(migrationRow?.version, 1);

    const foreignKeys = tempDb.db.prepare("PRAGMA foreign_keys;").get() as {
      foreign_keys: number;
    };
    assert.equal(foreignKeys.foreign_keys, 1);

    const busyTimeout = tempDb.db.prepare("PRAGMA busy_timeout;").get() as {
      timeout: number;
    };
    assert.equal(busyTimeout.timeout > 0, true);

    const journalMode = tempDb.db.prepare("PRAGMA journal_mode;").get() as {
      journal_mode: string;
    };
    assert.equal(journalMode.journal_mode.toLowerCase(), "wal");
  } finally {
    tempDb.cleanup();
  }
});

Deno.test("applyHarnessMigrations is idempotent and does not duplicate version rows", async () => {
  const tempDb = createTempDatabase("idempotent");
  try {
    const mod = await loadHarnessMigrations();

    mod.applyHarnessMigrations(tempDb.db);
    mod.applyHarnessMigrations(tempDb.db);

    const migrationCount = tempDb.db.prepare(`
      SELECT COUNT(*) AS count
      FROM schema_migrations
      WHERE name = ?
    `).get("harness") as { count: number };
    assert.equal(migrationCount.count, 1);

    const duplicatedTables = tempDb.db.prepare(`
      SELECT name, COUNT(*) AS count
      FROM sqlite_master
      WHERE type = 'table'
        AND (name LIKE 'harness_%' OR name = 'schema_migrations')
      GROUP BY name
      HAVING COUNT(*) > 1
    `).all() as Array<{ name: string; count: number }>;
    assert.deepEqual(duplicatedTables, []);
  } finally {
    tempDb.cleanup();
  }
});
