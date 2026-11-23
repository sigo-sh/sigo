import type { ModelErrorCode } from "@sigla/agent-tooling";

/**
 * 归一后的模型调用错误：message 只是错误码，provider 原始错误（可能夹带 key 片段 / 用户内容）只挂在
 * `cause` 上，不进 harness 落库的失败原因、不上客户端、不进日志（SIGLA-1646）。
 */
export class ModelCallError extends Error {
  readonly code: ModelErrorCode;

  constructor(code: ModelErrorCode, options?: { cause?: unknown }) {
    super(code, options);
    this.name = "ModelCallError";
    this.code = code;
  }

  /** 限流：harness 按中断重试（退避），重试耗尽才记 Run 失败；其余错误这一轮直接失败。 */
  get retryable(): boolean {
    return this.code === "rate_limited";
  }

  /** 输入超过上下文窗口（ADR-0242 §6）：不故障切换、不重试，记标记让下一次 Run 首调前强制压缩。 */
  get contextOverflow(): boolean {
    return this.code === "context_overflow";
  }
}
