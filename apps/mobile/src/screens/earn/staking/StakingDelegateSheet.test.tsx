// Stake / Unstake sheet（SIGLA-1054）：以 sheet 宿主视角断言预选、可搜索验证人选择、可用额与校验、
// unstake 1 天锁定禁用、反馈三态与会话失效。
//
// 包根只替换「读 hook」「写 mutation」「写后回读」：候选项 / 委托定位 / 锁定判定 / 上限量化 / 校验全走
// `@sigla/staking` 真身；签名提交本身是替身（实签归 SIGLA-1058）。秒钟是替身（锁定期可控）。
import { act, createElement, type ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type Root } from "test-renderer";
import { UserRejectedRequestError } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { formatDateTime } from "@sigla/shared-kernel";
import type { Validator } from "@sigla/staking";
import type { TestStakingOverview } from "@sigla/staking/testing";
import { setHideBalances } from "@sigla/trade-settings";

import { TransDefaultComponent } from "../../../platform/i18n/transDefaultComponent";
import {
  amount,
  deferred,
  disabled,
  find,
  get,
  press,
  text,
  textContent,
  type,
} from "../../../testing/sheetTestQueries";
import { nativeSheetFake } from "../../../ui/testing";
import { StakingDelegateSheet, type StakingDelegateMode } from "./StakingDelegateSheet";
import { settleSpotReads, withStakingSpotRuntime } from "./stakingSpotRuntime.fixture";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** HL 业务拒绝（SDK 的 API 错误带 `{ status: "err" }` 响应体）：写口确定未落地。 */
function hlRejected(reason: string): Error {
  return Object.assign(new Error(reason), { response: { status: "err", response: reason } });
}

const ADDRESS = "0x00000000000000000000000000000000000000aa";
const NOW = 1_770_000_000_000;

const mocks = vi.hoisted(() => ({
  address: undefined as string | undefined,
  /** master 钱包句柄就绪。 */
  walletReady: true,
  validators: [] as Validator[],
  overview: undefined as TestStakingOverview | undefined,
  /** 用户概览读口（每次取数调用一次）：首读 + 写后回读都落在这里。 */
  readOverview: vi.fn(),
  now: 0,
  /** HL `tokenDelegate` 写口替身。 */
  delegate: vi.fn(),
  refreshSpot: vi.fn(),
  notify: vi.fn(),
  onClose: vi.fn(),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../../../platform/feedback/feedback", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  notify: mocks.notify,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", mutedForeground: "#888", text3: "#666" }),
}));
vi.mock("../../../platform/clock/useSecondClock", () => ({ useSecondClock: () => mocks.now }));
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
vi.mock("../../../platform/navigation/screenDemandContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  Spinner: "Spinner",
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  Row: ({ label, value, ...rest }: { label: ReactNode; value: ReactNode; testID?: string }) =>
    createElement("Row", rest, label, ":", value),
  Field: ({ right, ...rest }: { right?: ReactNode }) => createElement("Field", rest, right),
  SheetHeader: ({ title, titleTestID }: { title: ReactNode; titleTestID?: string }) =>
    createElement("Text", { testID: titleTestID }, title),
  SearchField: "SearchField",
  Tag: ({ children }: { children?: ReactNode }) => createElement("Tag", null, children),
  sheetBodyListMaxHeight: (height: number) => height * 0.7,
  // 验证人选择是叠放子 sheet：真 Sheet + 原生替身（`nativeSheetFake` autoSettle）。
  ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/SheetScrollView")),
}));

function addr(n: number): Validator["address"] {
  return `0x${n.toString(16).padStart(40, "0")}` as Validator["address"];
}

function validator(n: number, extra: Partial<Validator> = {}): Validator {
  return {
    address: addr(n),
    signer: addr(n),
    name: `Validator ${String(n)}`,
    description: "",
    commissionPct: "1",
    stakeHype: "100",
    isActive: true,
    isJailed: false,
    unjailableAfterMs: null,
    nRecentBlocks: 0,
    stats: {},
    ...extra,
  };
}

const ALPHA = validator(1, {
  name: "Alpha",
  stakeHype: "500",
  stats: { week: { predictedApr: "0.0215", uptimeFraction: "1", nSamples: 10 } },
});
const BRAVO = validator(2, { name: "Bravo", stakeHype: "3000" });
const JAILED = validator(3, { name: "Jailed One", stakeHype: "900", isJailed: true });

function overview(extra: Partial<TestStakingOverview> = {}): TestStakingOverview {
  return {
    summary: {
      delegatedHype: "12.5",
      undelegatedHype: "3.5",
      pendingWithdrawalHype: "0",
      nPendingWithdrawals: 0,
    },
    // Alpha 的委托已过锁定期；Bravo 的还锁着（1 小时后才解锁）。
    delegations: [
      { validator: ALPHA.address, amountHype: "10.123456789", lockedUntilMs: NOW - 1 },
      { validator: BRAVO.address, amountHype: "2.4", lockedUntilMs: NOW + 3_600_000 },
    ],
    rewards: [],
    actions: [],
    ...extra,
  };
}

async function render(mode: StakingDelegateMode, preselected: string | null): Promise<Root> {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button", "Row", "Tag"] });
  await act(async () =>
    renderer.render(
      // spot 写后回读走真 `useRefreshSpotAccount`，落到 fake runtime 账户 feed 的 `refresh`。
      withStakingSpotRuntime(
        <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
          <StakingDelegateSheet
            address={ADDRESS}
            mode={mode}
            validator={preselected}
            bucket="week"
            onClose={mocks.onClose}
          />
        </I18nProvider>,
        {
          refresh: mocks.refreshSpot,
          account: ADDRESS,
          custody: mocks.walletReady ? "local" : null,
          staking: {
            validators: () => mocks.validators,
            overview: () => mocks.readOverview(),
            exchange: { tokenDelegate: mocks.delegate },
          },
        },
      ),
    ),
  );
  await act(settleSpotReads);
  return renderer;
}

function optionNames(renderer: Root): string[] {
  return renderer.container
    .queryAll((element) => String(element.props.testID).startsWith("staking-validator-option-"))
    .map((element) => String(element.props.accessibilityLabel));
}

async function search(renderer: Root, query: string) {
  const [field] = find(renderer, "staking-validator-search");
  if (field === undefined) throw new Error("search field missing");
  await act(async () => (field.props as { onChangeText: (v: string) => void }).onChangeText(query));
}

describe("Stake sheet（SIGLA-1054）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    i18n.load("en-US", {});
    i18n.activate("en-US");
    mocks.address = ADDRESS;
    mocks.walletReady = true;
    mocks.validators = [ALPHA, BRAVO, JAILED];
    mocks.overview = overview();
    mocks.readOverview.mockImplementation(() => mocks.overview);
    mocks.now = NOW;
    mocks.delegate.mockResolvedValue({ status: "ok" });
    mocks.refreshSpot.mockResolvedValue(undefined);
    setHideBalances(false);
  });

  it("Hide balances 开：Available / Staking Balance 两行打码；stake 模式选择列表的量是公开总质押，不遮（SIGLA-1281）", async () => {
    setHideBalances(true);
    const renderer = await render("stake", BRAVO.address);
    expect(text(renderer, "staking-delegate-available")).toBe("••••••");
    expect(text(renderer, "staking-delegate-availableToStake")).toContain("••••••");
    expect(text(renderer, "staking-delegate-totalStaked")).toContain("••••••");

    await press(renderer, "staking-delegate-validator");
    const picker = get(renderer, "staking-validator-picker");
    expect(textContent(picker)).toContain("3k HYPE");
    expect(textContent(picker)).not.toContain("••••••");
    await act(async () => renderer.unmount());
    setHideBalances(false);
  });

  it("从验证人行进来：预选该验证人；可用额取 undelegated；Available to Stake / Total Staked 两行 + 1 天锁定说明", async () => {
    const renderer = await render("stake", BRAVO.address);

    expect(text(renderer, "staking-delegate-title")).toBe("Stake");
    expect(text(renderer, "staking-delegate-validator-name")).toBe("Bravo");
    expect(text(renderer, "staking-delegate-issue")).toBe("Available to Stake");
    expect(text(renderer, "staking-delegate-available")).toBe("3.5 HYPE");
    expect(text(renderer, "staking-delegate-availableToStake")).toContain("3.50000000 HYPE");
    expect(text(renderer, "staking-delegate-totalStaked")).toContain("12.50000000 HYPE");
    expect(text(renderer, "staking-delegate-validator-address")).toContain(BRAVO.address);
    expect(find(renderer, "staking-delegate-availableToTransfer")).toHaveLength(0);
    expect(find(renderer, "staking-delegate-pendingWithdrawals")).toHaveLength(0);
    expect(textContent(renderer.container)).toContain("The staking lockup period is 1 day.");
    await act(async () => renderer.unmount());
  });

  it("未预选：提交禁用直到选了验证人；选择列表含 jailed（OFFLINE）按总质押 desc，可按名字搜索", async () => {
    const renderer = await render("stake", null);
    expect(text(renderer, "staking-delegate-validator-name")).toBe("Select a Validator");
    expect(find(renderer, "staking-delegate-validator-address")).toHaveLength(0);
    await type(renderer, "staking-delegate-amount", "1");
    expect(disabled(renderer, "staking-delegate-submit")).toBe(true);

    await press(renderer, "staking-delegate-validator");
    expect(optionNames(renderer)).toEqual(["Bravo", "Jailed One", "Alpha"]);
    expect(textContent(renderer.container)).toContain("OFFLINE");
    expect(textContent(renderer.container)).toContain("3k HYPE");

    await search(renderer, "  al ");
    expect(optionNames(renderer)).toEqual(["Alpha"]);
    await search(renderer, "zzz");
    expect(find(renderer, "staking-validator-picker-empty")).toHaveLength(1);
    await search(renderer, "");

    await press(renderer, `staking-validator-option-${ALPHA.address}`);
    expect(text(renderer, "staking-delegate-validator-name")).toBe("Alpha");
    // 换验证人即清空金额（同 web）。
    expect(amount(renderer, "staking-delegate-amount")).toBe("");
    await type(renderer, "staking-delegate-amount", "1");
    expect(disabled(renderer, "staking-delegate-submit")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("选择卡显示该验证人当前窗口的 Est. APR；无统计则不显示", async () => {
    const renderer = await render("stake", ALPHA.address);
    expect(text(renderer, "staking-delegate-validator-apr")).toBe("2.15% APR");
    await act(async () => renderer.unmount());

    const bare = await render("stake", BRAVO.address);
    expect(find(bare, "staking-delegate-validator-apr")).toHaveLength(0);
    await act(async () => bare.unmount());
  });

  it("验证人选择叠放在表单上：取消（下拉 / ✕）不改选择，表单输入保留；选中即回表单", async () => {
    const renderer = await render("stake", BRAVO.address);
    await type(renderer, "staking-delegate-amount", "1");
    await press(renderer, "staking-delegate-validator");
    const picker = nativeSheetFake.sheet("staking-validator-picker-native-sheet");
    expect(picker.mounted).toBe(true);
    // 子 sheet 期间父表单仍挂着（叠放，不是翻页）。
    expect(amount(renderer, "staking-delegate-amount")).toBe("1");

    await act(async () => picker.userDismiss());
    expect(picker.mounted).toBe(false);
    expect(text(renderer, "staking-delegate-validator-name")).toBe("Bravo");
    expect(amount(renderer, "staking-delegate-amount")).toBe("1");

    // 重选同一个验证人：确认但不换，金额保留。
    await press(renderer, "staking-delegate-validator");
    await press(renderer, `staking-validator-option-${BRAVO.address}`);
    expect(picker.mounted).toBe(false);
    expect(amount(renderer, "staking-delegate-amount")).toBe("1");
    await act(async () => renderer.unmount());
  });

  it("超额给原因并置灰；MAX 填回量化上限", async () => {
    const renderer = await render("stake", ALPHA.address);
    await type(renderer, "staking-delegate-amount", "4");
    expect(text(renderer, "staking-delegate-issue")).toBe(
      "Amount cannot exceed the available balance",
    );
    expect(disabled(renderer, "staking-delegate-submit")).toBe(true);
    await press(renderer, "staking-delegate-max");
    expect(amount(renderer, "staking-delegate-amount")).toBe("3.5");
    expect(disabled(renderer, "staking-delegate-submit")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("提交成功：master 签 tokenDelegate（委托），刷新后关 sheet", async () => {
    const renderer = await render("stake", ALPHA.address);
    await type(renderer, "staking-delegate-amount", "1.5");
    await press(renderer, "staking-delegate-submit");

    expect(mocks.delegate).toHaveBeenCalledWith({
      validator: ALPHA.address,
      wei: 150_000_000,
      isUndelegate: false,
    });
    // 写后回读：首读 + 失效后重取一次。
    expect(mocks.readOverview).toHaveBeenCalledTimes(2);
    expect(mocks.refreshSpot).toHaveBeenCalledTimes(1);
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Staked successfully", "success");
    await act(async () => renderer.unmount());
  });

  it("pending 锁住确认键与验证人选择；失败 sheet 不关、输入不丢；拒签专门文案", async () => {
    const pending = deferred<undefined>();
    mocks.delegate.mockReturnValueOnce(
      pending.promise.then(() => Promise.reject(new UserRejectedRequestError(new Error("denied")))),
    );
    const renderer = await render("stake", ALPHA.address);
    await type(renderer, "staking-delegate-amount", "1");
    await press(renderer, "staking-delegate-submit");

    expect(text(renderer, "staking-delegate-feedback-pending")).toBe("Submitting…");
    expect(disabled(renderer, "staking-delegate-submit")).toBe(true);
    expect(disabled(renderer, "staking-delegate-validator")).toBe(true);

    await act(async () => {
      pending.resolve(undefined);
      await Promise.resolve();
    });
    expect(text(renderer, "staking-delegate-feedback-failure")).toBe(
      "Signature request was rejected.",
    );
    expect(amount(renderer, "staking-delegate-amount")).toBe("1");
    expect(mocks.onClose).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("换号即关 sheet；master 钱包未就绪只示准备中", async () => {
    const renderer = await render("stake", ALPHA.address);
    await act(async () => switchAddress("0x00000000000000000000000000000000000000cc"));
    // 收起归持有者（按地址重挂 / 守卫）；body 只是不再出表单，也不自己请关。
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(find(renderer, "staking-delegate-submit")).toHaveLength(0);
    await act(async () => renderer.unmount());

    mocks.address = ADDRESS;
    mocks.walletReady = false;
    const preparing = await render("stake", ALPHA.address);
    expect(find(preparing, "staking-delegate-sheet-loading")).toHaveLength(1);
    expect(textContent(preparing.container)).toContain("Preparing wallet…");
    await act(async () => preparing.unmount());
  });
});

describe("Unstake sheet（SIGLA-1054）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    i18n.load("en-US", {});
    i18n.activate("en-US");
    mocks.address = ADDRESS;
    mocks.walletReady = true;
    mocks.validators = [ALPHA, BRAVO, JAILED];
    mocks.overview = overview();
    mocks.readOverview.mockImplementation(() => mocks.overview);
    mocks.now = NOW;
    mocks.delegate.mockResolvedValue({ status: "ok" });
    mocks.refreshSpot.mockResolvedValue(undefined);
    setHideBalances(false);
  });

  it("Hide balances 开：Available 行与选择列表的量（我的委托）都打码（SIGLA-1281）", async () => {
    setHideBalances(true);
    const renderer = await render("unstake", ALPHA.address);
    expect(text(renderer, "staking-delegate-available")).toBe("••••••");

    await press(renderer, "staking-delegate-validator");
    const picker = get(renderer, "staking-validator-picker");
    expect(textContent(picker)).toContain("••••••");
    expect(textContent(picker)).not.toContain("HYPE");
    await act(async () => renderer.unmount());
    setHideBalances(false);
  });

  it("可用额 = 该验证人的委托量（向下量化到 8 位）；选择列表只列有委托的，按委托量 desc", async () => {
    const renderer = await render("unstake", ALPHA.address);

    expect(text(renderer, "staking-delegate-title")).toBe("Unstake");
    expect(text(renderer, "staking-delegate-issue")).toBe("Available to Unstake");
    expect(text(renderer, "staking-delegate-available")).toBe("10.12345678 HYPE");
    expect(find(renderer, "staking-delegate-availableToStake")).toHaveLength(0);
    expect(textContent(renderer.container)).not.toContain("The staking lockup period is 1 day.");

    await press(renderer, "staking-delegate-validator");
    expect(optionNames(renderer)).toEqual(["Alpha", "Bravo"]);
    await act(async () => renderer.unmount());
  });

  it("1 天锁定期内：提交禁用并写明可解锁时间；锁定过期后恢复", async () => {
    const renderer = await render("unstake", BRAVO.address);
    await type(renderer, "staking-delegate-amount", "1");

    expect(disabled(renderer, "staking-delegate-submit")).toBe(true);
    expect(text(renderer, "staking-delegate-lockup")).toBe(
      `Unstaking is disabled for a lockup period after each staking. You can unstake after ${formatDateTime(NOW + 3_600_000, "en-US")}.`,
    );

    // 切到已过锁定期的 Alpha（换验证人清空金额，重新输入）。
    await press(renderer, "staking-delegate-validator");
    await press(renderer, `staking-validator-option-${ALPHA.address}`);
    await type(renderer, "staking-delegate-amount", "1");
    expect(find(renderer, "staking-delegate-lockup")).toHaveLength(0);
    expect(disabled(renderer, "staking-delegate-submit")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("超出该验证人委托量不可提交；成功签解委托并给 Unstaked 文案", async () => {
    const renderer = await render("unstake", ALPHA.address);
    await type(renderer, "staking-delegate-amount", "11");
    expect(disabled(renderer, "staking-delegate-submit")).toBe(true);

    await press(renderer, "staking-delegate-max");
    expect(amount(renderer, "staking-delegate-amount")).toBe("10.12345678");
    await press(renderer, "staking-delegate-submit");
    expect(mocks.delegate).toHaveBeenCalledWith({
      validator: ALPHA.address,
      wei: 1_012_345_678,
      isUndelegate: true,
    });
    expect(mocks.notify).toHaveBeenCalledWith("Unstaked successfully", "success");
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("通用失败文案；sheet 不关", async () => {
    mocks.delegate.mockRejectedValueOnce(hlRejected("rejected by L1"));
    const renderer = await render("unstake", ALPHA.address);
    await type(renderer, "staking-delegate-amount", "1");
    await press(renderer, "staking-delegate-submit");

    expect(text(renderer, "staking-delegate-feedback-failure")).toBe(
      "Staking action failed. Please try again.",
    );
    expect(mocks.onClose).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});
