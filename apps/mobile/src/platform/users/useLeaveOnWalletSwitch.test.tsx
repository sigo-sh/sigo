import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createTestUserRuntime,
  TestUserRuntimeProvider,
  type TestUserRuntime,
} from "@sigla/users/testing";

import {
  releaseAccountScopedLeave,
  suppressAccountScopedLeave,
} from "../navigation/accountSwitchLeave";
import { useLeaveOnWalletSwitch } from "./useLeaveOnWalletSwitch";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  focused: true,
  leave: vi.fn(),
}));

vi.mock("expo-router/react-navigation", () => ({
  useIsFocused: () => mocks.focused,
}));

function Probe() {
  const switched = useLeaveOnWalletSwitch(mocks.leave);
  return createElement("Text", null, switched ? "switched" : "same");
}

// 真 `useUserWalletScope` 读假会话：切钱包 = 推一份新 walletEpoch 的快照。
let users: TestUserRuntime;

async function render(renderer: ReturnType<typeof createRoot>): Promise<TestInstance> {
  await act(async () =>
    renderer.render(
      createElement(TestUserRuntimeProvider, { runtime: users }, createElement(Probe)),
    ),
  );
  return renderer.container;
}

beforeEach(() => {
  users = createTestUserRuntime({ snapshot: { walletEpoch: 1 } });
  mocks.focused = true;
  mocks.leave.mockReset();
  releaseAccountScopedLeave();
});

describe("useLeaveOnWalletSwitch", () => {
  it("A→B→A（epoch 变、地址可能相等）在回到前台时强制离开，且只离开一次", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await render(renderer);
    expect(mocks.leave).not.toHaveBeenCalled();

    // 先失焦再切钱包：快照推送即触发重渲染，失焦须已生效。
    mocks.focused = false;
    act(() => users.session.setSnapshot({ walletEpoch: 3 }));
    const unfocused = await render(renderer);
    expect(unfocused.queryAll((element) => element.type === "Text")[0]?.props.children).toBe(
      "switched",
    );
    expect(mocks.leave).not.toHaveBeenCalled();

    mocks.focused = true;
    await render(renderer);
    expect(mocks.leave).toHaveBeenCalledOnce();

    await render(renderer);
    expect(mocks.leave).toHaveBeenCalledOnce();
  });

  it("账户 sheet 已负责回首页时，不再自己退出", async () => {
    suppressAccountScopedLeave();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await render(renderer);

    act(() => users.session.setSnapshot({ walletEpoch: 2 }));
    await render(renderer);

    expect(mocks.leave).not.toHaveBeenCalled();
  });

  it("没有实际切换时不离开", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await render(renderer);
    mocks.focused = true;
    await render(renderer);
    expect(mocks.leave).not.toHaveBeenCalled();
  });
});
