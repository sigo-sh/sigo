// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ComputerPairing, ComputerPairingSnapshot } from "@sigla/users";

import { usePairingLogin } from "./usePairingLogin";

const fake = vi.hoisted(() => {
  let snapshot: { status: string } = { status: "idle" };
  const listeners = new Set<() => void>();
  return {
    set(next: { status: string }) {
      snapshot = next;
      for (const listener of listeners) listener();
    },
    pairing: {
      getSnapshot: () => snapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      start: vi.fn(),
      cancel: vi.fn(),
      dispose: vi.fn(),
    },
  };
});

vi.mock("./pairedPhoneRuntime", () => ({
  createLoginPairing: () => fake.pairing as unknown as ComputerPairing,
}));

describe("usePairingLogin", () => {
  it("挂载即发码；状态机进 done 时回调一次 onDone（带是否入金），卸载作废", () => {
    const onDone = vi.fn();
    const { result, unmount } = renderHook(() => usePairingLogin({ onDone }));
    expect(fake.pairing.start).toHaveBeenCalledTimes(1);

    act(() => fake.set({ status: "scanned" }));
    expect(result.current.snapshot.status).toBe("scanned");
    expect(onDone).not.toHaveBeenCalled();

    const done: ComputerPairingSnapshot = { status: "done", funded: false, sessionExpiresAt: 0 };
    act(() => fake.set(done));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith({ funded: false });
    // done 之后状态机再通知（同一态）不重复回调。
    act(() => fake.set({ ...done }));
    expect(onDone).toHaveBeenCalledTimes(1);

    unmount();
    expect(fake.pairing.dispose).toHaveBeenCalled();
  });
});
