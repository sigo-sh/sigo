// DO → DO / D1 的 outbox sink 适配（ADR-0330 §2）：一批信封逐条交给 `deliver`，顺序执行；
// 某条抛错不挡后面的条目，逐条回结果：成功的照删，只有失败的按 outbox 退避重排（一条毒丸不拖累同批健康行）。
import type { OutboxEnvelope, Sink } from "@sigla/durable-work";

export function perEnvelopeSink<T>(
  deliver: (payload: T, envelope: OutboxEnvelope) => Promise<void>,
  onError?: (error: unknown, envelope: OutboxEnvelope) => void,
): Sink {
  return {
    async send(envelopes) {
      const delivered = new Set<string>();
      let failure: { error: unknown } | null = null;
      for (const envelope of envelopes) {
        try {
          await deliver(envelope.payload as T, envelope);
          delivered.add(envelope.id);
        } catch (error) {
          onError?.(error, envelope);
          failure ??= { error };
        }
      }
      return { delivered, error: failure?.error ?? null };
    },
  };
}
