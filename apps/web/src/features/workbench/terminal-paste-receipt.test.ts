import { types } from "node:util";
import { MessageChannel } from "node:worker_threads";

import { subscribeTerminal } from "@sigo/terminal-host/client";
import { terminalHostRequestSchema } from "@sigo/terminal-host/contract";
import { expect, test } from "vitest";

import { createLatencyTracer } from "../dev-hud/latency-trace.ts";
import { HostInput } from "./host-control.ts";

test("粘贴明确未发送与失去回执分别反馈，超时或迟到的回执都不会重发", async () => {
  const { port1, port2 } = new MessageChannel();
  const results: string[] = [];
  const received: string[] = [];
  let respondLate: (() => void) | undefined;
  port2.on("message", (raw: unknown) => {
    // Node 端口反序列化得到 Node 的 ArrayBuffer，搬回此测试的 jsdom realm 再走线上校验。
    const candidate =
      raw && typeof raw === "object" && "data" in raw && types.isArrayBuffer(raw.data)
        ? { ...raw, data: Uint8Array.from(Buffer.from(raw.data)).buffer }
        : raw;
    const message = terminalHostRequestSchema.parse(candidate);
    if (message.kind === "subscribe") {
      port2.postMessage({ kind: "guarded-paste-ready", id: message.id });
      return;
    }
    if (message.kind !== "guarded-paste") return;
    received.push(new TextDecoder().decode(message.data));
    const { id, seq } = message;
    if (seq === 0) port2.postMessage({ kind: "unsent", id, seq });
    else respondLate = () => port2.postMessage({ kind: "written", id, seq, at: Date.now() });
  });
  const subscription = subscribeTerminal(
    port1,
    { coreId: "00000000-0000-4000-8000-000000000001", address: "t1" },
    {
      frame() {},
      end() {},
      written: (seq, at) => input.onWritten(seq, at),
      unsent: (seq) => input.onUnsent(seq),
    },
  );
  const input = new HostInput(subscription, createLatencyTracer({ enabled: false }), {
    accepted: () => results.push("accepted"),
    unsent: () => results.push("input-unsent"),
    pasteFailed: (result) => results.push(result),
    controlLost() {},
  });
  try {
    input.take({ cols: 80, rows: 24 }, "test");
    expect(input.send("旧 Host 不发送", undefined, "plain")).toBe(0);
    expect(results.splice(0)).toEqual(["unsupported"]);
    await new Promise<void>((resolve) => port1.once("message", () => resolve()));
    input.send("第一次", undefined, "plain");
    input.send("第二次", undefined, "plain");
    await expect.poll(() => received).toEqual(["第一次", "第二次"]);
    await expect.poll(() => results).toEqual(["unsent"]);
    input.settleUnconfirmedPastes();
    respondLate?.();
    await new Promise<void>((resolve) => port1.once("message", () => resolve()));
    expect(results).toEqual(["unsent", "unknown"]);
    expect(received).toEqual(["第一次", "第二次"]);
  } finally {
    input.settleUnconfirmedPastes();
    subscription();
    port1.close();
    port2.close();
  }
});
