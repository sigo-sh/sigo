import { afterEach, describe, expect, it, vi } from "vitest";

import {
  isAccountScopedLeaveSuppressed,
  releaseAccountScopedLeave,
  suppressAccountScopedLeave,
} from "../../platform/navigation/accountSwitchLeave";
import { returnToChatsHome } from "./returnToChatsHome";

const mocks = vi.hoisted(() => ({
  dismissTo: vi.fn(),
  closeDrawer: vi.fn(),
}));

vi.mock("expo-router", () => ({
  router: { dismissTo: mocks.dismissTo },
}));
vi.mock("../../platform/navigation/drawer/drawerController", () => ({
  closeDrawer: mocks.closeDrawer,
}));

afterEach(() => {
  vi.useRealTimers();
  releaseAccountScopedLeave();
  vi.clearAllMocks();
});

describe("returnToChatsHome", () => {
  it("关抽屉并回到 Chats，这次提交过完再放开「切账户即离开」", () => {
    vi.useFakeTimers();
    suppressAccountScopedLeave();

    returnToChatsHome();

    expect(mocks.closeDrawer).toHaveBeenCalledTimes(1);
    expect(mocks.dismissTo).toHaveBeenCalledWith("/(tabs)/bot");
    expect(isAccountScopedLeaveSuppressed()).toBe(true);

    vi.runAllTimers();
    expect(isAccountScopedLeaveSuppressed()).toBe(false);
  });
});
