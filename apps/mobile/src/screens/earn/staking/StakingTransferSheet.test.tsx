// Spot ⇄ Staking 划转 sheet（SIGLA-1054）：以 sheet 宿主视角断言方向 / 可用额 / 校验、反馈三态与会话失效。
//
// staking / spot / account 全走真 hook + fake runtime（ADR-0323 §5）：上限量化 / 校验 / Staking Balance 行 /
// 写 mutation / 写后回读都是真身，只有 HL 读写口与 spot 回读是替身（实签归 SIGLA-1058）。反馈走真身 `useSubmitFeedback` + `SubmitFeedbackNotice`，
// toast 通道（notify）与 持有者的收起回调（onClose）是替身。
import { act, createElement, type ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type Root } from "test-renderer";
import { UserRejectedRequestError } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { UserSignedWriteError } from "@sigla/shared-kernel";
import type { TestStakingOverview } from "@sigla/staking/testing";

import { TransDefaultComponent } from "../../../platform/i18n/transDefaultComponent";
import {
  amount,
  deferred,
  disabled,
  find,
  press,
  text,
  textContent,
  type,
} from "../../../testing/sheetTestQueries";
import { settleSpotReads, withStakingSpotRuntime } from "./stakingSpotRuntime.fixture";
import { StakingTransferSheet } from "./StakingTransferSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** HL 业务拒绝（SDK 的 API 错误带 `{ status: "err" }` 响应体）：写口确定未落地。 */
function hlRejected(reason: string): Error {
  return Object.assign(new Error(reason), { response: { status: "err", response: reason } });
}

const ADDRESS = "0x00000000000000000000000000000000000000aa";

const mocks = vi.hoisted(() => ({
  address: undefined as string | undefined,
  /** master 钱包句柄就绪。 */
  walletReady: true,
  overview: undefined as unknown,
  overviewError: false,
  /** 用户概览读口（每次取数调用一次）：首读 + 写后回读 / Retry 都落在这里。 */
  readOverview: vi.fn(),
  /** spot HYPE 可动用额（喂 fake spot runtime 的 HYPE 余额）；null = 未到。 */
  spotHype: null as string | null,
  /** HL 写口替身：spot → staking / staking → spot。 */
  cDeposit: vi.fn(),
  cWithdraw: vi.fn(),
  refreshSpot: vi.fn(),
  notify: vi.fn(),
  onClose: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", mutedForeground: "#888" }),
}));
// 地址走可订阅的外部 store：React Compiler 会把 props 不变的子树记忆住，裸读 mutable 变量的替身换号后不重渲。
const addressListeners = new Set<() => void>();
function switchAddress(next: string | undefined) {
  mocks.address = next;
  for (const listener of addressListeners) listener();
}
vi.mock("../../../platform/auth/AuthGate", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useAuthedAddress: () =>
      useSyncExternalStore(
        (listener) => {
          addressListeners.add(listener);
          return () => addressListeners.delete(listener);
        },
        () => mocks.address,
      ),
  };
});
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  Spinner: "Spinner",
  ...(await vi.importActual("../../../ui/foundation/radius")),
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  Row: ({ label, value, ...rest }: { label: ReactNode; value: ReactNode; testID?: string }) =>
    createElement("Row", rest, label, ":", value),
  // 右附件（单位 + MAX）照真身渲染成子节点，MAX 才点得到。
  Field: ({ right, ...rest }: { right?: ReactNode }) => createElement("Field", rest, right),
  SheetHeader: ({ title, titleTestID }: { title: ReactNode; titleTestID?: string }) =>
    createElement("Text", { testID: titleTestID }, title),
}));
function overview(): TestStakingOverview {
  return {
    summary: {
      delegatedHype: "5",
      undelegatedHype: "3.123456789",
      pendingWithdrawalHype: "1.25",
      nPendingWithdrawals: 2,
    },
    delegations: [],
    rewards: [],
    actions: [],
  };
}

async function render(): Promise<Root> {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button", "Row"] });
  await act(async () =>
    renderer.render(
      withStakingSpotRuntime(
        <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
          <StakingTransferSheet address={ADDRESS} onClose={mocks.onClose} />
        </I18nProvider>,
        {
          hype: mocks.spotHype,
          refresh: mocks.refreshSpot,
          account: ADDRESS,
          custody: mocks.walletReady ? "local" : null,
          staking: {
            overview: () => mocks.readOverview(),
            exchange: { cDeposit: mocks.cDeposit, cWithdraw: mocks.cWithdraw },
          },
        },
      ),
    ),
  );
  // spot / staking 首拉在冷启动的首个用例里可能慢一拍：多落定一轮。
  await act(settleSpotReads);
  await act(settleSpotReads);
  return renderer;
}

describe("Spot ⇄ Staking 划转 sheet（SIGLA-1054）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    i18n.load("en-US", {});
    i18n.activate("en-US");
    mocks.address = ADDRESS;
    mocks.walletReady = true;
    mocks.overview = overview();
    mocks.overviewError = false;
    mocks.readOverview.mockImplementation(() =>
      mocks.overviewError ? Promise.reject(new Error("offline")) : mocks.overview,
    );
    mocks.spotHype = "10.987654321";
    mocks.cDeposit.mockResolvedValue({ status: "ok" });
    mocks.cWithdraw.mockResolvedValue({ status: "ok" });
    mocks.refreshSpot.mockResolvedValue(undefined);
  });

  it("默认 Spot → Staking：可用额取 spot HYPE 向下量化到 8 位；三行余额（无 Total Staked），Pending 带笔数", async () => {
    const renderer = await render();

    expect(text(renderer, "staking-transfer-title")).toBe("Transfer HYPE");
    expect(text(renderer, "staking-transfer-from")).toBe("Spot Balance");
    expect(text(renderer, "staking-transfer-to")).toBe("Staking Balance");
    expect(text(renderer, "staking-transfer-available")).toBe("10.98765432 HYPE");
    expect(text(renderer, "staking-transfer-availableToTransfer")).toContain("10.98765432 HYPE");
    // 行展示走包根 8 位四舍五入（同 web 余额行），MAX 上限是向下量化——两者刻意不同。
    expect(text(renderer, "staking-transfer-availableToStake")).toContain("3.12345679 HYPE");
    expect(text(renderer, "staking-transfer-pendingWithdrawals")).toContain("1.25000000 HYPE (2)");
    expect(find(renderer, "staking-transfer-totalStaked")).toHaveLength(0);
    expect(textContent(renderer.container)).toContain("locked for 7 days");
    expect(disabled(renderer, "staking-transfer-submit")).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("翻方向：可用额换成 undelegated，金额清空；MAX 填回量化上限", async () => {
    const renderer = await render();
    await type(renderer, "staking-transfer-amount", "1");
    await press(renderer, "staking-transfer-direction");

    expect(text(renderer, "staking-transfer-from")).toBe("Staking Balance");
    expect(amount(renderer, "staking-transfer-amount")).toBe("");
    expect(text(renderer, "staking-transfer-available")).toBe("3.12345678 HYPE");
    await press(renderer, "staking-transfer-max");
    expect(amount(renderer, "staking-transfer-amount")).toBe("3.12345678");
    expect(disabled(renderer, "staking-transfer-submit")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("校验原因同 web：超额 / 非正数 / 低于 1e-8；超 8 位小数的键入整次否决", async () => {
    const renderer = await render();

    await type(renderer, "staking-transfer-amount", "11");
    expect(text(renderer, "staking-transfer-issue")).toBe(
      "Amount cannot exceed the available balance",
    );
    expect(disabled(renderer, "staking-transfer-submit")).toBe(true);

    await type(renderer, "staking-transfer-amount", "0");
    expect(text(renderer, "staking-transfer-issue")).toBe("Amount must be greater than zero");

    await type(renderer, "staking-transfer-amount", "0.00000001");
    expect(text(renderer, "staking-transfer-issue")).toBe("Available");
    await type(renderer, "staking-transfer-amount", "0.000000001");
    expect(amount(renderer, "staking-transfer-amount")).toBe("0.00000001");
    await act(async () => renderer.unmount());
  });

  it("spot HYPE 未到：Spot → Staking 可用额显 `--` 且不可提交", async () => {
    mocks.spotHype = null;
    const renderer = await render();

    expect(text(renderer, "staking-transfer-available")).toBe("--");
    expect(text(renderer, "staking-transfer-availableToTransfer")).toContain("--");
    await type(renderer, "staking-transfer-amount", "1");
    expect(disabled(renderer, "staking-transfer-submit")).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("提交成功：master 签 cDeposit，刷新 staking 概览与 spot 账户后关 sheet", async () => {
    const renderer = await render();
    await type(renderer, "staking-transfer-amount", "2.5");
    await press(renderer, "staking-transfer-submit");

    expect(mocks.cDeposit).toHaveBeenCalledWith({ wei: 250_000_000 });
    // 写后回读：首读 + 失效后重取一次。
    expect(mocks.readOverview).toHaveBeenCalledTimes(2);
    expect(mocks.refreshSpot).toHaveBeenCalledTimes(1);
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Transferred to Staking Balance", "success");
    await act(async () => renderer.unmount());
  });

  it("Staking → Spot 成功文案为「已发起」；回读失败不把成功翻成失败", async () => {
    mocks.refreshSpot.mockRejectedValueOnce(new Error("429"));
    const renderer = await render();
    await press(renderer, "staking-transfer-direction");
    await type(renderer, "staking-transfer-amount", "1");
    await press(renderer, "staking-transfer-submit");

    expect(mocks.cWithdraw).toHaveBeenCalledWith({ wei: 100_000_000 });
    expect(mocks.notify).toHaveBeenCalledWith("Transfer to Spot Balance initiated", "success");
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("pending 内联进行中、确认键与方向锁住；失败 sheet 不关、输入不丢、内联错误", async () => {
    const pending = deferred<undefined>();
    mocks.cDeposit.mockReturnValueOnce(pending.promise.then(() => Promise.reject(hlRejected("x"))));
    const renderer = await render();
    await type(renderer, "staking-transfer-amount", "2");
    await press(renderer, "staking-transfer-submit");

    expect(text(renderer, "staking-transfer-feedback-pending")).toBe("Submitting…");
    expect(disabled(renderer, "staking-transfer-submit")).toBe(true);
    expect(disabled(renderer, "staking-transfer-direction")).toBe(true);

    await act(async () => {
      pending.resolve(undefined);
      await Promise.resolve();
    });
    expect(text(renderer, "staking-transfer-feedback-failure")).toBe(
      "Staking action failed. Please try again.",
    );
    expect(amount(renderer, "staking-transfer-amount")).toBe("2");
    expect(mocks.onClose).not.toHaveBeenCalled();
    // 写失败不回读：概览只有首读那一次。
    expect(mocks.readOverview).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("结果未确认（超时 / 断线）：提示核对余额，确认键锁死不可重发（SIGLA-1398 包 A）", async () => {
    mocks.cDeposit.mockRejectedValueOnce(new UserSignedWriteError("ambiguous", "fetch failed"));
    const renderer = await render();
    await type(renderer, "staking-transfer-amount", "2");
    await press(renderer, "staking-transfer-submit");

    expect(text(renderer, "staking-transfer-feedback-failure")).toContain("Result not confirmed");
    expect(disabled(renderer, "staking-transfer-submit")).toBe(true);
    await press(renderer, "staking-transfer-submit");
    expect(mocks.cDeposit).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("钱包拒签给专门文案", async () => {
    mocks.cDeposit.mockRejectedValueOnce(new UserRejectedRequestError(new Error("denied")));
    const renderer = await render();
    await type(renderer, "staking-transfer-amount", "2");
    await press(renderer, "staking-transfer-submit");

    expect(text(renderer, "staking-transfer-feedback-failure")).toBe(
      "Signature request was rejected.",
    );
    await act(async () => renderer.unmount());
  });

  it("换号 / 登出即关 sheet，不用另一个账户签", async () => {
    const renderer = await render();
    await act(async () => switchAddress("0x00000000000000000000000000000000000000cc"));

    // 收起归持有者（按地址重挂 / 守卫）；body 只是不再出表单，也不自己请关。

    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(find(renderer, "staking-transfer-submit")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("master 钱包未就绪 → 准备中；概览读失败 → Retry，不出表单", async () => {
    mocks.walletReady = false;
    const preparing = await render();
    expect(find(preparing, "staking-transfer-sheet-loading")).toHaveLength(1);
    expect(textContent(preparing.container)).toContain("Preparing wallet…");
    expect(find(preparing, "staking-transfer-submit")).toHaveLength(0);
    await act(async () => preparing.unmount());

    mocks.walletReady = true;
    mocks.overview = undefined;
    mocks.overviewError = true;
    mocks.readOverview.mockClear();
    const failed = await render();
    await press(failed, "staking-transfer-sheet-error-retry");
    await act(settleSpotReads);
    // Retry = 真重取：首读失败 + 重试各一次。
    expect(mocks.readOverview).toHaveBeenCalledTimes(2);
    expect(find(failed, "staking-transfer-submit")).toHaveLength(0);
    await act(async () => failed.unmount());
  });
});
