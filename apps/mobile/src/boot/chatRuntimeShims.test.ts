import { describe, expect, it, vi } from "vitest";

import { installMessageEvent, installRandomUUID } from "./chatRuntimeShims";

vi.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000000" }));

describe("installMessageEvent", () => {
  it("缺 MessageEvent 时补一个带 data 的 Event 子类", () => {
    const target = { Event } as unknown as typeof globalThis;
    installMessageEvent(target);
    const event = new target.MessageEvent("message", { data: "frame" });
    expect(event).toBeInstanceOf(Event);
    expect(event.type).toBe("message");
    expect(event.data).toBe("frame");
  });

  it("运行时自带的不覆盖", () => {
    class Native {}
    const target = { Event, MessageEvent: Native } as unknown as typeof globalThis;
    installMessageEvent(target);
    expect(target.MessageEvent).toBe(Native);
  });
});

describe("installRandomUUID", () => {
  it("只有 getRandomValues 时补 randomUUID", () => {
    const crypto = { getRandomValues: () => null };
    const target = { crypto } as unknown as typeof globalThis;
    installRandomUUID(target);
    expect(target.crypto.randomUUID()).toBe("00000000-0000-4000-8000-000000000000");
  });

  it("已有实现不覆盖；没有 crypto 不动", () => {
    const own = () => "own";
    const target = { crypto: { randomUUID: own } } as unknown as typeof globalThis;
    installRandomUUID(target);
    expect(target.crypto.randomUUID).toBe(own);
    expect(() => installRandomUUID({} as typeof globalThis)).not.toThrow();
  });
});
