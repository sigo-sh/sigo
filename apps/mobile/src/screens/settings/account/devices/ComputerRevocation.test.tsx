// 设备页的撤销区（SIGLA-1710，ADR-0207 §6）：待撤销事项可手动发起撤销；签完后等链上确认期间说「正在撤销」、
// 不再给同一批重复撤销的按钮；链上确认后才说已撤销；中继失败如实报错并重新给撤销入口。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { ComputerDevice, DeviceSession, RevocationView } from "@sigla/users";

import { ComputerRevocation } from "./ComputerRevocation";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ View: "View" }));
// Lingui 宏在测试里由 babel 编成 `@lingui/react` 的运行时调用（描述符带 message / values）。
vi.mock("@lingui/react", () => {
  const translate = (
    descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
  ) =>
    typeof descriptor === "string"
      ? descriptor
      : (descriptor.message ?? descriptor.id).replace(/\{(\w+)\}/g, (_, key: string) =>
          String(descriptor.values?.[key]),
        );
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../../ui", () => ({
  Button: (props: Record<string, unknown>) => createElement("Button", props),
  Callout: (props: Record<string, unknown>) => createElement("Callout", props),
}));

function computer(sessionId: string, label: string): ComputerDevice {
  return {
    session: {
      sessionId,
      deviceLabel: label,
      endedAt: "2026-11-04T00:00:00.000Z",
    } as DeviceSession,
    state: "revokePending",
    agentOnChain: true,
    agentExpiresAt: null,
    activeNow: false,
  };
}

const mac = computer("mac", "Chrome on macOS");

async function render(view: Partial<RevocationView>, onRevoke = vi.fn()) {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <ComputerRevocation
        view={{ toRevoke: [], revoking: [], failed: false, removed: null, ...view }}
        busy={false}
        onRevoke={onRevoke}
      />,
    ),
  );
  return renderer.container;
}

const byId = (container: TestInstance, testID: string) =>
  container.queryAll((element) => element.props.testID === testID)[0];

describe("ComputerRevocation", () => {
  it("待撤销：说明它还能交易，按钮手动发起撤销（不自动签）", async () => {
    const onRevoke = vi.fn();
    const view = await render({ toRevoke: [mac] }, onRevoke);
    expect(onRevoke).not.toHaveBeenCalled();
    await act(async () => (byId(view, "devices-revoke-pending")?.props.onPress as () => void)());
    expect(onRevoke).toHaveBeenCalledWith([mac]);
  });

  it("正在撤销（中继排队 / 提交中 / 等链上确认）：只说正在撤销，不给入口、不说已撤销", async () => {
    const view = await render({ revoking: [mac] });
    expect(byId(view, "devices-revoking")).toBeDefined();
    expect(byId(view, "devices-revoke-pending")).toBeUndefined();
    expect(byId(view, "devices-revoked")).toBeUndefined();
  });

  it("链上确认：才说已撤销、不能再交易", async () => {
    const view = await render({ removed: [mac] });
    expect(String(byId(view, "devices-revoked")?.props.children)).toContain(
      "Chrome on macOS is logged out and can no longer trade.",
    );
    expect(byId(view, "devices-revoking")).toBeUndefined();
  });

  it("中继失败：如实报错，重新给撤销入口", async () => {
    const view = await render({ toRevoke: [mac], failed: true });
    expect(byId(view, "devices-revoke-failed")).toBeDefined();
    expect(byId(view, "devices-revoke-pending")).toBeDefined();
    expect(byId(view, "devices-revoked")).toBeUndefined();
  });
});
