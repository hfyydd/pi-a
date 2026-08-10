import { DatabaseSync } from "node:sqlite";

export const HARNESS_SCHEMA_VERSION = 1;

const HARNESS_COMPONENT = "harness";
const DEFAULT_BUSY_TIMEOUT_MS = 5_000;
const HARNESS_TABLES = [
  "harness_artifact_relations",
  "harness_artifact_links",
  "harness_evaluations",
  "harness_context_segments",
  "harness_checkpoints",
  "harness_events",
  "harness_policy_grants",
  "harness_gates",
  "harness_policy_decisions",
  "harness_tool_attempts",
  "harness_tool_invocations",
  "harness_steps",
  "harness_runs",
] as const;

export interface NumberedMigration {
  version: number;
  name: string;
  sql: string;
}

export class HarnessMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HarnessMigrationError";
  }
}

const MIGRATIONS: NumberedMigration[] = [
  {
    version: 1,
    name: "create_harness_core_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS harness_runs (
        id TEXT PRIMARY KEY,
        parent_run_id TEXT REFERENCES harness_runs(id) ON DELETE SET NULL,
        workflow_kind TEXT NOT NULL DEFAULT 'desktop'
          CHECK (workflow_kind IN ('desktop', 'coding', 'automation', 'child')),
        conversation_id TEXT,
        workspace_id TEXT,
        profile TEXT NOT NULL DEFAULT 'desktop'
          CHECK (profile IN ('desktop', 'coding')),
        trigger_type TEXT NOT NULL DEFAULT 'manual'
          CHECK (trigger_type IN ('manual', 'automation', 'resume', 'child', 'fork')),
        trigger_ref TEXT,
        idempotency_key TEXT,
        status TEXT NOT NULL
          CHECK (status IN (
            'queued', 'running', 'waiting_user', 'waiting_approval', 'retry_wait',
            'needs_attention', 'recovering', 'evaluating',
            'succeeded', 'partial_success', 'failed', 'cancelled'
          )),
        summary TEXT NOT NULL DEFAULT '',
        input_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at INTEGER NOT NULL CHECK (created_at >= 0),
        updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
        started_at INTEGER CHECK (started_at IS NULL OR started_at >= 0),
        finished_at INTEGER CHECK (finished_at IS NULL OR finished_at >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_runs_status ON harness_runs(status);
      CREATE INDEX IF NOT EXISTS idx_harness_runs_parent ON harness_runs(parent_run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_runs_created ON harness_runs(created_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_harness_runs_idempotency_key
        ON harness_runs(idempotency_key)
        WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

      CREATE TABLE IF NOT EXISTS harness_steps (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        parent_step_id TEXT REFERENCES harness_steps(id) ON DELETE SET NULL,
        ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL
          CHECK (status IN (
            'pending', 'ready', 'running', 'waiting_user', 'waiting_approval',
            'blocked', 'retry_wait', 'needs_attention',
            'succeeded', 'partial_success', 'failed', 'skipped', 'cancelled'
          )),
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0, 1)),
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        input_json TEXT NOT NULL DEFAULT '{}',
        output_json TEXT,
        error_code TEXT,
        error_message TEXT,
        recovery_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL CHECK (created_at >= 0),
        updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
        started_at INTEGER CHECK (started_at IS NULL OR started_at >= 0),
        finished_at INTEGER CHECK (finished_at IS NULL OR finished_at >= 0),
        UNIQUE (run_id, ordinal)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_steps_run ON harness_steps(run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_steps_status ON harness_steps(status);
      CREATE INDEX IF NOT EXISTS idx_harness_steps_parent ON harness_steps(parent_step_id);

      CREATE TABLE IF NOT EXISTS harness_tool_invocations (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        step_id TEXT REFERENCES harness_steps(id) ON DELETE SET NULL,
        tool_name TEXT NOT NULL,
        capability TEXT NOT NULL DEFAULT 'unknown',
        args_json TEXT NOT NULL DEFAULT '{}',
        resource_ref TEXT,
        effect_summary TEXT,
        idempotency_key TEXT,
        result_json TEXT,
        error_json TEXT,
        status TEXT NOT NULL
          CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'cancelled', 'unknown')),
        is_idempotent INTEGER NOT NULL DEFAULT 0 CHECK (is_idempotent IN (0, 1)),
        created_at INTEGER NOT NULL CHECK (created_at >= 0),
        updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_tool_invocations_run
        ON harness_tool_invocations(run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_tool_invocations_step
        ON harness_tool_invocations(step_id);

      CREATE TABLE IF NOT EXISTS harness_tool_attempts (
        id TEXT PRIMARY KEY,
        invocation_id TEXT NOT NULL REFERENCES harness_tool_invocations(id) ON DELETE CASCADE,
        attempt_no INTEGER NOT NULL CHECK (attempt_no > 0),
        status TEXT NOT NULL
          CHECK (status IN ('prepared', 'started', 'succeeded', 'failed', 'cancelled', 'unknown')),
        effect_state TEXT NOT NULL
          CHECK (effect_state IN ('none', 'possible', 'confirmed', 'rolled_back', 'unknown')),
        error_code TEXT,
        created_at INTEGER NOT NULL CHECK (created_at >= 0),
        started_at INTEGER CHECK (started_at IS NULL OR started_at >= 0),
        finished_at INTEGER CHECK (finished_at IS NULL OR finished_at >= 0),
        UNIQUE (invocation_id, attempt_no)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_tool_attempts_invocation
        ON harness_tool_attempts(invocation_id);
      CREATE INDEX IF NOT EXISTS idx_harness_tool_attempts_status
        ON harness_tool_attempts(status);

      CREATE TABLE IF NOT EXISTS harness_policy_decisions (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        step_id TEXT REFERENCES harness_steps(id) ON DELETE SET NULL,
        target_type TEXT NOT NULL CHECK (target_type IN ('run', 'step', 'tool', 'context', 'artifact')),
        target_id TEXT NOT NULL,
        capability TEXT NOT NULL,
        decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny', 'require_approval')),
        rationale TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL CHECK (created_at >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_policy_decisions_run
        ON harness_policy_decisions(run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_policy_decisions_target
        ON harness_policy_decisions(target_type, target_id);

      CREATE TABLE IF NOT EXISTS harness_gates (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        step_id TEXT REFERENCES harness_steps(id) ON DELETE SET NULL,
        gate_type TEXT NOT NULL CHECK (gate_type IN ('approval', 'user_input', 'reconciliation')),
        status TEXT NOT NULL CHECK (status IN ('open', 'resolved', 'expired', 'cancelled')),
        prompt TEXT NOT NULL DEFAULT '',
        token_hash TEXT NOT NULL,
        request_digest TEXT NOT NULL,
        input_schema_json TEXT NOT NULL DEFAULT '{}',
        response_json TEXT,
        expires_at INTEGER CHECK (expires_at IS NULL OR expires_at >= 0),
        resolved_at INTEGER CHECK (resolved_at IS NULL OR resolved_at >= 0),
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        partial_acceptance INTEGER NOT NULL DEFAULT 0 CHECK (partial_acceptance IN (0, 1)),
        created_at INTEGER NOT NULL CHECK (created_at >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_gates_run ON harness_gates(run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_gates_status ON harness_gates(status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_harness_gates_token_hash ON harness_gates(token_hash);

      CREATE TABLE IF NOT EXISTS harness_policy_grants (
        id TEXT PRIMARY KEY,
        source_gate_id TEXT REFERENCES harness_gates(id) ON DELETE SET NULL,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        capability TEXT NOT NULL,
        resource_selector TEXT NOT NULL,
        effect TEXT NOT NULL CHECK (effect IN ('allow_once', 'allow_while_run', 'allow_until_expiry', 'deny')),
        constraints_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'revoked', 'consumed')),
        uses_remaining INTEGER CHECK (uses_remaining IS NULL OR uses_remaining >= 0),
        expires_at INTEGER CHECK (expires_at IS NULL OR expires_at >= 0),
        created_at INTEGER NOT NULL CHECK (created_at >= 0),
        updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_policy_grants_run
        ON harness_policy_grants(run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_policy_grants_status
        ON harness_policy_grants(status);

      CREATE TABLE IF NOT EXISTS harness_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        step_id TEXT REFERENCES harness_steps(id) ON DELETE SET NULL,
        cursor INTEGER NOT NULL CHECK (cursor >= 0),
        event_type TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL CHECK (created_at >= 0),
        UNIQUE (run_id, cursor)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_events_run ON harness_events(run_id, id);
      CREATE INDEX IF NOT EXISTS idx_harness_events_step ON harness_events(step_id, id);

      CREATE TABLE IF NOT EXISTS harness_checkpoints (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        step_id TEXT REFERENCES harness_steps(id) ON DELETE SET NULL,
        event_id INTEGER REFERENCES harness_events(id) ON DELETE SET NULL,
        checkpoint_kind TEXT NOT NULL CHECK (checkpoint_kind IN ('state', 'tool_boundary', 'approval', 'recovery')),
        state_json TEXT NOT NULL,
        created_at INTEGER NOT NULL CHECK (created_at >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_checkpoints_run
        ON harness_checkpoints(run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_checkpoints_event
        ON harness_checkpoints(event_id);

      CREATE TABLE IF NOT EXISTS harness_context_segments (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        step_id TEXT REFERENCES harness_steps(id) ON DELETE SET NULL,
        source_type TEXT NOT NULL
          CHECK (source_type IN ('system', 'user', 'file', 'memory', 'web', 'tool', 'artifact', 'rag', 'skill', 'expert')),
        source_ref TEXT,
        trust_level TEXT NOT NULL
          CHECK (trust_level IN ('kernel_authoritative', 'task_authoritative', 'constrained_policy', 'advisory', 'data_only')),
        instruction_mode TEXT NOT NULL CHECK (instruction_mode IN ('authoritative', 'advisory', 'reference')),
        sensitivity TEXT NOT NULL CHECK (sensitivity IN ('public', 'internal', 'secret')),
        egress_policy TEXT NOT NULL CHECK (egress_policy IN ('allow', 'redact', 'deny')),
        persistence TEXT NOT NULL CHECK (persistence IN ('ephemeral', 'run', 'durable')),
        content_hash TEXT NOT NULL,
        token_count INTEGER NOT NULL DEFAULT 0 CHECK (token_count >= 0),
        citation_json TEXT NOT NULL DEFAULT '{}',
        risk_flags TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL CHECK (created_at >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_context_segments_run
        ON harness_context_segments(run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_context_segments_step
        ON harness_context_segments(step_id);
      CREATE INDEX IF NOT EXISTS idx_harness_context_segments_source
        ON harness_context_segments(source_type);

      CREATE TABLE IF NOT EXISTS harness_evaluations (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        evaluator_kind TEXT NOT NULL CHECK (evaluator_kind IN ('deterministic', 'llm', 'manual')),
        check_id TEXT NOT NULL,
        required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0, 1)),
        reason TEXT,
        evidence_json TEXT NOT NULL DEFAULT '{}',
        repairable INTEGER NOT NULL DEFAULT 0 CHECK (repairable IN (0, 1)),
        status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'passed', 'failed', 'partial')),
        score REAL,
        summary TEXT NOT NULL DEFAULT '',
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL CHECK (created_at >= 0),
        completed_at INTEGER CHECK (completed_at IS NULL OR completed_at >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_evaluations_run
        ON harness_evaluations(run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_evaluations_status
        ON harness_evaluations(status);

      CREATE TABLE IF NOT EXISTS harness_artifact_links (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES harness_runs(id) ON DELETE CASCADE,
        step_id TEXT REFERENCES harness_steps(id) ON DELETE SET NULL,
        artifact_id TEXT,
        artifact_role TEXT NOT NULL CHECK (artifact_role IN ('input', 'output', 'preview', 'export', 'evidence')),
        locator TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at INTEGER NOT NULL CHECK (created_at >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_artifact_links_run
        ON harness_artifact_links(run_id);
      CREATE INDEX IF NOT EXISTS idx_harness_artifact_links_step
        ON harness_artifact_links(step_id);
      CREATE INDEX IF NOT EXISTS idx_harness_artifact_links_role
        ON harness_artifact_links(artifact_role);

      CREATE TABLE IF NOT EXISTS harness_artifact_relations (
        id TEXT PRIMARY KEY,
        source_link_id TEXT NOT NULL REFERENCES harness_artifact_links(id) ON DELETE CASCADE,
        target_link_id TEXT NOT NULL REFERENCES harness_artifact_links(id) ON DELETE CASCADE,
        relation_type TEXT NOT NULL
          CHECK (relation_type IN ('derived_from', 'supersedes', 'exported_from', 'evaluates')),
        created_at INTEGER NOT NULL CHECK (created_at >= 0),
        UNIQUE (source_link_id, target_link_id, relation_type)
      );
      CREATE INDEX IF NOT EXISTS idx_harness_artifact_relations_target
        ON harness_artifact_relations(target_link_id);
    `,
  },
];

export function applyHarnessMigrations(db: DatabaseSync): void {
  configureSqlite(db);
  reconcileHarnessMigrationLedger(db);
  applyNumberedMigrations(db, HARNESS_COMPONENT, MIGRATIONS);
}

export function applyNumberedMigrations(
  db: DatabaseSync,
  component: string,
  migrations: NumberedMigration[],
): void {
  validateMigrationCatalog(migrations);
  ensureHistorySchemaMigrationsTable(db);

  const appliedVersions = getAppliedVersions(db, component);
  validateAppliedHistory(component, migrations, appliedVersions);
  for (const migration of migrations) {
    if (appliedVersions.has(migration.version)) continue;
    runMigration(db, component, migration);
  }
}

function configureSqlite(db: DatabaseSync): void {
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`PRAGMA busy_timeout = ${DEFAULT_BUSY_TIMEOUT_MS};`);
  db.exec("PRAGMA journal_mode = WAL;");
}

function reconcileHarnessMigrationLedger(db: DatabaseSync): void {
  if (!tableExists(db, "schema_migrations")) {
    return;
  }

  const columns = new Set(getTableColumns(db, "schema_migrations"));
  if (
    columns.has("component") &&
    columns.has("version") &&
    columns.has("name") &&
    columns.has("applied_at")
  ) {
    return;
  }

  if (columns.has("name") && columns.has("version") && columns.has("applied_at")) {
    migrateLegacyHarnessLedger(db);
    return;
  }

  throw new HarnessMigrationError("Unsupported schema_migrations table shape");
}

function ensureHistorySchemaMigrationsTable(db: DatabaseSync): void {
  if (!tableExists(db, "schema_migrations")) {
    createHistorySchemaMigrationsTable(db);
    return;
  }

  const columns = new Set(getTableColumns(db, "schema_migrations"));
  if (
    columns.has("component") &&
    columns.has("version") &&
    columns.has("name") &&
    columns.has("applied_at")
  ) {
    return;
  }

  throw new HarnessMigrationError("schema_migrations must use numbered history format");
}

function migrateLegacyHarnessLedger(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE;");
  try {
    if (legacyHarnessTablesContainData(db)) {
      throw new HarnessMigrationError(
        "Legacy harness data detected; refusing to rebuild schema_migrations or drop harness tables",
      );
    }
    const legacyRows = db.prepare(`
      SELECT name, version, applied_at
      FROM schema_migrations
      ORDER BY name
    `).all() as Array<{ name: string; version: number; applied_at: number }>;
    dropHarnessTables(db);
    db.exec("DROP TABLE schema_migrations;");
    createHistorySchemaMigrationsTable(db);
    for (const row of legacyRows) {
      if (row.name === HARNESS_COMPONENT) continue;
      db.prepare(`
        INSERT INTO schema_migrations (component, version, name, applied_at)
        VALUES (?, ?, ?, ?)
      `).run(row.name, row.version, `legacy_import:${row.name}`, row.applied_at);
    }
    db.exec("COMMIT;");
  } catch (error) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // ignore rollback errors triggered by a failed transaction
    }
    throw error;
  }
}

function createHistorySchemaMigrationsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      component TEXT NOT NULL,
      version INTEGER NOT NULL CHECK (version >= 0),
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL CHECK (applied_at >= 0),
      PRIMARY KEY (component, version)
    );
  `);
}

function getAppliedVersions(db: DatabaseSync, component: string): Set<number> {
  const rows = db.prepare(`
    SELECT version
    FROM schema_migrations
    WHERE component = ?
    ORDER BY version
  `).all(component) as Array<{ version: number }>;

  return new Set(rows.map((row) => row.version));
}

function validateMigrationCatalog(migrations: NumberedMigration[]): void {
  for (let idx = 0; idx < migrations.length; idx += 1) {
    const expectedVersion = idx + 1;
    const version = migrations[idx]?.version;
    if (!Number.isInteger(version) || version <= 0) {
      throw new HarnessMigrationError(`Migration version must be a positive integer at index ${idx}`);
    }
    if (version !== expectedVersion) {
      throw new HarnessMigrationError(
        `Migration catalog must start at 1 and be contiguous; expected version ${expectedVersion} but found ${version}`,
      );
    }
  }
}

function validateAppliedHistory(
  component: string,
  migrations: NumberedMigration[],
  appliedVersions: Set<number>,
): void {
  const bundledVersions = new Set(migrations.map((migration) => migration.version));
  const maxBundledVersion = migrations.length;
  const sortedApplied = [...appliedVersions].sort((a, b) => a - b);

  if (sortedApplied.some((version) => version > maxBundledVersion || !bundledVersions.has(version))) {
    throw new HarnessMigrationError(
      `Applied migration history for ${component} is ahead of or incompatible with bundled catalog`,
    );
  }

  for (let idx = 0; idx < sortedApplied.length; idx += 1) {
    const expectedVersion = idx + 1;
    if (sortedApplied[idx] !== expectedVersion) {
      throw new HarnessMigrationError(
        `Applied migration history for ${component} must be a continuous prefix of the bundled catalog`,
      );
    }
  }
}

function runMigration(db: DatabaseSync, component: string, migration: NumberedMigration): void {
  const appliedAt = Date.now();
  db.exec("BEGIN IMMEDIATE;");
  try {
    db.exec(migration.sql);
    db.prepare(`
      INSERT INTO schema_migrations (component, version, name, applied_at)
      VALUES (?, ?, ?, ?)
    `).run(component, migration.version, migration.name, appliedAt);
    db.exec("COMMIT;");
  } catch (error) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // ignore rollback errors triggered by a failed transaction
    }
    throw error;
  }
}

function tableExists(db: DatabaseSync, tableName: string): boolean {
  const row = db.prepare(`
    SELECT name
    FROM sqlite_master
    WHERE type = 'table' AND name = ?
  `).get(tableName) as { name: string } | undefined;

  return row?.name === tableName;
}

function getTableColumns(db: DatabaseSync, tableName: string): string[] {
  const rows = db.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function legacyHarnessTablesContainData(db: DatabaseSync): boolean {
  for (const tableName of HARNESS_TABLES) {
    if (!tableExists(db, tableName)) continue;
    const row = db.prepare(`SELECT COUNT(*) AS count FROM ${tableName};`).get() as {
      count: number;
    };
    if (row.count > 0) return true;
  }
  return false;
}

function dropHarnessTables(db: DatabaseSync): void {
  for (const tableName of HARNESS_TABLES) {
    db.exec(`DROP TABLE IF EXISTS ${tableName};`);
  }
}
