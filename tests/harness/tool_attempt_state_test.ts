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

Deno.test("transitionAttempt enforces lifecycle edges and recoverInterruptedAttempt marks uncertain effects", async () => {
  const { domain } = await loadDomainModules();

  const prepared = {
    id: "attempt-1",
    invocationId: "invoke-1",
    attemptNo: 1,
    status: "prepared",
    effectState: "none",
    version: 0,
    timestamps: {
      createdAt: 10,
      updatedAt: 10,
    },
  } as const;

  const started = domain.transitionAttempt(prepared, "started", 20);
  assert.equal(started.status, "started");
  assert.equal(started.version, 1);
  assert.equal(started.timestamps.updatedAt, 20);
  assert.equal(started.timestamps.startedAt, 20);
  assert.equal(started.timestamps.finishedAt, undefined);
  assert.equal(prepared.status, "prepared");

  const succeeded = domain.transitionAttempt(started, "succeeded", 30);
  assert.equal(succeeded.status, "succeeded");
  assert.equal(succeeded.timestamps.finishedAt, 30);
  assert.equal(succeeded.version, 2);

  const failed = domain.transitionAttempt(
    {
      ...prepared,
      id: "attempt-failed",
      status: "started",
      version: 1,
      timestamps: { ...prepared.timestamps, updatedAt: 15, startedAt: 15 },
    },
    "failed",
    25,
  );
  assert.equal(failed.status, "failed");
  assert.equal(failed.timestamps.finishedAt, 25);

  const cancelled = domain.transitionAttempt(prepared, "cancelled", 21);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.timestamps.finishedAt, 21);

  const unknown = domain.transitionAttempt(
    {
      ...prepared,
      id: "attempt-unknown",
      status: "started",
      effectState: "possible",
      version: 1,
      timestamps: { ...prepared.timestamps, updatedAt: 18, startedAt: 18 },
    },
    "unknown",
    28,
  );
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.timestamps.finishedAt, 28);

  const recovered = domain.recoverInterruptedAttempt(
    {
      ...prepared,
      id: "attempt-recover",
      status: "started",
      effectState: "possible",
      version: 3,
      timestamps: { ...prepared.timestamps, updatedAt: 19, startedAt: 19 },
    },
    31,
  );
  assert.equal(recovered.status, "unknown");
  assert.equal(recovered.effectState, "unknown");
  assert.equal(recovered.version, 4);
  assert.equal(recovered.timestamps.finishedAt, 31);

  const preservedConfirmed = domain.recoverInterruptedAttempt(
    {
      ...prepared,
      id: "attempt-confirmed",
      status: "started",
      effectState: "confirmed",
      version: 2,
      timestamps: { ...prepared.timestamps, updatedAt: 17, startedAt: 17 },
    },
    32,
  );
  assert.equal(preservedConfirmed.effectState, "confirmed");

  const startedRolledBack = {
    ...prepared,
    id: "attempt-rolled-back",
    status: "started",
    effectState: "rolled_back",
    version: 6,
    timestamps: {
      ...prepared.timestamps,
      updatedAt: 23,
      startedAt: 23,
    },
  } as const;
  const recoveredRolledBack = domain.recoverInterruptedAttempt(
    startedRolledBack,
    35,
  );
  assert.equal(recoveredRolledBack.status, "unknown");
  assert.equal(recoveredRolledBack.effectState, "rolled_back");
  assert.equal(recoveredRolledBack.version, 7);
  assert.deepEqual(recoveredRolledBack.timestamps, {
    createdAt: 10,
    updatedAt: 35,
    startedAt: 23,
    finishedAt: 35,
  });
  assert.equal(startedRolledBack.status, "started");
  assert.equal(startedRolledBack.effectState, "rolled_back");
  assert.equal(startedRolledBack.version, 6);
  assert.deepEqual(startedRolledBack.timestamps, {
    createdAt: 10,
    updatedAt: 23,
    startedAt: 23,
  });

  assert.throws(
    () => domain.transitionAttempt(succeeded, "started", 40),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "tool_attempt",
        id: "attempt-1",
        from: "succeeded",
        to: "started",
      }),
  );

  assert.throws(
    () => domain.transitionAttempt(prepared, "prepared", 22),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "tool_attempt",
        id: "attempt-1",
        from: "prepared",
        to: "prepared",
      }),
  );

  assert.throws(
    () => domain.recoverInterruptedAttempt(prepared, 33),
    (error: unknown) =>
      error instanceof domain.HarnessTransitionError &&
      matchesTransitionError(error, {
        entity: "tool_attempt",
        id: "attempt-1",
        from: "prepared",
        to: "unknown",
      }),
  );
});

Deno.test("mayAutoRetry only allows unknown attempts that remain safe to retry", async () => {
  const { domain } = await loadDomainModules();

  const idempotentInvocation = {
    id: "invoke-idempotent",
    runId: "run-1",
    stepId: "step-1",
    toolName: "fetch",
    capability: "web.fetch",
    args: { url: "https://example.com" },
    idempotency: "idempotent",
    status: "unknown",
    version: 0,
    timestamps: {
      createdAt: 1,
      updatedAt: 1,
    },
  } as const;

  const conditionalInvocation = {
    ...idempotentInvocation,
    id: "invoke-conditional",
    idempotency: "conditional",
  } as const;

  const nonIdempotentInvocation = {
    ...idempotentInvocation,
    id: "invoke-non-idempotent",
    idempotency: "non_idempotent",
  } as const;

  const attemptOne = {
    id: "attempt-1",
    invocationId: "invoke-idempotent",
    attemptNo: 1,
    status: "unknown",
    effectState: "none",
    version: 1,
    timestamps: {
      createdAt: 1,
      updatedAt: 2,
      startedAt: 2,
      finishedAt: 3,
    },
  } as const;

  const attemptTwo = {
    ...attemptOne,
    id: "attempt-2",
    invocationId: "invoke-idempotent",
    attemptNo: 2,
    effectState: "possible",
  } as const;

  assert.equal(attemptOne.attemptNo < attemptTwo.attemptNo, true);
  assert.equal(attemptOne.invocationId, attemptTwo.invocationId);

  assert.equal(domain.mayAutoRetry(idempotentInvocation, attemptOne), true);
  assert.equal(domain.mayAutoRetry(idempotentInvocation, attemptTwo), true);

  assert.equal(
    domain.mayAutoRetry(
      conditionalInvocation,
      {
        ...attemptOne,
        invocationId: "invoke-conditional",
        effectState: "none",
      },
    ),
    true,
  );
  assert.equal(
    domain.mayAutoRetry(
      conditionalInvocation,
      {
        ...attemptOne,
        invocationId: "invoke-conditional",
        effectState: "possible",
      },
    ),
    false,
  );
  assert.equal(
    domain.mayAutoRetry(
      conditionalInvocation,
      {
        ...attemptOne,
        invocationId: "invoke-conditional",
        effectState: "unknown",
      },
    ),
    false,
  );
  assert.equal(
    domain.mayAutoRetry(
      nonIdempotentInvocation,
      {
        ...attemptOne,
        invocationId: "invoke-non-idempotent",
        effectState: "unknown",
      },
    ),
    false,
  );
  assert.equal(
    domain.mayAutoRetry(
      nonIdempotentInvocation,
      {
        ...attemptOne,
        invocationId: "invoke-non-idempotent",
        effectState: "possible",
      },
    ),
    false,
  );
  assert.equal(
    domain.mayAutoRetry(
      nonIdempotentInvocation,
      {
        ...attemptOne,
        invocationId: "invoke-non-idempotent",
        effectState: "confirmed",
      },
    ),
    false,
  );
  assert.equal(
    domain.mayAutoRetry(
      idempotentInvocation,
      { ...attemptOne, status: "failed" },
    ),
    false,
  );
});
