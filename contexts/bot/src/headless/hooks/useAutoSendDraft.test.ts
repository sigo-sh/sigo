// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useAutoSendDraft } from "./useAutoSendDraft";

type Props = Parameters<typeof useAutoSendDraft>[0];

const base: Props = {
  draft: "  How are my positions doing?  ",
  enabled: true,
  accessKnown: true,
  blocked: false,
  ready: true,
  busy: false,
  post: () => true,
};

describe("useAutoSendDraft（登录后补发草稿）", () => {
  it("连上且可发：发出去掉首尾空白的草稿一次，输入框不预填", () => {
    const post = vi.fn(() => true);
    const { result, rerender } = renderHook((props: Props) => useAutoSendDraft(props), {
      initialProps: { ...base, post },
    });
    rerender({ ...base, post });
    rerender({ ...base, post, busy: true });
    rerender({ ...base, post });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith("How are my positions doing?");
    expect(result.current.composerDraft).toBeUndefined();
  });

  it("没连上 / 在途时等，条件到齐才发", () => {
    const post = vi.fn(() => true);
    const { rerender } = renderHook((props: Props) => useAutoSendDraft(props), {
      initialProps: { ...base, post, ready: false },
    });
    rerender({ ...base, post, busy: true });
    expect(post).not.toHaveBeenCalled();
    rerender({ ...base, post });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("发送被拒（返回 false）不记为已发，下次条件到齐再试", () => {
    const post = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    const { rerender } = renderHook((props: Props) => useAutoSendDraft(props), {
      initialProps: { ...base, post },
    });
    rerender({ ...base, post, busy: true });
    rerender({ ...base, post });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("额度未读到：不发、照常预填，key 为判定中；读到后换 key 重挂", () => {
    const post = vi.fn(() => true);
    const { result, rerender } = renderHook((props: Props) => useAutoSendDraft(props), {
      initialProps: { ...base, post, accessKnown: false },
    });
    expect(post).not.toHaveBeenCalled();
    expect(result.current.composerDraft).toBe(base.draft);
    const deciding = result.current.composerKey;
    rerender({ ...base, post });
    expect(result.current.composerKey).not.toBe(deciding);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("输入框被锁（额度耗尽）：不发，草稿留在输入框", () => {
    const post = vi.fn(() => true);
    const { result } = renderHook((props: Props) => useAutoSendDraft(props), {
      initialProps: { ...base, post, blocked: true },
    });
    expect(post).not.toHaveBeenCalled();
    expect(result.current.composerDraft).toBe(base.draft);
  });

  it("没要求自动发：只预填，不发", () => {
    const post = vi.fn(() => true);
    const { result } = renderHook((props: Props) => useAutoSendDraft(props), {
      initialProps: { ...base, post, enabled: false },
    });
    expect(post).not.toHaveBeenCalled();
    expect(result.current.composerDraft).toBe(base.draft);
  });
});
