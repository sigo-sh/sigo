// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  clearPendingBotIntent,
  PENDING_BOT_INTENT_TTL_MS,
  setGuestDraft,
  setPendingBotIntent,
  takePendingBotIntent,
  useGuestDraft,
  usePendingBotIntent,
} from "./pendingBotIntent";

describe("登录门拦下的 Bot 意图", () => {
  it("取走即清：同一意图只补执行一次", () => {
    setPendingBotIntent({ kind: "send", text: "hi" });
    expect(takePendingBotIntent()).toEqual({ kind: "send", text: "hi" });
    expect(takePendingBotIntent()).toBeNull();
  });

  it("过期作废：取走即丢、不返回", () => {
    setPendingBotIntent({ kind: "template", templateKey: "risk_watch" });
    expect(takePendingBotIntent({ now: Date.now() + PENDING_BOT_INTENT_TTL_MS + 1 })).toBeNull();
    expect(takePendingBotIntent()).toBeNull();
  });

  it("时效可由壳放宽：放宽内仍可补执行", () => {
    setPendingBotIntent({ kind: "send", text: "hi" });
    expect(
      takePendingBotIntent({
        now: Date.now() + PENDING_BOT_INTENT_TTL_MS + 1,
        ttlMs: PENDING_BOT_INTENT_TTL_MS * 5,
      }),
    ).toEqual({ kind: "send", text: "hi" });
  });

  it("取消登录：意图作废，访客草稿留着", () => {
    const { result } = renderHook(() => useGuestDraft());
    act(() => {
      setGuestDraft("draft");
      setPendingBotIntent({ kind: "send", text: "draft" });
      clearPendingBotIntent();
    });
    expect(takePendingBotIntent()).toBeNull();
    expect(result.current).toBe("draft");
  });

  it("访客草稿：启用模板不动它，发消息意图被取走才清空", () => {
    const { result } = renderHook(() => useGuestDraft());
    act(() => setGuestDraft("What moved overnight?"));
    act(() => {
      setPendingBotIntent({ kind: "template", templateKey: "risk_watch" });
      takePendingBotIntent();
    });
    expect(result.current).toBe("What moved overnight?");
    act(() => {
      setPendingBotIntent({ kind: "send", text: "What moved overnight?" });
      takePendingBotIntent();
    });
    expect(result.current).toBe("");
  });

  it("入口不能处理（accepts false）⇒ 不取：返回 null，意图与访客草稿原样留着", () => {
    const intent = renderHook(() => usePendingBotIntent());
    const draft = renderHook(() => useGuestDraft());
    act(() => {
      setGuestDraft("long btc 10x");
      setPendingBotIntent({ kind: "send", text: "long btc 10x" });
    });
    let taken: unknown;
    act(() => {
      taken = takePendingBotIntent({ accepts: () => false });
    });
    expect(taken).toBeNull();
    expect(intent.result.current).toEqual({ kind: "send", text: "long btc 10x" });
    expect(draft.result.current).toBe("long btc 10x");
    // 换一个能处理的入口仍取得到
    expect(takePendingBotIntent({ accepts: (i) => i.kind === "send" })).toEqual({
      kind: "send",
      text: "long btc 10x",
    });
  });

  it("过期的意图即使入口不能处理也清掉", () => {
    setPendingBotIntent({ kind: "ask", text: "eth" });
    expect(
      takePendingBotIntent({
        now: Date.now() + PENDING_BOT_INTENT_TTL_MS + 1,
        accepts: () => false,
      }),
    ).toBeNull();
    expect(takePendingBotIntent()).toBeNull();
  });

  it("accepts true 同不传：取走即清", () => {
    setPendingBotIntent({ kind: "template", templateKey: "risk_watch" });
    const accepts = vi.fn(() => true);
    expect(takePendingBotIntent({ accepts })).toEqual({
      kind: "template",
      templateKey: "risk_watch",
    });
    expect(accepts).toHaveBeenCalledWith({ kind: "template", templateKey: "risk_watch" });
    expect(takePendingBotIntent()).toBeNull();
  });
});
