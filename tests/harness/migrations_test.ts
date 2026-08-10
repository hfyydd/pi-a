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
