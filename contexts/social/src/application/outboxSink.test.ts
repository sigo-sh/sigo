import { describe, expect, it, vi } from "vitest";

import type { OutboxEnvelope } from "@sigla/durable-work";

import { perEnvelopeSink } from "./outboxSink";

const envelope = (id: string): OutboxEnvelope => ({ id, topic: "t", payload: { id }, trace: null });

describe("perEnvelopeSink", () => {
  it("按顺序逐条投；某条抛错不挡后面的，逐条回结果（成功 id + 第一个错）并逐条回调 onError", async () => {
    const delivered: string[] = [];
    const onError = vi.fn();
    const sink = perEnvelopeSink<{ id: string }>(({ id }) => {
      if (id === "b" || id === "c") return Promise.reject(new Error(`boom ${id}`));
      delivered.push(id);
      return Promise.resolve();
    }, onError);

    const result = await sink.send([envelope("a"), envelope("b"), envelope("c"), envelope("d")]);
    expect(delivered).toEqual(["a", "d"]);
    expect(result).toEqual({ delivered: new Set(["a", "d"]), error: new Error("boom b") });
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it("全部成功：全部 id 都在 delivered", async () => {
    const sink = perEnvelopeSink<{ id: string }>(() => Promise.resolve());
    expect(await sink.send([envelope("a")])).toEqual({ delivered: new Set(["a"]), error: null });
  });
});
