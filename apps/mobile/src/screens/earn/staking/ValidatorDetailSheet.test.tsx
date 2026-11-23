import { act, createElement, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { Validator } from "@sigla/staking";
import { toValidatorDisplayRow } from "@sigla/staking/testing";
import { setHideBalances } from "@sigla/trade-settings";

import { disabled, get, press, textContent } from "../../../testing/sheetTestQueries";
import { ValidatorDetailSheet } from "./ValidatorDetailSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  branch: { kind: "authed", address: "0x00000000000000000000000000000000000000aa" } as {
    kind: string;
    address?: string;
  },
  onWrite: vi.fn(),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) => {
    if (typeof message === "string") return message;
    const template = message.message ?? message.id ?? "";
    return template.replace(/\{(\w+)\}/g, (_, key: string) => String(message.values?.[key] ?? ""));
  };
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
// 置灰判据走真身 `useStakingWriteGate`，只替换身份分支；写请求交给持有者（`onWrite`），路由归 StakingTab 的用例。
vi.mock("../../../platform/auth/AuthGate", () => ({ useAuthGateBranch: () => mocks.branch }));
// 同模块的 `useStakingWriteEntry` 拉进账户门与写 sheet 本体；本文件不用它们，替成轻量件免拉整条模块图。
vi.mock("../../../platform/trading-write-intent/accountGate", () => ({ useAccountGate: vi.fn() }));
vi.mock("./StakingTransferSheet", () => ({ StakingTransferSheet: "StakingTransferSheet" }));
vi.mock("./StakingDelegateSheet", () => ({ StakingDelegateSheet: "StakingDelegateSheet" }));
vi.mock("../../../ui", () => ({
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  Row: ({ label, value, ...rest }: { label: ReactNode; value: ReactNode; testID?: string }) =>
    createElement("Row", rest, label, ":", value),
  SheetHeader: ({ title }: { title: ReactNode }) => createElement("SheetHeader", null, title),
}));

const VALIDATOR: Validator = {
  address: "0x0000000000000000000000000000000000000002",
  signer: "0x0000000000000000000000000000000000000002",
  name: "Bravo",
  description: "",
  commissionPct: "1",
  stakeHype: "300",
  isActive: false,
  isJailed: false,
  unjailableAfterMs: null,
  nRecentBlocks: 0,
  stats: {},
};

describe("ValidatorDetailSheet", () => {
  it("无委托 Your Stake 为 `-`；样本不齐位 Uptime / APR 为 N/A；Inactive 状态", async () => {
    const detail = createRoot({ textComponentTypes: ["Text", "Row", "SheetHeader", "Button"] });
    await act(async () =>
      detail.render(
        <ValidatorDetailSheet
          row={toValidatorDisplayRow({
            validator: VALIDATOR,
            yourStakeHype: null,
            uptimePct: null,
            aprPct: null,
          })}
          onWrite={mocks.onWrite}
          bucketLabel="7D"
          showYourStake
        />,
      ),
    );
    expect(textContent(get(detail, "staking-validator-sheet-your-stake"))).toContain(":-");
    expect(textContent(get(detail, "staking-validator-sheet-uptime"))).toContain("N/A");
    expect(textContent(get(detail, "staking-validator-sheet-apr"))).toContain("Est. APR (7D):N/A");
    expect(textContent(get(detail, "staking-validator-sheet-status"))).toContain("Inactive");
    await act(async () => detail.unmount());
  });

  it("Hide balances 开时 Your Stake（我的委托）打码；无委托的 `-` 占位不遮（SIGLA-1281）", async () => {
    setHideBalances(true);
    const detail = createRoot({ textComponentTypes: ["Text", "Row", "SheetHeader", "Button"] });
    const render = (yourStakeHype: string | null) =>
      act(async () =>
        detail.render(
          <ValidatorDetailSheet
            row={toValidatorDisplayRow({
              validator: VALIDATOR,
              yourStakeHype,
              uptimePct: null,
              aprPct: null,
            })}
            onWrite={mocks.onWrite}
            bucketLabel="7D"
            showYourStake
          />,
        ),
      );

    await render("2");
    expect(textContent(get(detail, "staking-validator-sheet-your-stake"))).toContain("••••••");

    await render(null);
    expect(textContent(get(detail, "staking-validator-sheet-your-stake"))).toContain(":-");

    await act(async () => detail.unmount());
    setHideBalances(false);
  });

  it("访客不出 Your Stake 行", async () => {
    const detail = createRoot({ textComponentTypes: ["Text", "Row", "SheetHeader", "Button"] });
    await act(async () =>
      detail.render(
        <ValidatorDetailSheet
          row={toValidatorDisplayRow({
            validator: VALIDATOR,
            yourStakeHype: null,
            uptimePct: "100",
            aprPct: "3",
          })}
          onWrite={mocks.onWrite}
          bucketLabel="7D"
          showYourStake={false}
        />,
      ),
    );
    expect(
      detail.container.queryAll(
        (element) => element.props.testID === "staking-validator-sheet-your-stake",
      ),
    ).toHaveLength(0);
    await act(async () => detail.unmount());
  });

  it("底部 Unstake / Stake（SIGLA-1054）：交出预选该验证人的写请求；无委托 Unstake 置灰；身份未定两键置灰；访客可点", async () => {
    const detail = createRoot({ textComponentTypes: ["Text", "Row", "SheetHeader", "Button"] });
    const render = (yourStakeHype: string | null) =>
      act(async () =>
        detail.render(
          <ValidatorDetailSheet
            row={toValidatorDisplayRow({
              validator: VALIDATOR,
              yourStakeHype,
              uptimePct: null,
              aprPct: null,
            })}
            bucketLabel="7D"
            showYourStake
            onWrite={mocks.onWrite}
          />,
        ),
      );

    await render(null);
    expect(disabled(detail, "staking-validator-sheet-unstake-action")).toBe(true);
    await press(detail, "staking-validator-sheet-stake-action");
    expect(mocks.onWrite).toHaveBeenLastCalledWith({ kind: "stake", validator: VALIDATOR.address });

    await render("2");
    expect(disabled(detail, "staking-validator-sheet-unstake-action")).toBe(false);
    await press(detail, "staking-validator-sheet-unstake-action");
    expect(mocks.onWrite).toHaveBeenLastCalledWith({
      kind: "unstake",
      validator: VALIDATOR.address,
    });

    mocks.branch = { kind: "pending" };
    await render("2");
    expect(disabled(detail, "staking-validator-sheet-unstake-action")).toBe(true);
    expect(disabled(detail, "staking-validator-sheet-stake-action")).toBe(true);

    // 访客：两键可点（持有者收起详情后拉登录，见 StakingTab 用例）。
    mocks.branch = { kind: "guest" };
    await render(null);
    expect(disabled(detail, "staking-validator-sheet-unstake-action")).toBe(false);
    expect(disabled(detail, "staking-validator-sheet-stake-action")).toBe(false);
    await act(async () => detail.unmount());
  });
});
