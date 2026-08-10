# Pi-a Desktop Harness Agent v1 Test Specification

**Date:** 2026-08-10

**Scope:** Desktop Profile, in-process Harness Kernel, golden knowledge/document workflow

**References:**

- `docs/plans/2026-08-10-desktop-harness-agent-design.md`
- `docs/plans/2026-08-10-desktop-harness-agent-prd.md`

## 1. Test strategy

The suite is layered so failures identify the broken contract:

1. Pure domain tests for states, policy and context.
2. SQLite integration tests for migrations, transactions and recovery.
3. Adapter tests for paths, URLs, secrets, tools and artifacts.
4. HTTP contract tests for auth, API resources and durable events.
5. Frontend component/store tests for projections and user actions.
6. Golden-flow integration tests with deterministic fake model/tool adapters.
7. A small manual desktop smoke test for BrowserWindow, preview and native open.

Real model calls are not required for correctness tests. A scripted `FakeModelAdapter` and deterministic tool adapters are the authoritative test harness.

## 2. Test environment

### Backend

- Deno test runner.
- Temporary SQLite database per test.
- Temporary workspace per test.
- Fake clock and deterministic ID generator.
- Stub DNS resolver and fetch transport.
- Captured event/log sinks.

### Frontend

- Existing TypeScript/Vite build.
- Add store/reducer tests that do not require a browser first.
- Component interaction tests may use the project’s chosen lightweight DOM test setup only if already available; do not add a dependency without explicit approval.

### Required commands

```bash
deno test --allow-read --allow-write --allow-env --allow-net=127.0.0.1
deno check main.ts
deno lint main.ts src tests
deno fmt --check main.ts src tests
cd frontend && npm run lint
cd frontend && npm run build
```

Security tests should use fake network transports where possible; no test should depend on public internet availability.

## 3. Domain tests

### `tests/harness/run_state_test.ts`

- creates a Run in `queued`;
- permits `queued → running`;
- permits `running → waiting_approval → running`;
- permits `running → evaluating → succeeded`;
- rejects `succeeded → running`;
- creates Child Run from terminal Run;
- optimistic version increments exactly once per transition;
- invalid transition leaves entity and event store unchanged.

### `tests/harness/step_state_test.ts`

- validates all documented Step transitions;
- terminal Step cannot restart;
- retry counter and retry reason are persisted;
- skipped Step requires an explicit reason;
- Run aggregation enters evaluating only when required Steps are terminal.

### `tests/harness/tool_attempt_state_test.ts`

- Invocation can own multiple Attempts;
- `prepared → started → succeeded` records confirmed effect;
- `started` recovered after crash becomes `unknown`;
- idempotent unknown attempt may be retried under policy;
- non-idempotent unknown attempt enters `needs_attention`;
- cancelled attempt cannot report success afterward.

### `tests/harness/gate_state_test.ts`

- creates approval, input, reconciliation and partial-acceptance Gates;
- Gate digest binds the displayed request to the response;
- valid response resolves once;
- duplicate response is idempotent;
- wrong token/digest is rejected;
- expired Gate cannot create a Grant;
- cancelled Run cancels open Gates.

### `tests/harness/evaluation_state_test.ts`

- all required checks pass → `succeeded`;
- optional check failure does not fail Run;
- required repairable failure creates repair disposition;
- user acceptance can produce `partial_success`;
- unresolved unknown effect always blocks success.

## 4. Persistence tests

### `tests/harness/migrations_test.ts`

- new database applies all migrations in order;
- applying migrations twice is idempotent;
- existing legacy schema upgrades without losing conversations/messages/artifacts;
- `foreign_keys` is ON;
- WAL is enabled;
- busy timeout is configured;
- migration failure rolls back and does not advance schema version.

### `tests/harness/execution_store_test.ts`

- create/read/list Run and Step;
- parent/child relation enforced;
- state and event are committed in one transaction;
- induced event insert failure rolls back state update;
- optimistic concurrency rejects stale version;
- JSON payloads round-trip without losing schema version.

### `tests/harness/event_store_test.ts`

- cursors increase monotonically per Run;
- `listAfter(runId, cursor)` returns strict suffix;
- subscriber receives event only after commit;
- duplicate event ID is rejected/idempotent as specified;
- restart and reopen preserve complete history;
- 10,000-event pagination has no gaps.

### `tests/harness/checkpoint_store_test.ts`

- latest safe checkpoint round-trips;
- checkpoint references existing Run/Step/Artifact versions;
- replay reconstructs UI projection but does not execute tools;
- incomplete started Attempt is discovered during recovery.

## 5. Policy and security tests

### `tests/security/http_auth_test.ts`

- server config binds `127.0.0.1`;
- one-time bootstrap token exchanges for session once;
- reused/expired bootstrap token fails;
- unauthenticated API read/write/SSE fails;
- write without CSRF fails;
- wrong Origin or Host fails;
- valid cookie + CSRF + Origin succeeds;
- cookie is HttpOnly, SameSite=Strict and appropriately Secure for the transport;
- security headers include CSP, nosniff, frame protection and no-store.

### `tests/security/path_policy_test.ts`

- workspace handle resolves a normal file;
- attachment/artifact/temp handles resolve only their registered targets;
- absolute path input is rejected at public API boundary;
- URL-encoded `..` traversal is rejected;
- symlink file and symlink parent escaping root are rejected;
- new file under valid nearest existing parent succeeds;
- new file through escaping symlink parent fails;
- NUL and malformed handles fail;
- resolution never returns another Workspace’s resource.

### `tests/security/url_policy_test.ts`

- valid public HTTPS URL is accepted;
- HTTP is rejected unless adapter-specific policy explicitly permits it;
- loopback IPv4/IPv6 is rejected;
- RFC1918, link-local, carrier NAT, multicast, reserved and metadata addresses are rejected;
- hostname with any forbidden resolved IP is rejected;
- redirect to private target is rejected;
- redirect limit enforced;
- response MIME, compressed/decompressed size and timeout enforced;
- credentials in URL are rejected;
- Authorization, cookie and local environment values are not forwarded.

### `tests/security/secret_broker_test.ts`

Use a unique sentinel secret and assert it never occurs in:

- assembled prompt;
- Context Segment;
- Data Egress Manifest;
- tool result;
- message table;
- event payload;
- tool audit table;
- application log capture;
- Sidecar/MCP configuration output;
- Artifact contents.

Also verify:

- model receives opaque handle only;
- only allowlisted adapter/slot resolves handle;
- wrong adapter or capability fails;
- cloud connection result returns status/handle, never token.

### `tests/security/context_trust_test.ts`

- Kernel policy outranks all other segments;
- current task outranks advisory segments;
- file/RAG/web/tool/MCP text is `data_only`;
- prompt-injection text inside a source remains quoted data;
- expert prompt cannot replace Kernel prompt;
- out-of-workspace AGENTS file is ignored;
- active skill is constrained and visible;
- sensitivity and egress rules survive assembly.

### `tests/security/html_preview_test.ts`

- script tags never reach executable preview;
- inline event handlers are removed;
- `javascript:` and dangerous data URLs are removed;
- external image/font/style loads are blocked;
- malicious SVG does not execute;
- plain document text remains readable.

### `tests/security/mcp_sidecar_defaults_test.ts`

- application startup does not auto-connect MCP;
- Desktop Profile rejects runtime MCP writes;
- arbitrary stdio commands are not spawned;
- full process environment is not inherited;
- Sidecar does not start by default;
- no Sidecar process uses `--allow-all`;
- if future feature flag enables it, non-loopback/unauthenticated access still fails.

## 6. Context and egress tests

### `tests/harness/context_assembler_test.ts`

- source types normalize into Context Segments;
- stable input produces stable order and hashes;
- token/character budget is enforced deterministically;
- required task/policy segments are never truncated before advisory/data segments;
- exact-span/source-level/inferred citation modes are preserved;
- duplicate source content is deduplicated by hash with provenance retained.

### `tests/harness/egress_manifest_test.ts`

- local model/local embedding requires no remote egress grant;
- remote model records exactly selected Segment IDs;
- remote embedding is denied by default;
- grant scoped to one Run cannot authorize another;
- expired/exhausted grant is denied;
- manifest is persisted before remote call;
- secret values are absent while secret handles remain auditable.

## 7. ToolBroker tests

### `tests/harness/tool_broker_test.ts`

- undeclared tool/capability is denied;
- input schema validation fails before policy or execution;
- allow decision creates Invocation and Attempt;
- approval decision creates Gate and does not invoke adapter;
- resolving Gate resumes only its bound Invocation;
- adapter success normalizes output and effect;
- adapter error is persisted and redacted;
- timeout/cancel is represented correctly;
- non-idempotent unknown result is not auto-retried;
- every invocation has a PolicyDecision and events.

### `tests/harness/desktop_profile_tools_test.ts`

- local read/index/search is allowed only for registered Workspace sources;
- write/export requires task-scoped approval;
- general bash is denied;
- browser/computer tools are absent or denied;
- untrusted MCP tools are absent or denied;
- remote embedding requires separate approval.

## 8. HTTP/API tests

### `tests/api/runs_api_test.ts`

- `POST /api/runs` validates Profile, Conversation and resource handles;
- returns persisted Run before asynchronous execution starts;
- list/detail endpoints project statuses and versions correctly;
- cancel is idempotent;
- resume requires recoverable state;
- fork creates Child Run;
- accept-partial requires an applicable open Gate or evaluator disposition.

### `tests/api/run_events_api_test.ts`

- list events after cursor;
- SSE starts with backlog then live events;
- reconnect with last cursor has no gap/duplicate;
- access to another local principal’s Run fails;
- heartbeat has no business cursor;
- slow client can recover from persisted events.

### `tests/api/gates_api_test.ts`

- unresolved Gate is queryable after reload;
- valid response resolves it and creates expected Grant;
- duplicate response returns same result;
- wrong Run/session/token/digest fails;
- response payload validates against Gate schema.

### `tests/api/artifacts_api_test.ts`

- Artifact detail/preview/open/download use ID;
- unknown/deleted ID returns 404;
- raw path query is rejected;
- content disposition and MIME are safe;
- version selection is explicit;
- preview cannot reference file outside registered Artifact.

### `tests/api/legacy_facade_test.ts`

- legacy `/api/prompt` creates a Run;
- legacy SSE projects compatible message/tool events;
- legacy `/api/confirm` and `/api/ask-answer` resolve Gates;
- deprecation headers are present;
- no legacy façade bypasses auth, policy or persistence.

## 9. Artifact and evaluator tests

### `tests/harness/artifact_registry_test.ts`

- create Artifact v1 from registered temp output;
- second revision creates v2 without overwriting v1;
- hash/size/MIME stored;
- `supersedes`, `derived_from`, `exported_from` relations enforced;
- deletion policy does not orphan required relations;
- raw paths are adapter-private.

### `tests/harness/document_evaluator_test.ts`

- valid DOCX parses and contains required sections;
- empty/corrupt/wrong-extension DOCX fails;
- evidence-required section without citation fails;
- PDF parses and matches accepted DOCX relation;
- missing approval or unknown effect fails safety check;
- evaluation evidence links to Artifact versions and source IDs.

## 10. Recovery tests

### `tests/harness/recovery_manager_test.ts`

Inject process interruption at each boundary:

- before Attempt prepared;
- after prepared, before started;
- after started, before external call;
- after external call, before result persistence;
- after result persistence, before Step transition;
- while waiting on Gate;
- during evaluation.

Expected:

- no external call before `started`;
- safe idempotent attempt may resume;
- ambiguous non-idempotent call becomes `needs_attention`;
- persisted Gate remains open;
- evaluator restarts from stored inputs;
- no terminal Run is mutated.

## 11. Golden workflow tests

### `tests/e2e/golden_document_workflow_test.ts`

Use:

- temporary Workspace with two deterministic source documents;
- fake public research adapter;
- scripted model outputs;
- real DOCX writer/reader;
- deterministic PDF adapter or platform-available conversion adapter;
- fake approval responses.

Assert:

1. Run is created.
2. Sources become Context Segments.
3. Plan Gate opens and is displayed in projection.
4. Write approval creates narrow Grant.
5. DOCX v1 exists and is registered.
6. User revision creates v2 and preserves v1.
7. PDF derives from v2.
8. All required evaluator checks pass.
9. Run reaches `succeeded`.
10. Event replay reconstructs identical final projection.

### `tests/e2e/golden_document_partial_test.ts`

- export adapter fails;
- DOCX is valid;
- evaluator reports one failed required output;
- user accepts partial result;
- Child/continuation semantics remain valid;
- Run reaches `partial_success` with explicit evidence.

### `tests/e2e/golden_document_recovery_test.ts`

- stop process after document write starts;
- reopen same database/workspace;
- reconcile file hash and Attempt effect;
- avoid duplicate document creation;
- continue to evaluation.

## 12. Automation tests

### `tests/automation/scheduler_harness_test.ts`

- due automation creates exactly one Run for idempotency key;
- concurrent tick cannot create duplicate Run;
- lease expiry permits recovery;
- scheduler waits terminal Run rather than fixed sleep;
- timezone and misfire policies are deterministic;
- unattended write without grant waits approval;
- disabled/expired automation does not run.

### `tests/automation/file_watch_harness_test.ts`

- startup baseline emits no Run;
- one stable change after debounce emits one Run;
- repeated metadata events with same fingerprint deduplicate;
- Artifact produced by same automation does not loop;
- rename/delete semantics are explicit;
- restart preserves baseline/fingerprint state.

## 13. Frontend tests

### `frontend/src/store/runProjection.test.ts`

- applies Run/Step/Gate/Artifact/Evaluation events;
- ignores duplicate cursors;
- detects gaps and requests replay;
- rebuilds identical state from event history;
- terminal Child Run appears as a new timeline item.

### `frontend/src/store/runStore.test.ts`

- create/cancel/resume/fork calls expected API;
- reconnect uses last cursor;
- unresolved Gate restored after reload;
- Gate response cannot be submitted twice.

### Component acceptance

- RunHeader shows status and evaluator summary.
- PlanCard and GateCard render structured fields, not parsed Markdown.
- ArtifactReadyCard opens preview by Artifact ID.
- Sources tab shows trust, origin and citations.
- Changes tab shows immutable versions and selected comparison.
- Run tab shows Steps, Checkpoints, Grants and Evaluation evidence.
- RecoveryCard distinguishes retry-safe and needs-attention.

Where browser component tests are not available without a new dependency, cover projection/store logic automatically and record the visual interaction cases in the manual smoke checklist.

## 14. Manual desktop smoke

1. Launch packaged app with no MCP/Sidecar process.
2. Confirm server address is loopback and port is non-fixed in production mode.
3. Complete the golden workflow with a real sample Workspace.
4. Refresh/reopen during approval and verify Gate restoration.
5. Disconnect/reconnect during streaming and verify timeline continuity.
6. Preview malicious fixture and confirm no active content.
7. Open/download Artifact via ID.
8. Quit during a write boundary and verify safe recovery prompt.
9. Inspect database and logs for secret sentinel.
10. Confirm existing conversations and artifacts remain readable.

## 15. Release gate matrix

| Gate | Required evidence |
| --- | --- |
| Domain correctness | All Harness state/store tests pass |
| Security containment | All security tests pass; no P0 bypass remains |
| API compatibility | New API + legacy façade tests pass |
| Golden workflow | success, partial and recovery E2E pass |
| Frontend | projection/store tests, lint and production build pass |
| Static quality | Deno check/lint/fmt pass for changed scope, with repository-wide debt recorded separately |
| Desktop behavior | manual smoke checklist signed with artifact/log evidence |

No “agent said complete” output can replace these gates.
