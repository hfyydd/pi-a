import {
  type HarnessRun,
  type HarnessStep,
  type HarnessToolAttempt,
  type HarnessToolInvocation,
  type RunStatus,
  type StepStatus,
  TERMINAL_RUN_STATUSES,
  TERMINAL_STEP_STATUSES,
  TERMINAL_TOOL_ATTEMPT_STATUSES,
  type ToolAttemptStatus,
  type ToolEffectState,
  type TransitionReason,
} from "./types.ts";

type EntityKind = "run" | "step" | "tool_attempt";

export class HarnessTransitionError extends Error {
  readonly entity: EntityKind;
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly reason?: TransitionReason;

  constructor(
    entity: EntityKind,
    id: string,
    from: string,
    to: string,
    message: string,
    reason?: TransitionReason,
  ) {
    super(message);
    this.name = "HarnessTransitionError";
    this.entity = entity;
    this.id = id;
    this.from = from;
    this.to = to;
    this.reason = reason;
  }
}

const RUN_TRANSITIONS: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  queued: ["running", "cancelled"],
  running: [
    "waiting_user",
    "waiting_approval",
    "retry_wait",
    "needs_attention",
    "evaluating",
    "failed",
    "cancelled",
  ],
  waiting_user: ["running", "failed", "cancelled"],
  waiting_approval: ["running", "failed", "cancelled"],
  retry_wait: ["running", "failed", "cancelled"],
  needs_attention: ["recovering", "partial_success", "failed", "cancelled"],
  recovering: ["running", "needs_attention", "failed", "cancelled"],
  evaluating: [
    "running",
    "succeeded",
    "partial_success",
    "failed",
    "needs_attention",
    "cancelled",
  ],
  succeeded: [],
  partial_success: [],
  failed: [],
  cancelled: [],
};

const STEP_TRANSITIONS: Readonly<Record<StepStatus, readonly StepStatus[]>> = {
  pending: ["ready", "skipped", "cancelled"],
  ready: ["running", "blocked", "skipped", "cancelled"],
  running: [
    "waiting_user",
    "waiting_approval",
    "blocked",
    "retry_wait",
    "needs_attention",
    "succeeded",
    "partial_success",
    "failed",
    "cancelled",
  ],
  waiting_user: ["running", "failed", "cancelled"],
  waiting_approval: ["running", "failed", "cancelled"],
  blocked: ["ready", "skipped", "failed", "cancelled"],
  retry_wait: ["running", "failed", "cancelled"],
  needs_attention: ["running", "partial_success", "failed", "cancelled"],
  succeeded: [],
  partial_success: [],
  failed: [],
  skipped: [],
  cancelled: [],
};

const TOOL_ATTEMPT_TRANSITIONS: Readonly<
  Record<ToolAttemptStatus, readonly ToolAttemptStatus[]>
> = {
  prepared: ["started", "cancelled"],
  started: ["succeeded", "failed", "cancelled", "unknown"],
  succeeded: [],
  failed: [],
  cancelled: [],
  unknown: [],
};

const TERMINAL_RUN_STATUS_SET = new Set<string>(TERMINAL_RUN_STATUSES);
const TERMINAL_STEP_STATUS_SET = new Set<string>(TERMINAL_STEP_STATUSES);
const TERMINAL_TOOL_ATTEMPT_STATUS_SET = new Set<string>(
  TERMINAL_TOOL_ATTEMPT_STATUSES,
);

function assertTransitionAllowed(
  entity: EntityKind,
  id: string,
  from: string,
  to: string,
  allowed: readonly string[],
  reason?: TransitionReason,
): void {
  if (from === to) {
    throw new HarnessTransitionError(
      entity,
      id,
      from,
      to,
      `${entity} ${id} cannot stay in ${from}`,
      reason,
    );
  }
  if (!allowed.includes(to)) {
    throw new HarnessTransitionError(
      entity,
      id,
      from,
      to,
      `${entity} ${id} cannot transition from ${from} to ${to}`,
      reason,
    );
  }
}

export function isTerminalRunStatus(status: RunStatus): boolean {
  return TERMINAL_RUN_STATUS_SET.has(status);
}

export function isTerminalStepStatus(status: StepStatus): boolean {
  return TERMINAL_STEP_STATUS_SET.has(status);
}

export function transitionRun(
  run: HarnessRun,
  to: RunStatus,
  at: number,
  reason: TransitionReason,
): HarnessRun {
  if (isTerminalRunStatus(run.status)) {
    throw new HarnessTransitionError(
      "run",
      run.id,
      run.status,
      to,
      `run ${run.id} is already terminal`,
      reason,
    );
  }
  assertTransitionAllowed(
    "run",
    run.id,
    run.status,
    to,
    RUN_TRANSITIONS[run.status],
    reason,
  );

  return {
    ...run,
    status: to,
    version: run.version + 1,
    updatedAt: at,
    startedAt: run.startedAt ?? (to === "running" ? at : undefined),
    finishedAt: isTerminalRunStatus(to) ? at : run.finishedAt,
  };
}

export function forkTerminalRun(
  parent: HarnessRun,
  newId: string,
  at: number,
): HarnessRun {
  if (!isTerminalRunStatus(parent.status)) {
    throw new HarnessTransitionError(
      "run",
      parent.id,
      parent.status,
      "queued",
      `run ${parent.id} must be terminal before forking`,
    );
  }

  return {
    id: newId,
    parentRunId: parent.id,
    conversationId: parent.conversationId,
    workspaceId: parent.workspaceId,
    profile: parent.profile,
    triggerType: "fork",
    triggerRef: parent.id,
    status: "queued",
    summary: parent.summary,
    input: parent.input,
    version: 0,
    createdAt: at,
    updatedAt: at,
  };
}

export function transitionStep(
  step: HarnessStep,
  to: StepStatus,
  at: number,
  reason: TransitionReason,
): HarnessStep {
  if (isTerminalStepStatus(step.status)) {
    throw new HarnessTransitionError(
      "step",
      step.id,
      step.status,
      to,
      `step ${step.id} is already terminal`,
      reason,
    );
  }
  assertTransitionAllowed(
    "step",
    step.id,
    step.status,
    to,
    STEP_TRANSITIONS[step.status],
    reason,
  );

  return {
    ...step,
    status: to,
    attemptCount: to === "running" ? step.attemptCount + 1 : step.attemptCount,
    version: step.version + 1,
    timestamps: {
      ...step.timestamps,
      updatedAt: at,
      startedAt: step.timestamps.startedAt ??
        (to === "running" ? at : undefined),
      finishedAt: isTerminalStepStatus(to) ? at : step.timestamps.finishedAt,
    },
  };
}

export function areRequiredStepsTerminal(
  steps: readonly HarnessStep[],
): boolean {
  return steps.filter((step) => step.required).every((step) =>
    isTerminalStepStatus(step.status)
  );
}

function isTerminalAttemptStatus(status: ToolAttemptStatus): boolean {
  return TERMINAL_TOOL_ATTEMPT_STATUS_SET.has(status);
}

export function transitionAttempt(
  attempt: HarnessToolAttempt,
  to: ToolAttemptStatus,
  at: number,
): HarnessToolAttempt {
  if (isTerminalAttemptStatus(attempt.status)) {
    throw new HarnessTransitionError(
      "tool_attempt",
      attempt.id,
      attempt.status,
      to,
      `tool attempt ${attempt.id} is already terminal`,
    );
  }
  assertTransitionAllowed(
    "tool_attempt",
    attempt.id,
    attempt.status,
    to,
    TOOL_ATTEMPT_TRANSITIONS[attempt.status],
  );

  return {
    ...attempt,
    status: to,
    version: attempt.version + 1,
    timestamps: {
      ...attempt.timestamps,
      updatedAt: at,
      startedAt: attempt.timestamps.startedAt ??
        (to === "started" ? at : undefined),
      finishedAt: isTerminalAttemptStatus(to)
        ? at
        : attempt.timestamps.finishedAt,
    },
  };
}

export function recoverInterruptedAttempt(
  attempt: HarnessToolAttempt,
  at: number,
): HarnessToolAttempt {
  if (attempt.status !== "started") {
    throw new HarnessTransitionError(
      "tool_attempt",
      attempt.id,
      attempt.status,
      "unknown",
      `tool attempt ${attempt.id} must be started before recovery`,
    );
  }

  const effectState: ToolEffectState = (
      attempt.effectState === "confirmed" ||
      attempt.effectState === "rolled_back"
    )
    ? attempt.effectState
    : "unknown";

  return {
    ...attempt,
    status: "unknown",
    effectState,
    version: attempt.version + 1,
    timestamps: {
      ...attempt.timestamps,
      updatedAt: at,
      finishedAt: at,
    },
  };
}

export function mayAutoRetry(
  invocation: HarnessToolInvocation,
  attempt: HarnessToolAttempt,
): boolean {
  if (attempt.status !== "unknown") {
    return false;
  }

  switch (invocation.idempotency) {
    case "idempotent":
      return true;
    case "conditional":
      return attempt.effectState === "none";
    case "non_idempotent":
      return false;
  }
}
