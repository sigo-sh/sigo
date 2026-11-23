// SIGLA-1494：Security & privacy 的 App lock 开关——置灰判据与开 / 关接线。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppLockPreferenceRow } from "./AppLockPreferenceRow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  enabled: false,
  availability: undefined as "available" | "notEnrolled" | "unsupported" | undefined,
  enableAppLock: vi.fn(),
  disableAppLock: vi.fn(),
}));

vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id?: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? ""),
  }),
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: mocks.availability }) }));
vi.mock("../../platform/app-lock/appLockRuntime", () => ({
  appLockAvailabilityQuery: {},
  useAppLockEnabled: () => mocks.enabled,
  enableAppLock: mocks.enableAppLock,
  disableAppLock: mocks.disableAppLock,
}));
vi.mock("../../ui", () => ({
  SettingsRow: (props: { control: ReactNode }) =>
    createElement("SettingsRow", props, props.control),
  Toggle: (props: { testID: string }) => createElement("Toggle", props),
}));

function render(): { row: TestInstance; toggle: TestInstance } {
  const renderer = createRoot();
  act(() => renderer.render(<AppLockPreferenceRow />));
  const container = renderer.container as TestInstance;
  const row = container.queryAll((e) => e.type === "SettingsRow")[0];
  const toggle = container.queryAll((e) => e.type === "Toggle")[0];
  if (row === undefined || toggle === undefined) throw new Error("row not rendered");
  return { row, toggle };
}

describe("AppLockPreferenceRow", () => {
  beforeEach(() => {
    mocks.enabled = false;
    mocks.availability = "available";
    mocks.enableAppLock.mockReset();
    mocks.disableAppLock.mockReset();
  });

  it("默认关；打开走认证（enableAppLock），不直接写偏好", () => {
    const { toggle } = render();
    expect(toggle.props.on).toBe(false);
    expect(toggle.props.disabled).toBe(false);
    act(() => (toggle.props.onChange as (next: boolean) => void)(true));
    expect(mocks.enableAppLock).toHaveBeenCalledTimes(1);
    expect(mocks.disableAppLock).not.toHaveBeenCalled();
  });

  it("关闭不要求认证", () => {
    mocks.enabled = true;
    const { toggle } = render();
    act(() => (toggle.props.onChange as (next: boolean) => void)(false));
    expect(mocks.disableAppLock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["notEnrolled", "Set a device passcode to use App lock"],
    ["unsupported", "Not available on this device"],
  ] as const)("设备认证 %s：置灰并说明原因", (availability, reason) => {
    mocks.availability = availability;
    const { row, toggle } = render();
    expect(toggle.props.disabled).toBe(true);
    expect(row.props.sub).toBe(reason);
  });

  it("可用性未读回：先置灰，不让用户在未知态下打开", () => {
    mocks.availability = undefined;
    expect(render().toggle.props.disabled).toBe(true);
  });

  it("已开着的锁即便设备认证后来不可用也能关", () => {
    mocks.enabled = true;
    mocks.availability = "notEnrolled";
    expect(render().toggle.props.disabled).toBe(false);
  });
});
