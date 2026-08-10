import { strict as assert } from "node:assert";

type DomainModule = typeof import("../../src/harness/domain/transitions.ts");
type TypesModule = typeof import("../../src/harness/domain/types.ts");
type TransitionErrorLike = {
  entity?: string;
  id?: string;
  from?: string;
  to?: string;
};

async function loadDomainModules(): Promise<
  { domain: DomainModule; types: TypesModule }
> {
  try {
    const [domain, types] = await Promise.all([
      import("../../src/harness/domain/transitions.ts"),
      import("../../src/harness/domain/types.ts"),
    ]);
    return { domain, types };
  } catch (error) {
    assert.fail(
      `Harness domain modules missing or unloadable: ${
        (error as Error).message
      }`,
    );
  }
}

function matchesTransitionError(
  error: unknown,
  expected: TransitionErrorLike,
): boolean {
  if (
    !(error instanceof Error) || typeof error !== "object" || error === null
  ) {
    return false;
  }
  const candidate = error as TransitionErrorLike;
  return candidate.entity === expected.entity &&
    candidate.id === expected.id &&
    candidate.from === expected.from &&
    candidate.to === expected.to;
}

Deno.test("transitionRun only allows the approved run graph and records lifecycle timestamps", async () => {
  const { domain, types } = await loadDomainModules();

  const reason = {
    code: "scheduler.start",
    detail: "begin run",
    actor: { type: "system", id: "scheduler" },
  } as const;

  const queued = {
    id: "run-queued",
    conversationId: "conversation-1",
    workspaceId: "workspace-1",
    profile: "desktop",
    triggerType: "interactive",
    status: "queued",
    summary: "draft response",
    input: { prompt: "hello" },
    version: 0,
    createdAt: 100,
    updatedAt: 100,
  } as const;

  const running = domain.transitionRun(queued, "running", 110, reason);
  assert.equal(queued.status, "queued");
  assert.equal(running.status, "running");
  assert.equal(running.version, 1);
  assert.equal(running.updatedAt, 110);
  assert.equal(running.startedAt, 110);
  assert.equal(running.finishedAt, undefined);
  assert.notStrictEqual(running, queued);

  const waitingApproval = domain.transitionRun(
    running,
    "waiting_approval",
    120,
    reason,
  );
  assert.equal(waitingApproval.status, "waiting_approval");
  assert.equal(waitingApproval.startedAt, 110);
  assert.equal(waitingApproval.finishedAt, undefined);
  assert.equal(waitingApproval.version, 2);

  const resumed = domain.transitionRun(waitingApproval, "running", 130, reason);
  assert.equal(resumed.status, "running");
  assert.equal(resumed.startedAt, 110);
  assert.equal(resumed.version, 3);

  const evaluating = domain.transitionRun(resumed, "evaluating", 140, reason);
  assert.equal(evaluating.status, "evaluating");
  assert.equal(evaluating.finishedAt, undefined);
  assert.equal(evaluating.version, 4);

  const succeeded = domain.transitionRun(evaluating, "succeeded", 150, reason);
  assert.equal(succeeded.status, "succeeded");
  assert.equal(succeeded.finishedAt, 150);
  assert.equal(succeeded.version, 5);

  const partial = domain.transitionRun(
    {
      ...queued,
      id: "run-partial",
      status: "needs_attention",
      version: 4,
      startedAt: 102,
      updatedAt: 140,
    },
    "partial_success",
    141,
    reason,
  );
  assert.equal(partial.status, "partial_success");
  assert.equal(partial.finishedAt, 141);

  const failed = domain.transitionRun(
    {
      ...queued,
      id: "run-failed",
      status: "running",
      version: 1,
      startedAt: 101,
      updatedAt: 101,
    },
    "failed",
    111,
    reason,
  );
  assert.equal(failed.status, "failed");
  assert.equal(failed.finishedAt, 111);

  const cancelled = domain.transitionRun(
    {
      ...queued,
      id: "run-cancelled",
      status: "retry_wait",
      version: 2,
      startedAt: 101,
      updatedAt: 109,
    },
    "cancelled",
    112,
    reason,
  );
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.finishedAt, 112);

  assert.equal(domain.isTerminalRunStatus("succeeded"), true);
  assert.equal(domain.isTerminalRunStatus("partial_success"), true);
  assert.equal(domain.isTerminalRunStatus("failed"), true);
  assert.equal(domain.isTerminalRunStatus("cancelled"), true);
  assert.equal(domain.isTerminalRunStatus("evaluating"), false);

  assert.throws(
    () => domain.transitionRun(succeeded, "running", 160, reason),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "run",
        id: "run-queued",
        from: "succeeded",
        to: "running",
      }),
  );

  assert.throws(
    () => domain.transitionRun(running, "succeeded", 145, reason),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "run",
        id: "run-queued",
        from: "running",
        to: "succeeded",
      }),
  );

  assert.throws(
    () => domain.transitionRun(running, "running", 146, reason),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "run",
        id: "run-queued",
        from: "running",
        to: "running",
      }),
  );
});

Deno.test("forkTerminalRun creates a queued child from a terminal parent and rejects non-terminal parents", async () => {
  const { domain } = await loadDomainModules();

  const parent = {
    id: "run-parent",
    conversationId: "conversation-7",
    workspaceId: "workspace-7",
    profile: "desktop",
    triggerType: "automation",
    triggerRef: "automation:doc",
    idempotencyKey: "idem-parent",
    status: "succeeded",
    summary: "assemble report",
    input: { task: "report" },
    result: { artifactId: "artifact-1" },
    version: 6,
    createdAt: 100,
    updatedAt: 190,
    startedAt: 110,
    finishedAt: 190,
  } as const;

  const child = domain.forkTerminalRun(parent, "run-child", 200);
  assert.deepEqual(
    child,
    {
      id: "run-child",
      parentRunId: "run-parent",
      conversationId: "conversation-7",
      workspaceId: "workspace-7",
      profile: "desktop",
      triggerType: "fork",
      triggerRef: "run-parent",
      status: "queued",
      summary: "assemble report",
      input: { task: "report" },
      version: 0,
      createdAt: 200,
      updatedAt: 200,
    },
  );

  assert.throws(
    () =>
      domain.forkTerminalRun(
        {
          ...parent,
          id: "run-live",
          status: "running",
          finishedAt: undefined,
        },
        "run-child-2",
        201,
      ),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "run",
        id: "run-live",
        from: "running",
        to: "queued",
      }),
  );
});
