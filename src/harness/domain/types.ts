export const RUN_STATUSES = [
  "queued",
  "running",
  "waiting_user",
  "waiting_approval",
  "retry_wait",
  "needs_attention",
  "recovering",
  "evaluating",
  "succeeded",
  "partial_success",
  "failed",
  "cancelled",
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];

export const TERMINAL_RUN_STATUSES = [
  "succeeded",
  "partial_success",
  "failed",
  "cancelled",
] as const satisfies readonly RunStatus[];

export const STEP_STATUSES = [
  "pending",
  "ready",
  "running",
  "waiting_user",
  "waiting_approval",
  "blocked",
  "retry_wait",
  "needs_attention",
  "succeeded",
  "partial_success",
  "failed",
  "skipped",
  "cancelled",
] as const;

export type StepStatus = (typeof STEP_STATUSES)[number];

export const TERMINAL_STEP_STATUSES = [
  "succeeded",
  "partial_success",
  "failed",
  "skipped",
  "cancelled",
] as const satisfies readonly StepStatus[];

export const TOOL_ATTEMPT_STATUSES = [
  "prepared",
  "started",
  "succeeded",
  "failed",
  "cancelled",
  "unknown",
] as const;

export type ToolAttemptStatus = (typeof TOOL_ATTEMPT_STATUSES)[number];

export const TERMINAL_TOOL_ATTEMPT_STATUSES = [
  "succeeded",
  "failed",
  "cancelled",
  "unknown",
] as const satisfies readonly ToolAttemptStatus[];

export const TOOL_EFFECT_STATES = [
  "none",
  "possible",
  "confirmed",
  "rolled_back",
  "unknown",
] as const;

export type ToolEffectState = (typeof TOOL_EFFECT_STATES)[number];

export const TOOL_IDEMPOTENCY_VALUES = [
  "idempotent",
  "non_idempotent",
  "conditional",
] as const;

export type ToolIdempotency = (typeof TOOL_IDEMPOTENCY_VALUES)[number];

export const TOOL_INVOCATION_STATUSES = [
  "pending",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "unknown",
] as const;

export type ToolInvocationStatus = (typeof TOOL_INVOCATION_STATUSES)[number];

export const HARNESS_PROFILES = ["desktop", "coding"] as const;
export type HarnessProfile = (typeof HARNESS_PROFILES)[number];

export const HARNESS_TRIGGER_TYPES = [
  "interactive",
  "automation",
  "file_watch",
  "recovery",
  "fork",
] as const;

export type HarnessTriggerType = (typeof HARNESS_TRIGGER_TYPES)[number];

export interface TransitionActor {
  readonly type: "system" | "user" | "tool" | "automation" | "recovery";
  readonly id?: string;
}

export interface TransitionReason {
  readonly code: string;
  readonly detail?: string;
  readonly actor?: TransitionActor;
}

export interface EntityTimestamps {
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly startedAt?: number;
  readonly finishedAt?: number;
}

export interface HarnessRun {
  readonly id: string;
  readonly parentRunId?: string;
  readonly conversationId?: string;
  readonly workspaceId?: string;
  readonly profile: HarnessProfile;
  readonly triggerType: HarnessTriggerType;
  readonly triggerRef?: string;
  readonly idempotencyKey?: string;
  readonly status: RunStatus;
  readonly summary: string;
  readonly input: unknown;
  readonly result?: unknown;
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly startedAt?: number;
  readonly finishedAt?: number;
}

export interface HarnessStep {
  readonly id: string;
  readonly runId: string;
  readonly parentStepId?: string;
  readonly ordinal: number;
  readonly kind: string;
  readonly title: string;
  readonly status: StepStatus;
  readonly required: boolean;
  readonly attemptCount: number;
  readonly input: unknown;
  readonly output?: unknown;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly recovery?: unknown;
  readonly version: number;
  readonly timestamps: EntityTimestamps;
}

export interface HarnessToolInvocation {
  readonly id: string;
  readonly runId: string;
  readonly stepId?: string;
  readonly toolName: string;
  readonly capability: string;
  readonly args: unknown;
  readonly resourceRef?: string;
  readonly effectSummary?: string;
  readonly idempotencyKey?: string;
  readonly idempotency: ToolIdempotency;
  readonly status: ToolInvocationStatus;
  readonly result?: unknown;
  readonly error?: unknown;
  readonly version: number;
  readonly timestamps: EntityTimestamps;
}

export interface HarnessToolAttempt {
  readonly id: string;
  readonly invocationId: string;
  readonly attemptNo: number;
  readonly status: ToolAttemptStatus;
  readonly effectState: ToolEffectState;
  readonly errorCode?: string;
  readonly version: number;
  readonly timestamps: EntityTimestamps;
}
