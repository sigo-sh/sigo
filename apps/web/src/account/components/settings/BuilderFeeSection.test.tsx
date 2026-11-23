// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { builderFeeField } from "@sigla/account/shell";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

const platform = createTestPlatformRuntime();
const FEE = builderFeeField(platform.network, { venue: "perp", side: "buy" }).f;
const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const AGENT = asAddress("0x2222222222222222222222222222222222222222");

const { authMock } = vi.hoisted(() => ({
  authMock: {
    state: {} as unknown,
    builderFee: { pending: false, error: null },
    approveBuilderFee: vi.fn(),
    revokeBuilderFee: vi.fn(),
  },
}));

vi.mock("@/platform/auth", () => ({ useHyperliquidAuth: () => authMock }));

const { BuilderFeeSection } = await import("./BuilderFeeSection");

function renderSection() {
  return render(<BuilderFeeSection />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
        <I18nProvider i18n={i18n}>{children}</I18nProvider>
      </RuntimeRegistryProvider>
    ),
  });
}

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});
afterEach(cleanup);

describe("BuilderFeeSection — 授权不足态（SIGLA-1395）", () => {
  it("0 < 授权额 < f：显示当前额度、「不足」提示与 Authorize 按钮", () => {
    authMock.state = {
      kind: "NeedsApproval",
      masterAddress: MASTER,
      missing: ["builderFee"],
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: 10,
    };
    renderSection();

    expect(screen.getByTestId("settings-builder-fee-current").textContent).toBe("1 bps");
    expect(screen.getByTestId("settings-builder-fee-insufficient")).toBeTruthy();
    expect(screen.getByTestId("settings-builder-fee-approve")).toBeTruthy();
  });

  it("授权额 = 0（未授权 / 已撤销）：只给 Authorize，不报「不足」", () => {
    authMock.state = {
      kind: "NeedsApproval",
      masterAddress: MASTER,
      missing: ["builderFee"],
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: 0,
    };
    renderSection();

    expect(screen.queryByTestId("settings-builder-fee-insufficient")).toBeNull();
    expect(screen.getByTestId("settings-builder-fee-approve")).toBeTruthy();
  });

  it("Ready（授权额 ≥ f）：无不足提示，给 Revoke", () => {
    authMock.state = {
      kind: "Ready",
      masterAddress: MASTER,
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: FEE,
    };
    renderSection();

    expect(screen.queryByTestId("settings-builder-fee-insufficient")).toBeNull();
    expect(screen.getByTestId("settings-builder-fee-revoke")).toBeTruthy();
  });
});
