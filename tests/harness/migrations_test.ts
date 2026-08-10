import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";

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

function getColumnNames(db: { prepare: DatabaseSync["prepare"] }, table: string): string[] {
  const rows = db.prepare(`PRAGMA table_info(${table});`).all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function hasUniqueIndex(
  db: { prepare: DatabaseSync["prepare"] },
  table: string,
  expectedColumns: string[],
): boolean {
  const indexes = db.prepare(`PRAGMA index_list(${table});`).all() as Array<{
    name: string;
    unique: number;
  }>;

  return indexes.some((index) => {
    if (index.unique !== 1) return false;
    const columns = db.prepare(`PRAGMA index_info(${index.name});`).all() as Array<{
      name: string;
    }>;
    return expectedColumns.every((column, idx) => columns[idx]?.name === column);
  });
}

function toPlainRows<T extends Record<string, unknown>>(rows: T[]): T[] {
  return rows.map((row) => ({ ...row }));
}

function tableExists(db: DatabaseSync, table: string): boolean {
  const row = db.prepare(`
    SELECT name
    FROM sqlite_master
    WHERE type = 'table' AND name = ?
  `).get(table) as { name: string } | undefined;
  return row?.name === table;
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
      WHERE type = 'table' AND (name LIKE 'harness_%' OR name = 'schema_migrations')
      ORDER BY name
    `).all() as Array<{ name: string }>;
    const tableNames = new Set(tables.map((row) => row.name));
    for (const tableName of REQUIRED_TABLES) {
      assert.equal(tableNames.has(tableName), true, `missing table ${tableName}`);
    }

    const migrationRow = tempDb.db.prepare(`
      SELECT component, version
      FROM schema_migrations
      WHERE component = ?
        AND version = ?
    `).get("harness", 1) as { component: string; version: number } | undefined;
    assert.equal(migrationRow?.component, "harness");
    assert.equal(migrationRow?.version, 1);
    assert.equal(
      hasUniqueIndex(tempDb.db, "schema_migrations", ["component", "version"]),
      true,
      "missing unique schema_migrations(component, version) key",
    );

    const runColumns = new Set(getColumnNames(tempDb.db, "harness_runs"));
    for (const name of [
      "version",
      "conversation_id",
      "workspace_id",
      "profile",
      "trigger_type",
      "trigger_ref",
      "idempotency_key",
      "input_json",
      "result_json",
    ]) {
      assert.equal(runColumns.has(name), true, `missing harness_runs.${name}`);
    }

    const stepColumns = new Set(getColumnNames(tempDb.db, "harness_steps"));
    for (const name of [
      "version",
      "required",
      "attempt_count",
      "input_json",
      "output_json",
      "error_code",
      "error_message",
      "recovery_json",
    ]) {
      assert.equal(stepColumns.has(name), true, `missing harness_steps.${name}`);
    }

    const eventColumns = new Set(getColumnNames(tempDb.db, "harness_events"));
    for (const name of ["cursor", "schema_version"]) {
      assert.equal(eventColumns.has(name), true, `missing harness_events.${name}`);
    }

    const invocationColumns = new Set(getColumnNames(tempDb.db, "harness_tool_invocations"));
    for (const name of ["args_json", "resource_ref", "effect_summary", "idempotency_key", "result_json", "error_json"]) {
      assert.equal(invocationColumns.has(name), true, `missing harness_tool_invocations.${name}`);
    }

    const gateColumns = new Set(getColumnNames(tempDb.db, "harness_gates"));
    for (const name of ["token_hash", "request_digest", "input_schema_json", "expires_at", "version", "partial_acceptance"]) {
      assert.equal(gateColumns.has(name), true, `missing harness_gates.${name}`);
    }

    const policyColumns = new Set(getColumnNames(tempDb.db, "harness_policy_decisions"));
    assert.equal(policyColumns.has("decision"), true, "missing harness_policy_decisions.decision");

    const contextColumns = new Set(getColumnNames(tempDb.db, "harness_context_segments"));
    for (const name of ["source_ref", "instruction_mode"]) {
      assert.equal(contextColumns.has(name), true, `missing harness_context_segments.${name}`);
    }

    const evaluationColumns = new Set(getColumnNames(tempDb.db, "harness_evaluations"));
    for (const name of ["check_id", "required", "reason", "evidence_json", "repairable"]) {
      assert.equal(evaluationColumns.has(name), true, `missing harness_evaluations.${name}`);
    }

    const artifactLinkColumns = new Set(getColumnNames(tempDb.db, "harness_artifact_links"));
    assert.equal(artifactLinkColumns.has("version"), true, "missing harness_artifact_links.version");

    const relationColumns = new Set(getColumnNames(tempDb.db, "harness_artifact_relations"));
    assert.equal(relationColumns.has("relation_type"), true, "missing harness_artifact_relations.relation_type");

    assert.equal(
      hasUniqueIndex(tempDb.db, "harness_runs", ["idempotency_key"]),
      true,
      "missing unique harness_runs.idempotency_key index",
    );
    assert.equal(
      hasUniqueIndex(tempDb.db, "harness_events", ["run_id", "cursor"]),
      true,
      "missing unique harness_events(run_id, cursor) index",
    );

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
      WHERE component = ?
        AND version = ?
    `).get("harness", 1) as { count: number };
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

    tempDb.db.prepare(`
      INSERT INTO harness_runs (
        id, parent_run_id, workflow_kind, conversation_id, workspace_id, profile,
        trigger_type, trigger_ref, idempotency_key, status, summary, input_json,
        result_json, version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "run-1",
      null,
      "desktop",
      "conv-1",
      "workspace-1",
      "desktop",
      "manual",
      "user",
      "idem-1",
      "queued",
      "",
      "{}",
      "{}",
      1,
      1,
      1,
    );

    assert.throws(() =>
      tempDb.db.prepare(`
        INSERT INTO harness_runs (
          id, parent_run_id, workflow_kind, conversation_id, workspace_id, profile,
          trigger_type, trigger_ref, idempotency_key, status, summary, input_json,
          result_json, version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        "run-2",
        null,
        "desktop",
        "conv-2",
        "workspace-1",
        "desktop",
        "manual",
        "user",
        "idem-1",
        "queued",
        "",
        "{}",
        "{}",
        1,
        2,
        2,
      ));

    tempDb.db.prepare(`
      INSERT INTO harness_steps (
        id, run_id, parent_step_id, ordinal, kind, title, status, version,
        required, attempt_count, input_json, output_json, recovery_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "step-1",
      "run-1",
      null,
      0,
      "plan",
      "Plan",
      "pending",
      1,
      1,
      0,
      "{}",
      "{}",
      "{}",
      1,
      1,
    );

    tempDb.db.prepare(`
      INSERT INTO harness_events (
        run_id, step_id, cursor, event_type, schema_version, payload_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run("run-1", "step-1", 1, "run.created", 1, "{}", 1);

    assert.throws(() =>
      tempDb.db.prepare(`
        INSERT INTO harness_events (
          run_id, step_id, cursor, event_type, schema_version, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run("run-1", "step-1", 1, "run.updated", 1, "{}", 2));
  } finally {
    tempDb.cleanup();
  }
});

Deno.test("applyHarnessMigrations fail-closes on legacy harness data without mutating ledger or rows", async () => {
  const tempDb = createTempDatabase("legacy-data");
  try {
    const mod = await loadHarnessMigrations();

    tempDb.db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE schema_migrations (
        name TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        applied_at INTEGER NOT NULL
      );
      INSERT INTO schema_migrations (name, version, applied_at)
      VALUES ('harness', 1, 111);

      CREATE TABLE harness_runs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      INSERT INTO harness_runs (id, status, created_at)
      VALUES ('legacy-run', 'queued', 222);
    `);

    assert.throws(
      () => mod.applyHarnessMigrations(tempDb.db),
      (error) => {
        assert.equal(error instanceof mod.HarnessMigrationError, true);
        assert.match((error as Error).message, /legacy harness data/i);
        return true;
      },
    );

    const legacyCount = tempDb.db.prepare(`
      SELECT COUNT(*) AS count
      FROM harness_runs
      WHERE id = 'legacy-run'
    `).get() as { count: number };
    assert.equal(legacyCount.count, 1);

    const ledgerColumns = getColumnNames(tempDb.db, "schema_migrations");
    assert.deepEqual(ledgerColumns, ["name", "version", "applied_at"]);

    const ledgerRows = tempDb.db.prepare(`
      SELECT name, version, applied_at
      FROM schema_migrations
    `).all() as Array<{ name: string; version: number; applied_at: number }>;
    assert.deepEqual(toPlainRows(ledgerRows), [{ name: "harness", version: 1, applied_at: 111 }]);
  } finally {
    tempDb.cleanup();
  }
});

Deno.test("applyHarnessMigrations preserves non-harness legacy history when rebuilding an empty harness ledger", async () => {
  const tempDb = createTempDatabase("legacy-empty");
  try {
    const mod = await loadHarnessMigrations();

    tempDb.db.exec(`
      CREATE TABLE schema_migrations (
        name TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        applied_at INTEGER NOT NULL
      );
      INSERT INTO schema_migrations (name, version, applied_at)
      VALUES ('harness', 1, 111);
      INSERT INTO schema_migrations (name, version, applied_at)
      VALUES ('other_component', 7, 222);
      CREATE TABLE harness_runs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);

    mod.applyHarnessMigrations(tempDb.db);

    const history = tempDb.db.prepare(`
      SELECT component, version, applied_at
      FROM schema_migrations
      ORDER BY component, version
    `).all() as Array<{ component: string; version: number; applied_at: number }>;
    assert.equal(history.length, 2);
    const plainHistory = toPlainRows(history);
    assert.deepEqual(
      plainHistory.find((row) => row.component === "other_component"),
      { component: "other_component", version: 7, applied_at: 222 },
    );
    const harnessRow = plainHistory.find((row) => row.component === "harness");
    assert.equal(harnessRow?.version, 1);
    assert.equal(typeof harnessRow?.applied_at, "number");
    assert.equal((harnessRow?.applied_at ?? 0) > 0, true);

    const runColumns = new Set(getColumnNames(tempDb.db, "harness_runs"));
    assert.equal(runColumns.has("conversation_id"), true);
    assert.equal(runColumns.has("trigger_type"), true);
  } finally {
    tempDb.cleanup();
  }
});

Deno.test("applyNumberedMigrations appends ordered history and is idempotent", async () => {
  const tempDb = createTempDatabase("runner-ok");
  try {
    const mod = await loadHarnessMigrations();

    mod.applyNumberedMigrations(tempDb.db, "test_component", [
      {
        version: 1,
        name: "create_alpha",
        sql: `
          CREATE TABLE test_alpha (
            id INTEGER PRIMARY KEY,
            value TEXT NOT NULL
          );
          INSERT INTO test_alpha (id, value) VALUES (1, 'alpha');
        `,
      },
      {
        version: 2,
        name: "extend_beta",
        sql: `
          CREATE TABLE test_beta (
            id INTEGER PRIMARY KEY,
            alpha_id INTEGER NOT NULL
          );
          INSERT INTO test_beta (id, alpha_id) VALUES (1, 1);
        `,
      },
    ]);

    mod.applyNumberedMigrations(tempDb.db, "test_component", [
      {
        version: 1,
        name: "create_alpha",
        sql: `
          CREATE TABLE test_alpha (
            id INTEGER PRIMARY KEY,
            value TEXT NOT NULL
          );
          INSERT INTO test_alpha (id, value) VALUES (1, 'alpha');
        `,
      },
      {
        version: 2,
        name: "extend_beta",
        sql: `
          CREATE TABLE test_beta (
            id INTEGER PRIMARY KEY,
            alpha_id INTEGER NOT NULL
          );
          INSERT INTO test_beta (id, alpha_id) VALUES (1, 1);
        `,
      },
    ]);

    const history = tempDb.db.prepare(`
      SELECT component, version, name
      FROM schema_migrations
      WHERE component = 'test_component'
      ORDER BY version
    `).all() as Array<{ component: string; version: number; name: string }>;
    assert.deepEqual(toPlainRows(history), [
      { component: "test_component", version: 1, name: "create_alpha" },
      { component: "test_component", version: 2, name: "extend_beta" },
    ]);

    const alphaRows = tempDb.db.prepare(`SELECT COUNT(*) AS count FROM test_alpha;`).get() as { count: number };
    const betaRows = tempDb.db.prepare(`SELECT COUNT(*) AS count FROM test_beta;`).get() as { count: number };
    assert.equal(alphaRows.count, 1);
    assert.equal(betaRows.count, 1);
  } finally {
    tempDb.cleanup();
  }
});

Deno.test("applyNumberedMigrations rolls back failed versions and preserves prior history", async () => {
  const tempDb = createTempDatabase("runner-fail");
  try {
    const mod = await loadHarnessMigrations();

    assert.throws(
      () =>
        mod.applyNumberedMigrations(tempDb.db, "test_component_fail", [
          {
            version: 1,
            name: "create_alpha",
            sql: `
              CREATE TABLE test_alpha_fail (
                id INTEGER PRIMARY KEY,
                value TEXT NOT NULL
              );
              INSERT INTO test_alpha_fail (id, value) VALUES (1, 'alpha');
            `,
          },
          {
            version: 2,
            name: "broken_beta",
            sql: `
              CREATE TABLE test_beta_fail (
                id INTEGER PRIMARY KEY,
                alpha_id INTEGER NOT NULL
              );
              INSERT INTO test_beta_fail_missing (id, alpha_id) VALUES (1, 1);
            `,
          },
        ]),
    );

    const history = tempDb.db.prepare(`
      SELECT component, version, name
      FROM schema_migrations
      WHERE component = 'test_component_fail'
      ORDER BY version
    `).all() as Array<{ component: string; version: number; name: string }>;
    assert.deepEqual(toPlainRows(history), [
      { component: "test_component_fail", version: 1, name: "create_alpha" },
    ]);

    const betaTable = tempDb.db.prepare(`
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name = 'test_beta_fail'
    `).get() as { name: string } | undefined;
    assert.equal(betaTable, undefined);

    const alphaRows = tempDb.db.prepare(`SELECT COUNT(*) AS count FROM test_alpha_fail;`).get() as { count: number };
    assert.equal(alphaRows.count, 1);
  } finally {
    tempDb.cleanup();
  }
});

Deno.test("applyNumberedMigrations rejects invalid catalogs before any side effects", async () => {
  const tempDb = createTempDatabase("runner-invalid");
  try {
    const mod = await loadHarnessMigrations();

    for (const migrations of [
      [
        { version: 2, name: "v2", sql: "CREATE TABLE invalid_order_a (id INTEGER PRIMARY KEY);" },
        { version: 1, name: "v1", sql: "CREATE TABLE invalid_order_b (id INTEGER PRIMARY KEY);" },
      ],
      [
        { version: 1, name: "v1", sql: "CREATE TABLE duplicate_a (id INTEGER PRIMARY KEY);" },
        { version: 1, name: "v1-dup", sql: "CREATE TABLE duplicate_b (id INTEGER PRIMARY KEY);" },
      ],
      [
        { version: 1, name: "v1", sql: "CREATE TABLE gap_a (id INTEGER PRIMARY KEY);" },
        { version: 3, name: "v3", sql: "CREATE TABLE gap_b (id INTEGER PRIMARY KEY);" },
      ],
    ]) {
      assert.throws(
        () => mod.applyNumberedMigrations(tempDb.db, "invalid_catalog", migrations),
        (error) => error instanceof mod.HarnessMigrationError,
      );
    }

    assert.equal(tableExists(tempDb.db, "schema_migrations"), false);
    for (const tableName of [
      "invalid_order_a",
      "invalid_order_b",
      "duplicate_a",
      "duplicate_b",
      "gap_a",
      "gap_b",
    ]) {
      assert.equal(tableExists(tempDb.db, tableName), false, `unexpected table ${tableName}`);
    }
  } finally {
    tempDb.cleanup();
  }
});

Deno.test("applyNumberedMigrations fail-closes when DB history is ahead of bundled catalog", async () => {
  const tempDb = createTempDatabase("runner-ahead");
  try {
    const mod = await loadHarnessMigrations();

    tempDb.db.exec(`
      CREATE TABLE schema_migrations (
        component TEXT NOT NULL,
        version INTEGER NOT NULL,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL,
        PRIMARY KEY (component, version)
      );
      INSERT INTO schema_migrations (component, version, name, applied_at) VALUES
        ('ahead_component', 1, 'v1', 10),
        ('ahead_component', 2, 'v2', 20),
        ('ahead_component', 3, 'v3', 30);
    `);

    const beforeHistory = tempDb.db.prepare(`
      SELECT component, version, name, applied_at
      FROM schema_migrations
      WHERE component = 'ahead_component'
      ORDER BY version
    `).all() as Array<{ component: string; version: number; name: string; applied_at: number }>;

    assert.throws(
      () =>
        mod.applyNumberedMigrations(tempDb.db, "ahead_component", [
          { version: 1, name: "v1", sql: "CREATE TABLE ahead_one (id INTEGER PRIMARY KEY);" },
          { version: 2, name: "v2", sql: "CREATE TABLE ahead_two (id INTEGER PRIMARY KEY);" },
        ]),
      (error) => error instanceof mod.HarnessMigrationError,
    );

    const afterHistory = tempDb.db.prepare(`
      SELECT component, version, name, applied_at
      FROM schema_migrations
      WHERE component = 'ahead_component'
      ORDER BY version
    `).all() as Array<{ component: string; version: number; name: string; applied_at: number }>;
    assert.deepEqual(toPlainRows(afterHistory), toPlainRows(beforeHistory));
    assert.equal(tableExists(tempDb.db, "ahead_one"), false);
    assert.equal(tableExists(tempDb.db, "ahead_two"), false);
  } finally {
    tempDb.cleanup();
  }
});

Deno.test("applyNumberedMigrations fail-closes when applied history is not a continuous prefix", async () => {
  const tempDb = createTempDatabase("runner-prefix");
  try {
    const mod = await loadHarnessMigrations();

    tempDb.db.exec(`
      CREATE TABLE schema_migrations (
        component TEXT NOT NULL,
        version INTEGER NOT NULL,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL,
        PRIMARY KEY (component, version)
      );
      INSERT INTO schema_migrations (component, version, name, applied_at)
      VALUES ('prefix_component', 2, 'v2', 20);
    `);

    assert.throws(
      () =>
        mod.applyNumberedMigrations(tempDb.db, "prefix_component", [
          { version: 1, name: "v1", sql: "CREATE TABLE prefix_one (id INTEGER PRIMARY KEY);" },
          { version: 2, name: "v2", sql: "CREATE TABLE prefix_two (id INTEGER PRIMARY KEY);" },
        ]),
      (error) => error instanceof mod.HarnessMigrationError,
    );

    const history = tempDb.db.prepare(`
      SELECT component, version, name, applied_at
      FROM schema_migrations
      WHERE component = 'prefix_component'
      ORDER BY version
    `).all() as Array<{ component: string; version: number; name: string; applied_at: number }>;
    assert.deepEqual(toPlainRows(history), [
      { component: "prefix_component", version: 2, name: "v2", applied_at: 20 },
    ]);
    assert.equal(tableExists(tempDb.db, "prefix_one"), false);
    assert.equal(tableExists(tempDb.db, "prefix_two"), false);
  } finally {
    tempDb.cleanup();
  }
});
