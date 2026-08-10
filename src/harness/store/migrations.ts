import { DatabaseSync } from "node:sqlite";

export const HARNESS_SCHEMA_VERSION = 1;

const HARNESS_MIGRATION_NAME = "harness";
const DEFAULT_BUSY_TIMEOUT_MS = 5_000;

export function applyHarnessMigrations(db: DatabaseSync): void {
  configureSqlite(db);
  ensureSchemaMigrationsTable(db);

  const currentVersion = getHarnessSchemaVersion(db);
  if (currentVersion >= HARNESS_SCHEMA_VERSION) {
    return;
  }
  if (currentVersion !== 0) {
    throw new Error(
      `Unsupported harness schema version ${currentVersion}; expected ${HARNESS_SCHEMA_VERSION}`,
    );
  }

  const appliedAt = Date.now();
  db.exec("BEGIN IMMEDIATE;");
  try {
    db.exec(HARNESS_SCHEMA_SQL);
    db.prepare(`
      INSERT INTO schema_migrations (name, version, applied_at)
      VALUES (?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET
        version = excluded.version,
        applied_at = excluded.applied_at
    `).run(HARNESS_MIGRATION_NAME, HARNESS_SCHEMA_VERSION, appliedAt);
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

function configureSqlite(db: DatabaseSync): void {
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`PRAGMA busy_timeout = ${DEFAULT_BUSY_TIMEOUT_MS};`);
  db.exec("PRAGMA journal_mode = WAL;");
}

function ensureSchemaMigrationsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      version INTEGER NOT NULL CHECK (version >= 0),
      applied_at INTEGER NOT NULL CHECK (applied_at >= 0)
    );
  `);
}

function getHarnessSchemaVersion(db: DatabaseSync): number {
  const row = db.prepare(`
    SELECT version
    FROM schema_migrations
    WHERE name = ?
  `).get(HARNESS_MIGRATION_NAME) as { version: number } | undefined;

  return row?.version ?? 0;
}

const HARNESS_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS harness_runs (
    id TEXT PRIMARY KEY,
    parent_run_id TEXT REFERENCES harness_runs(id) ON DELETE SET NULL,
    workflow_kind TEXT NOT NULL DEFAULT 'desktop'
      CHECK (workflow_kind IN ('desktop', 'coding', 'automation', 'child')),
    status TEXT NOT NULL
      CHECK (status IN (
        'queued', 'running', 'waiting_user', 'waiting_approval', 'retry_wait',
        'needs_attention', 'recovering', 'evaluating',
        'succeeded', 'partial_success', 'failed', 'cancelled'
      )),
    summary TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL CHECK (created_at >= 0),
    updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
    started_at INTEGER CHECK (started_at IS NULL OR started_at >= 0),
    finished_at INTEGER CHECK (finished_at IS NULL OR finished_at >= 0)
  );
  CREATE INDEX IF NOT EXISTS idx_harness_runs_status ON harness_runs(status);
  CREATE INDEX IF NOT EXISTS idx_harness_runs_parent ON harness_runs(parent_run_id);
  CREATE INDEX IF NOT EXISTS idx_harness_runs_created ON harness_runs(created_at);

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
    decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny', 'defer', 'grant_required')),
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
    token TEXT NOT NULL,
    digest TEXT NOT NULL,
    response_json TEXT,
    created_at INTEGER NOT NULL CHECK (created_at >= 0),
    resolved_at INTEGER CHECK (resolved_at IS NULL OR resolved_at >= 0),
    UNIQUE (token)
  );
  CREATE INDEX IF NOT EXISTS idx_harness_gates_run ON harness_gates(run_id);
  CREATE INDEX IF NOT EXISTS idx_harness_gates_status ON harness_gates(status);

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
    event_type TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL CHECK (created_at >= 0)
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
    relation_type TEXT NOT NULL CHECK (relation_type IN ('derived_from', 'supersedes', 'bundles', 'evidence_for')),
    created_at INTEGER NOT NULL CHECK (created_at >= 0),
    UNIQUE (source_link_id, target_link_id, relation_type)
  );
  CREATE INDEX IF NOT EXISTS idx_harness_artifact_relations_target
    ON harness_artifact_relations(target_link_id);
`;
