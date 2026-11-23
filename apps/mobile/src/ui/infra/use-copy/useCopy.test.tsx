import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCopy } from "./useCopy";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  setStringAsync: vi.fn<(value: string) => Promise<boolean>>(),
  notify: vi.fn(),
}));

vi.mock("expo-clipboard", () => ({ setStringAsync: mocks.setStringAsync }));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("@lingui/react", () => {
  const translate = (d: string | { id: string; message?: string }) =>
    typeof d === "string" ? d : (d.message ?? d.id);
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});

function Probe() {
  return createElement("CopyProbe", useCopy());
}

let renderer: ReturnType<typeof createRoot>;

async function mount() {
  renderer = createRoot();
  await act(async () => renderer.render(<Probe />));
  return renderer;
}

/** 每次取最新一帧的 hook 返回值（props 随渲染刷新）。 */
function api(): ReturnType<typeof useCopy> {
  return renderer.container.queryAll((n) => n.type === "CopyProbe")[0]!.props as ReturnType<
    typeof useCopy
  >;
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.setStringAsync.mockReset().mockResolvedValue(true);
  mocks.notify.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useCopy", () => {
  it("写入完整值，已复制态 1.4s 后复原", async () => {
    const renderer = await mount();

    await act(async () => api().copy("0xabc"));
    expect(mocks.setStringAsync).toHaveBeenCalledWith("0xabc");
    expect(api().isCopied("0xabc")).toBe(true);

    await act(async () => vi.advanceTimersByTime(1399));
    expect(api().isCopied("0xabc")).toBe(true);
    await act(async () => vi.advanceTimersByTime(1));
    expect(api().isCopied("0xabc")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("按值记：复制 B 后 A 不再算已复制（多地址同屏不串）", async () => {
    const renderer = await mount();

    await act(async () => api().copy("A"));
    await act(async () => api().copy("B"));
    expect(api().isCopied("A")).toBe(false);
    expect(api().isCopied("B")).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("同值再点重新计时", async () => {
    const renderer = await mount();

    await act(async () => api().copy("A"));
    await act(async () => vi.advanceTimersByTime(1000));
    await act(async () => api().copy("A"));
    await act(async () => vi.advanceTimersByTime(1000));
    expect(api().isCopied("A")).toBe(true);
    await act(async () => vi.advanceTimersByTime(400));
    expect(api().isCopied("A")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it.each([
    ["返回 false", () => mocks.setStringAsync.mockResolvedValue(false)],
    ["reject", () => mocks.setStringAsync.mockRejectedValue(new Error("denied"))],
  ])("写入失败（%s）⇒ 撤回已复制态并报错", async (_label, arrange) => {
    arrange();
    const renderer = await mount();

    await act(async () => api().copy("A"));
    expect(api().isCopied("A")).toBe(false);
    expect(mocks.notify).toHaveBeenCalledWith("Couldn't copy", "error", {
      whileSheetOpen: "show",
    });
    await act(async () => renderer.unmount());
  });
});
