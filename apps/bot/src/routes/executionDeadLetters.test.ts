import { describe, expect, it, vi } from "vitest";

import { consumeExecutionDeadLetters, isDeadLetterQueue } from "./executionEvents";

describe("执行事件死信消费（SIG-47）", () => {
  it("只认 `-dlq-<网>` 结尾的队列", () => {
    expect(isDeadLetterQueue("sigla-execution-events-dlq-testnet")).toBe(true);
    expect(isDeadLetterQueue("sigla-execution-events-testnet")).toBe(false);
    expect(isDeadLetterQueue("sigla-execution-events-local")).toBe(false);
  });

  it("逐条留痕（不含内容）后确认，不重放；坏形状也确认", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ack = vi.fn();
    const retry = vi.fn();
    const message = (body: unknown) => ({ body, attempts: 6, ack, retry }) as unknown as Message;
    consumeExecutionDeadLetters({
      queue: "sigla-execution-events-dlq-testnet",
      messages: [message({ nonsense: true }), message("x")],
    } as unknown as MessageBatch);
    expect(ack).toHaveBeenCalledTimes(2);
    expect(retry).not.toHaveBeenCalled();
    expect(error.mock.calls.map(([line]) => JSON.parse(line as string))).toEqual([
      expect.objectContaining({
        event: "execution_event_dead_letter",
        type: "invalid",
        attempts: 6,
      }),
      expect.objectContaining({
        event: "execution_event_dead_letter",
        type: "invalid",
        attempts: 6,
      }),
    ]);
    error.mockRestore();
  });
});
