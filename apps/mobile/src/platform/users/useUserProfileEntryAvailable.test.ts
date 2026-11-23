import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UserSessionStatus } from "@sigla/users";
import { createTestUserRuntime, TestUserRuntimeProvider } from "@sigla/users/testing";

import { useUserProfileEntryAvailable } from "./useUserProfileEntryAvailable";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  platform: "ios" as "ios" | "android",
  network: "testnet" as "testnet" | "mainnet",
  sessionPresent: false,
  loginAvailable: true,
  status: "signed-out" as UserSessionStatus,
}));

vi.mock("../../boot/platformRuntime", () => ({
  platformRuntime: { network: { getCurrentNetwork: () => mocks.network } },
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.platform;
    },
  },
}));

function Probe() {
  const available = useUserProfileEntryAvailable();
  return createElement("Text", null, available ? "yes" : "no");
}

async function evaluate(): Promise<boolean> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  // 真 `useUserSession` 读假会话快照。
  const runtime = createTestUserRuntime({
    snapshot: {
      sessionPresent: mocks.sessionPresent,
      loginAvailable: mocks.loginAvailable,
      status: mocks.status,
    },
  });
  await act(async () =>
    renderer.render(createElement(TestUserRuntimeProvider, { runtime }, createElement(Probe))),
  );
  const text = renderer.container.queryAll((element) => element.type === "Text")[0];
  return text?.props.children === "yes";
}

beforeEach(() => {
  mocks.platform = "ios";
  mocks.network = "testnet";
  mocks.sessionPresent = false;
  mocks.loginAvailable = true;
  mocks.status = "signed-out";
});

describe("个人资料入口可见性（SIGLA-1631 AC1）", () => {
  it("仅 iOS testnet 且登录能力已接线时出现", async () => {
    await expect(evaluate()).resolves.toBe(true);
  });

  it("Android 不出现", async () => {
    mocks.platform = "android";
    await expect(evaluate()).resolves.toBe(false);
  });

  it("mainnet 不出现", async () => {
    mocks.network = "mainnet";
    await expect(evaluate()).resolves.toBe(false);
  });

  it("受限原生登录未接线且没有会话 ⇒ 不出现（不开放不可用入口）", async () => {
    mocks.loginAvailable = false;
    mocks.status = "signed-out";
    await expect(evaluate()).resolves.toBe(false);
  });

  it("已有可查看会话时入口仍可用（即使登录能力未接线）", async () => {
    mocks.loginAvailable = false;
    mocks.sessionPresent = true;
    await expect(evaluate()).resolves.toBe(true);
  });

  it("API 环境未配置 ⇒ 不出现", async () => {
    mocks.status = "unavailable";
    await expect(evaluate()).resolves.toBe(false);
  });
});
