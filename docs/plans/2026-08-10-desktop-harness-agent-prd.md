# Pi-a Desktop Harness Agent v1 PRD

**Owner:** Pi-a Desktop

**Status:** Approved for implementation

**Architecture reference:** `docs/plans/2026-08-10-desktop-harness-agent-design.md`

## 1. Problem

Pi-a already exposes conversations, model providers, document tools, web tools, memory, workspaces, artifacts and automations, but execution is still coordinated by one chat-centric process:

- a prompt starts an in-memory provider call;
- tool authorization is represented by broad `readonly/default/full` modes;
- confirmation and user input are held in process memory;
- streaming events are not durable;
- file APIs accept raw paths;
- completion is inferred from agent output rather than verified deliverables;
- restart, reconnect and unknown side effects have no explicit recovery contract.

This makes the product capable of demos but not yet trustworthy for multi-step desktop work.

## 2. Product outcome

Build a local-first Desktop Harness Agent that can execute a complete knowledge/document task as a durable, inspectable and recoverable Run:

> Sources → optional research → structured plan → approval → DOCX → preview/revision/versioning → PDF → deterministic evaluation.

The user should be able to answer five questions at any time:

1. What is the agent trying to produce?
2. Which step is running or blocked?
3. Which local or remote sources were used?
4. Which side effects were approved and actually happened?
5. What evidence proves that the result is complete?

## 3. Primary user

A knowledge worker using Pi-a as a macOS desktop application to:

- synthesize local notes and documents;
- optionally research public sources;
- create a professional Word deliverable;
- review and revise it;
- export the accepted version to PDF;
- retain an audit trail without sending local data remotely by default.

## 4. Jobs to be done

### JTBD-1: Build a document from local evidence

When I give Pi-a a workspace and a document goal, I want it to identify relevant sources, show its plan, and generate a structured document so I do not have to manually coordinate many tools.

### JTBD-2: Keep control of side effects

When the agent is about to write, overwrite, export or send local content remotely, I want a precise approval card so I understand the resource, effect and scope of the permission.

### JTBD-3: Recover from interruption safely

When the app or network stops during a task, I want the task to resume from a safe checkpoint, without silently repeating an operation that may already have happened.

### JTBD-4: Verify the deliverable

When the agent says the task is complete, I want concrete checks for files, versions, structure, evidence and approvals so I can trust the result.

## 5. v1 user journey

1. User selects or creates a Conversation and Workspace.
2. User enters a document task and optionally attaches files.
3. Pi-a creates a Run immediately and displays its ID and status.
4. Pi-a registers sources as Context Segments and optionally asks whether remote research/egress is allowed.
5. Pi-a creates a structured plan and opens a Gate for approval.
6. After approval, Pi-a reads/indexes permitted sources and generates DOCX v1.
7. Pi-a registers the file as an Artifact and displays a safe preview.
8. User requests changes; Pi-a creates DOCX v2 and keeps v1.
9. User approves export; Pi-a creates a PDF related to the accepted DOCX version.
10. Deterministic evaluation runs and displays pass/fail evidence.
11. Run reaches `succeeded`, or remains actionable with repair/recovery options.

## 6. Functional requirements

### FR-1 Run lifecycle

- Every interactive prompt, artifact revision, automation trigger, file-watch trigger, resume and fork creates or references a persisted Run.
- A Run has a Profile, trigger, Conversation, optional Workspace, parent Run, status, version and timestamps.
- Run transitions are centrally validated.
- A terminal Run is immutable; continuation creates a Child Run.

### FR-2 Step lifecycle

- A Run contains ordered Steps.
- Each Step records kind, status, input/output summary, attempt count and error/recovery metadata.
- Waiting, retry, skip, partial success and cancellation are explicit states.

### FR-3 durable events

- Every material state transition produces a persisted event in the same transaction.
- Events have monotonic cursors per Run.
- Clients can list events after a cursor and reconnect to SSE without losing or duplicating business events.
- Event replay never re-executes tools.

### FR-4 Gate and approval

- Approval, user questions, reconciliation and partial acceptance use one Gate abstraction.
- Gate responses are single-use and idempotent.
- Approval produces a resource- and Run-scoped PolicyGrant, not a global `full` permission.
- Reloading the UI restores unresolved Gates.

### FR-5 capability policy

- Every tool declares capability, resource selector, effect, idempotency and input/output schema.
- Every invocation receives an `allow`, `deny` or `require_approval` PolicyDecision.
- All actual tool execution goes through ToolBroker.
- General shell, untrusted MCP and desktop control are denied in Desktop Profile v1.

### FR-6 tool attempts and recovery

- Logical ToolInvocation is separated from physical ToolAttempt.
- External side effects use `prepared → started → result`.
- A crash after `started` produces `unknown`.
- Unknown non-idempotent effects require human reconciliation and are never auto-retried.

### FR-7 context trust

- Local files, RAG, web content, memory, experts, skills and tool output become Context Segments.
- Each segment declares source, hash, trust, instruction mode, sensitivity, egress and citation metadata.
- Untrusted/data-only content cannot become agent instructions.
- Context construction is deterministic and inspectable.

### FR-8 data egress

- Remote model, embedding, connector and MCP calls create an Egress Manifest.
- Remote embedding is off by default.
- Sending local file content remotely requires an applicable grant.
- The UI can show the destination and selected Context Segments.

### FR-9 secret isolation

- Secrets are represented by opaque handles.
- Only trusted adapters can resolve a handle at the call boundary.
- Secret values never enter prompts, tool results, messages, events, audit logs, application logs or artifacts.
- Cloud connection tools return connection status, not credentials.

### FR-10 path safety

- Public APIs use Workspace, Attachment, Artifact or Temp handles instead of arbitrary paths.
- Resolution prevents traversal and symlink escape.
- New files validate the nearest existing parent and re-check before creation.
- Open, preview, read and download operate only on registered resources.

### FR-11 URL safety

- Public fetch defaults to HTTPS.
- DNS and every redirect hop are checked against private, loopback, metadata and reserved address ranges.
- Response time, redirects, MIME and decompressed size are bounded.
- No local credentials or cookies are forwarded.

### FR-12 artifacts

- Generated files have stable Artifact IDs and immutable versions.
- DOCX revisions preserve history.
- PDF export records which DOCX version it derives from.
- Preview/open/download use Artifact IDs.
- Artifact discovery never parses file paths from assistant prose.

### FR-13 evaluation

- The system evaluates completeness, artifact validity, document structure, approval coverage, integrity, evidence, export relationship and safety.
- Each check stores evidence and a reason.
- Run success is decided from required checks, not an LLM completion claim.
- A repairable failure can create a new Step; the user may explicitly accept partial success.

### FR-14 UI

- The center column displays a Run timeline with structured cards.
- The right column provides Artifacts, Sources, Changes and Run tabs.
- Pending Gates and recovery actions survive refresh.
- UI state is derived from Run/Event APIs, not message-text parsing.

### FR-15 automation

- Scheduler creates an idempotent Run and waits for its actual terminal status.
- Duplicate scheduled executions are prevented with leases/idempotency keys.
- File Watch builds a baseline, debounces changes and fingerprints content.
- Unattended execution requires a narrow pre-approved grant or waits for approval.

### FR-16 local HTTP security

- Server binds only to `127.0.0.1`.
- Production selects a random port.
- A one-time bootstrap exchanges for a strict local session cookie.
- State-changing requests require CSRF and valid Origin/Host.
- SSE is authenticated.
- Responses apply restrictive security headers and sanitized previews.

## 7. Non-functional requirements

### Reliability

- State/event atomicity for every state transition.
- Repeatable recovery after process termination at any Attempt boundary.
- Idempotent Gate responses and automation triggers.

### Security

- Default-deny for undeclared capabilities.
- No raw path trust boundary.
- No secret persistence.
- No remote local-data egress without policy evidence.

### Performance

- Run/event queries remain responsive with 10,000 events per Run.
- SSE reconnect returns only events after the supplied cursor.
- Context assembly applies deterministic token/size budgets.

### Maintainability

- Harness domain code does not depend on HTTP, React or Deno Desktop APIs.
- SQLite, LocalPiProvider, tools and HTTP are adapters.
- Schema changes are versioned migrations.
- New capabilities require catalog registration and policy tests.

### Compatibility

- Existing conversations and messages remain readable.
- Legacy prompt/event/confirm/ask APIs function as temporary façades during migration.
- Existing document tools remain reusable behind ToolBroker.

## 8. Security launch gates

The v1 feature cannot be enabled unless:

- main HTTP listener is loopback-only;
- Sidecar and runtime MCP writes are disabled by default;
- API session/CSRF/Origin/Host guards cover all API routes;
- raw file read/open/preview paths are removed or guarded by resource handles;
- secret sentinel tests show no leakage;
- URL policy rejects loopback/private/metadata and private redirects;
- unsafe DOCX HTML rendering is removed or sanitized.

## 9. Success metrics

### Product metrics

- ≥ 90% of golden-flow test tasks reach an evaluator-backed terminal state without manual restart.
- 100% of displayed successful tasks have passing required evaluation evidence.
- 100% of generated/opened/downloaded files are reachable through Artifact IDs.

### Reliability metrics

- 0 duplicate non-idempotent tool effects in crash-boundary tests.
- 0 lost persisted events in reconnect/restart tests.
- 100% of unresolved Gates restored after reload.

### Security metrics

- 0 raw secret sentinel occurrences across prompts, DB, event stream and logs.
- 0 successful path traversal/symlink escape cases in the security suite.
- 0 successful private-network URL fetches in the SSRF suite.
- 0 unauthenticated state-changing API calls.

## 10. Release slices

### Slice A: Foundation and containment

Tests, migration system, loopback/auth guard, Sidecar/MCP off, secret redaction, path/URL policy and safe preview.

### Slice B: Durable control plane

Run/Step/Event/Gate/Checkpoint stores, state machines, API and legacy façades.

### Slice C: Controlled execution

ContextAssembler, PolicyEngine, ToolBroker, SecretBroker, LocalPi adapter and egress manifests.

### Slice D: Golden workflow

Sources/plan/approval/DOCX/version/PDF/evaluator plus timeline and Artifact Workspace.

### Slice E: Recovery and automation

Unknown-effect reconciliation, child Run, scheduler lease/idempotency and file-watch hardening.

## 11. Acceptance

The authoritative v1 acceptance checklist is the twenty-point completion definition in the architecture document plus the executable cases in:

`docs/plans/2026-08-10-desktop-harness-agent-test-spec.md`
