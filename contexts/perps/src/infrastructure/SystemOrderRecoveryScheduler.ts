import type {
  DeadlineResult,
  OrderRecoveryScheduler,
} from "../application/order/submit/OrderRecoveryScheduler";

function runBeforeDeadline<T>(
  deadlineAtMs: number,
  operation: () => Promise<T>,
): Promise<DeadlineResult<T>> {
  const remainingMs = deadlineAtMs - Date.now();
  if (remainingMs <= 0) return Promise.resolve({ status: "deadline" });

  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      settled = true;
      resolve({ status: "deadline" });
    }, remainingMs);

    Promise.resolve()
      .then(operation)
      .then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutId);
          resolve({ status: "completed", value });
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutId);
          reject(
            error instanceof Error
              ? error
              : new Error("Order recovery operation failed", { cause: error }),
          );
        },
      );
  });
}

export const systemOrderRecoveryScheduler: OrderRecoveryScheduler = {
  now: () => Date.now(),
  wait: (delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)),
  runBeforeDeadline,
};
