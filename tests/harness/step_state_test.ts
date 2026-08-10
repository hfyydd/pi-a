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

Deno.test("transitionStep enforces the allowed graph, attempt counting, and terminal protections", async () => {
  const { domain, types } = await loadDomainModules();

  const reason = {
    code: "planner.step",
    detail: "advance step",
    actor: { type: "system", id: "planner" },
  } as const;

  const pending = {
    id: "step-1",
    runId: "run-1",
    ordinal: 0,
    kind: "plan",
    title: "build plan",
    status: "pending",
    required: true,
    attemptCount: 0,
    input: { query: "plan" },
    version: 0,
    timestamps: {
      createdAt: 10,
      updatedAt: 10,
    },
  } as const;

  const ready = domain.transitionStep(pending, "ready", 20, reason);
  assert.equal(ready.status, "ready");
  assert.equal(ready.attemptCount, 0);
  assert.equal(ready.version, 1);
  assert.equal(ready.timestamps.updatedAt, 20);
  assert.equal(ready.timestamps.startedAt, undefined);
  assert.equal(pending.status, "pending");

  const running = domain.transitionStep(ready, "running", 30, reason);
  assert.equal(running.status, "running");
  assert.equal(running.attemptCount, 1);
  assert.equal(running.version, 2);
  assert.equal(running.timestamps.startedAt, 30);
  assert.equal(running.timestamps.finishedAt, undefined);

  const waitingUser = domain.transitionStep(
    running,
    "waiting_user",
    40,
    reason,
  );
  assert.equal(waitingUser.status, "waiting_user");
  assert.equal(waitingUser.attemptCount, 1);
  assert.equal(waitingUser.timestamps.startedAt, 30);

  const resumed = domain.transitionStep(waitingUser, "running", 50, reason);
  assert.equal(resumed.status, "running");
  assert.equal(resumed.attemptCount, 2);
  assert.equal(resumed.timestamps.startedAt, 30);

  const needsAttention = domain.transitionStep(
    resumed,
    "needs_attention",
    60,
    reason,
  );
  assert.equal(needsAttention.status, "needs_attention");

  const partial = domain.transitionStep(
    needsAttention,
    "partial_success",
    70,
    reason,
  );
  assert.equal(partial.status, "partial_success");
  assert.equal(partial.timestamps.finishedAt, 70);

  const blocked = domain.transitionStep(ready, "blocked", 21, reason);
  assert.equal(blocked.status, "blocked");

  const backToReady = domain.transitionStep(blocked, "ready", 22, reason);
  assert.equal(backToReady.status, "ready");
  assert.equal(backToReady.attemptCount, 0);

  const skipped = domain.transitionStep(backToReady, "skipped", 23, reason);
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.timestamps.finishedAt, 23);

  const failed = domain.transitionStep(resumed, "failed", 61, reason);
  assert.equal(failed.status, "failed");
  assert.equal(failed.timestamps.finishedAt, 61);

  const cancelled = domain.transitionStep(waitingUser, "cancelled", 41, reason);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.timestamps.finishedAt, 41);

  assert.equal(domain.isTerminalStepStatus("succeeded"), true);
  assert.equal(domain.isTerminalStepStatus("partial_success"), true);
  assert.equal(domain.isTerminalStepStatus("failed"), true);
  assert.equal(domain.isTerminalStepStatus("skipped"), true);
  assert.equal(domain.isTerminalStepStatus("cancelled"), true);
  assert.equal(domain.isTerminalStepStatus("blocked"), false);

  assert.throws(
    () => domain.transitionStep(partial, "running", 80, reason),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "step",
        id: "step-1",
        from: "partial_success",
        to: "running",
      }),
  );

  assert.throws(
    () => domain.transitionStep(ready, "ready", 24, reason),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "step",
        id: "step-1",
        from: "ready",
        to: "ready",
      }),
  );

  assert.throws(
    () => domain.transitionStep(pending, "running", 25, reason),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "step",
        id: "step-1",
        from: "pending",
        to: "running",
      }),
  );
});

Deno.test("areRequiredStepsTerminal only depends on required steps reaching terminal states", async () => {
  const { domain } = await loadDomainModules();

  const requiredDone = {
    id: "step-required",
    runId: "run-2",
    ordinal: 0,
    kind: "artifact",
    title: "export pdf",
    status: "succeeded",
    required: true,
    attemptCount: 1,
    input: {},
    output: { artifactId: "a-1" },
    version: 1,
    timestamps: {
      createdAt: 1,
      updatedAt: 2,
      startedAt: 2,
      finishedAt: 3,
    },
  } as const;

  const optionalLive = {
    id: "step-optional",
    runId: "run-2",
    ordinal: 1,
    kind: "note",
    title: "capture note",
    status: "running",
    required: false,
    attemptCount: 1,
    input: {},
    version: 1,
    timestamps: {
      createdAt: 1,
      updatedAt: 4,
      startedAt: 4,
    },
  } as const;

  const requiredLive = {
    ...optionalLive,
    id: "step-required-live",
    ordinal: 2,
    required: true,
  } as const;

  assert.equal(domain.areRequiredStepsTerminal([]), true);
  assert.equal(domain.areRequiredStepsTerminal([optionalLive]), true);
  assert.equal(
    domain.areRequiredStepsTerminal([requiredDone, optionalLive]),
    true,
  );
  assert.equal(
    domain.areRequiredStepsTerminal([requiredDone, requiredLive]),
    false,
  );
});
