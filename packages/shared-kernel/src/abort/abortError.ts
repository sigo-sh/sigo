const ABORT_ERROR_NAME = "AbortError";

/**
 * 造一个 `name === "AbortError"` 的错误，**不碰 `DOMException`**。
 *
 * Hermes（RN 运行时）不提供 `DOMException` 全局，`new DOMException(...)` / `x instanceof DOMException`
 * 当场抛 `ReferenceError: Property 'DOMException' doesn't exist`；内核被 web 与原生两壳共用，
 * 故 abort 错误的构造与识别一律走这里。
 */
export function createAbortError(message = "Aborted"): Error {
  const error = new Error(message);
  error.name = ABORT_ERROR_NAME;
  return error;
}

/**
 * 认 abort 错误只看 `name`——`DOMException`（web fetch）与 {@link createAbortError} 都能命中。
 * 刻意不做 `instanceof Error`：`DOMException` 是否继承 `Error` 随运行时而异（Node 下就不是）。
 */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { readonly name: unknown }).name === ABORT_ERROR_NAME
  );
}
