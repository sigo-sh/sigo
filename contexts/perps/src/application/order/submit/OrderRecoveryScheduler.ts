export type DeadlineResult<T> =
  { readonly status: "completed"; readonly value: T } | { readonly status: "deadline" };

export interface OrderRecoveryScheduler {
  now(): number;
  wait(delayMs: number): Promise<void>;
  runBeforeDeadline<T>(
    deadlineAtMs: number,
    operation: () => Promise<T>,
  ): Promise<DeadlineResult<T>>;
}
