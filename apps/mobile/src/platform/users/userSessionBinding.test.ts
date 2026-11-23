import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindActiveUserSession } from "./userSessionBinding";

const mocks = vi.hoisted(() => ({
  current: "0x1111111111111111111111111111111111111111" as string | undefined,
  listeners: new Set<() => void>(),
  bindWallet: vi.fn(),
}));

vi.mock("./mobileUserSession", () => ({
  mobileUserSession: { bindWallet: mocks.bindWallet },
}));
vi.mock("../auth/activeAccountStore", () => ({
  activeAccountStore: {
    read: () => (mocks.current === undefined ? undefined : { address: mocks.current }),
    subscribe: (listener: () => void) => {
      mocks.listeners.add(listener);
      return () => mocks.listeners.delete(listener);
    },
  },
}));

describe("bindActiveUserSession", () => {
  beforeEach(() => {
    mocks.current = "0x1111111111111111111111111111111111111111";
    mocks.listeners.clear();
    mocks.bindWallet.mockReset();
  });

  it("挂载即绑定当前账户，并在切换 / 隐藏触发的活跃指变化时同步重新绑定", () => {
    const unbind = bindActiveUserSession();
    expect(mocks.bindWallet).toHaveBeenLastCalledWith("0x1111111111111111111111111111111111111111");

    mocks.current = "0x2222222222222222222222222222222222222222";
    for (const listener of mocks.listeners) listener();
    expect(mocks.bindWallet).toHaveBeenLastCalledWith("0x2222222222222222222222222222222222222222");

    mocks.current = undefined;
    for (const listener of mocks.listeners) listener();
    expect(mocks.bindWallet).toHaveBeenLastCalledWith(null);

    unbind();
    expect(mocks.listeners.size).toBe(0);
  });
});
