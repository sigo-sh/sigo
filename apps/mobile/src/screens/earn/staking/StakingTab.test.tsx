import { act, createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { QueryClient } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  bindStakingPreferenceStorage,
  type StakingAction,
  type StakingRewardEntry,
  type Validator,
  type ValidatorStats,
} from "@sigla/staking";
import {
  buildStakingActionCsv,
  buildStakingRewardCsv,
  DEFAULT_ACTION_SORT,
  DEFAULT_REWARD_SORT,
  sortStakingActions,
  sortStakingRewards,
  STAKING_ACTION_CSV_FILE_NAME,
  STAKING_REWARD_CSV_FILE_NAME,
  type TestStakingOverview,
} from "@sigla/staking/testing";
import { setHideBalances } from "@sigla/trade-settings";

import { disabled, find, get, press, text, textContent } from "../../../testing/sheetTestQueries";
import { nativeSheetFake, refreshControlOf } from "../../../ui/testing";
import { settleSpotReads, withStakingSpotRuntime } from "./stakingSpotRuntime.fixture";
import { StakingTab } from "./StakingTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ME = "0x00000000000000000000000000000000000000aa";
const NOW = 1_770_000_000_000;

const mocks = vi.hoisted(() => ({
  address: undefined as string | undefined,
  now: 0,
  /** spot HYPE 可动用额（喂 fake spot runtime 的 HYPE 余额）；null = 未到。 */
  spotHype: null as string | null,
  spotHypeOverride: undefined as string | null | undefined,
  /** 验证人 / 用户概览读口（fake staking runtime 每次取数调用一次）。 */
  readValidators: vi.fn(),
  readOverview: vi.fn(),
  /** 重取替身：首读之后的每一次取数（Retry / 下拉刷新）记一笔。 */
  refetchValidators: vi.fn(),
  refetchOverview: vi.fn(),
  shareCsvFile: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@lingui/react", () => {
  // 带占位符的 descriptor 按 values 填回，断言看得到真实拼句。
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) => {
    if (typeof message === "string") return message;
    const template = message.message ?? message.id ?? "";
    return template.replace(/\{(\w+)\}/g, (_, key: string) => String(message.values?.[key] ?? ""));
  };
  return {
    Trans: (props: { message?: string; id?: string; values?: Record<string, unknown> }) =>
      translate(props),
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }),
  };
});
vi.mock("../../../platform/auth/AuthGate", () => ({
  useAuthedAddress: () => mocks.address,
  useAuthGateBranch: () =>
    mocks.address === undefined ? { kind: "guest" } : { kind: "authed", address: mocks.address },
}));
// 写 sheet 本体各有组件测试；这里只断言入口路由（呈现了哪个 body、带什么主体）。
// 登录入口走账户门的公开契约（ADR-0233，SIGLA-1909）：这里只验「点了 = 请求登录」。
const accountGate = vi.hoisted(() => ({
  requestLogin: vi.fn(() => Promise.resolve({ status: "cancelled" as const })),
}));
vi.mock("../../../platform/trading-write-intent/accountGate", () => ({
  useAccountGate: () => ({ requestLogin: accountGate.requestLogin, requestTradingAccess: vi.fn() }),
}));
vi.mock("./StakingTransferSheet", () => ({ StakingTransferSheet: "StakingTransferSheet" }));
vi.mock("./StakingDelegateSheet", () => ({ StakingDelegateSheet: "StakingDelegateSheet" }));
vi.mock("../../../platform/clock/useSecondClock", () => ({ useSecondClock: () => mocks.now }));
vi.mock("../../../platform/navigation/screenDemandContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../platform/navigation/TabBarSpacer", () => ({ TabBarSpacer: "TabBarSpacer" }));
// 原生边界（写文件 + 系统分享）替身：屏测断言「交给平台层的内容 / 文件名」，落盘契约归 shareCsvFile.test。
vi.mock("../../../platform/csv-export/shareCsvFile", () => ({ shareCsvFile: mocks.shareCsvFile }));
vi.mock("../../../platform/feedback/feedback", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  notify: mocks.notify,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "foreground", text3: "text3" }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../ui/foundation/toneClass")>(
    "../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../ui/trading/signed-text/SignedText")>(
    "../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../ui/primitives/divider/Divider")),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  ...(await vi.importActual("../../../ui/trading/stat/Stat")),
  ...(await vi.importActual("../../../ui/patterns/degraded-notice/DegradedNotice")),
  SkeletonList: (await import("../../../ui/testing")).SkeletonListFake,
  // 本 tab 自持的 sheet（详情 / 写动作 / 选择 / About）走真 Sheet + 原生替身（`nativeSheetFake` autoSettle）。
  ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  // 假 LoadMoreButton：剩余 > 0 才出，文案带剩余条数（真件走 Button + Trans，这里只守外部行为）。
  LoadMoreButton: ({
    remaining,
    onPress,
    testID,
  }: {
    remaining: number;
    onPress: () => void;
    testID?: string;
  }) =>
    remaining > 0
      ? createElement(
          "Pressable",
          { testID, onPress },
          createElement("Text", null, `Load more · ${remaining} remaining`),
        )
      : null,
  // Chip / DropButton 用真件：只依赖已被本文件替身的 react-native / Ionicons / useThemeColors。
  ...(await vi.importActual<object>("../../../ui/primitives/drop-button/DropButton")),
  ...(await vi.importActual<object>("../../../ui/primitives/chip/Chip")),
  ...(await vi.importActual("../../../ui/foundation/radius")),
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  Card: ({ children, ...rest }: { children?: ReactNode }) => createElement("Card", rest, children),
  ChoiceSheet: "ChoiceSheet",
  InfoSheet: "InfoSheet",
  IconButton: ({ name: _name, ...rest }: { name?: string; testID?: string; disabled?: boolean }) =>
    createElement("Pressable", rest),
  LineTabs: "LineTabs",
  PullRefreshControl: "PullRefreshControl",
  Row: ({ label, value, ...rest }: { label: ReactNode; value: ReactNode; testID?: string }) =>
    createElement("Row", rest, label, ":", value),
  SheetHeader: ({ title }: { title: ReactNode }) => createElement("SheetHeader", null, title),
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children?: ReactNode }) =>
    createElement("SkeletonBlocks", null, children),
  Tag: ({ children }: { children?: ReactNode }) => createElement("Tag", null, children),
  // 假 FlashList：全量渲染（同官方「测试环境挂全部 item」前提），空数据时出 ListEmptyComponent。
  FlashList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
    ...rest
  }: {
    data: ReadonlyArray<unknown>;
    renderItem: (info: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent: ReactNode;
    ListEmptyComponent: ReactNode;
    ListFooterComponent: ReactNode;
  }) =>
    createElement(
      "FlashList",
      rest,
      ListHeaderComponent,
      data.length === 0
        ? ListEmptyComponent
        : data.map((item, index) =>
            createElement(Fragment, { key: index }, renderItem({ item, index })),
          ),
      ListFooterComponent,
    ),
}));

function addr(n: number): Validator["address"] {
  return `0x${n.toString(16).padStart(40, "0")}` as Validator["address"];
}

function stats(apr: string, uptime = "1", nSamples = 10): ValidatorStats {
  return { predictedApr: apr, uptimeFraction: uptime, nSamples };
}

function validator(n: number, extra: Partial<Validator> = {}): Validator {
  return {
    address: addr(n),
    signer: addr(n),
    name: `Validator ${String(n)}`,
    description: `desc ${String(n)}`,
    commissionPct: "1",
    stakeHype: "100",
    isActive: true,
    isJailed: false,
    unjailableAfterMs: null,
    nRecentBlocks: 0,
    stats: { day: stats("0.02"), week: stats("0.03"), month: stats("0.04") },
    ...extra,
  };
}

const ALPHA = validator(1, { name: "Alpha", stakeHype: "500.9", commissionPct: "4" });
const BRAVO = validator(2, { name: "Bravo", stakeHype: "300" });
const JAILED = validator(3, { name: "Jailed One", stakeHype: "900", isJailed: true });
const INACTIVE = validator(4, { name: "Sleeper", stakeHype: "50", isActive: false });
const VALIDATORS = [ALPHA, BRAVO, JAILED, INACTIVE];

function reward(timeMs: number, extra: Partial<StakingRewardEntry> = {}): StakingRewardEntry {
  return { timeMs, source: "delegation", amountHype: "0.00012", ...extra };
}

function action(hash: string, extra: Partial<StakingAction> = {}): StakingAction {
  return {
    id: hash,
    hash,
    timeMs: NOW - 1000,
    kind: "delegate",
    amountHype: "1",
    validator: null,
    withdrawalPhase: null,
    completionMs: null,
    isSettled: false,
    ...extra,
  };
}

function overview(extra: Partial<TestStakingOverview> = {}): TestStakingOverview {
  return {
    summary: {
      delegatedHype: "12.9",
      undelegatedHype: "3.5",
      pendingWithdrawalHype: "1.25",
      nPendingWithdrawals: 2,
    },
    delegations: [{ validator: ALPHA.address, amountHype: "12.5", lockedUntilMs: 0 }],
    rewards: [],
    actions: [],
    ...extra,
  };
}

/**
 * 读口摆设（查询态形状）：真 hook 跑在 fake staking runtime 上，本描述译成取数行为——
 * 有 `data` ⇒ 首读成功；无 `data` + `isError` ⇒ 首读失败；其余 ⇒ 首读一直挂起。
 * `isFetching` / `isRefetching` ⇒ 首读落定后再起一次挂起的后台重取。首读之后的每次取数记到 `refetch`。
 */
function query<T>(
  data: T | undefined,
  state: Partial<{ isError: boolean; isFetching: boolean; isRefetching: boolean }> = {},
  refetch = vi.fn(),
) {
  return { data, isError: false, isFetching: false, isRefetching: false, refetch, ...state };
}

type QueryFixture<T> = ReturnType<typeof query<T>>;

interface Scenario {
  readonly address?: string | undefined;
  readonly validators?: QueryFixture<readonly Validator[]>;
  readonly overview?: QueryFixture<TestStakingOverview>;
}

const PENDING = () => new Promise<never>(() => undefined);

function sourceOf<T>(fixture: QueryFixture<T>) {
  let calls = 0;
  /** 后台重取由本 fixture 起（摆 isFetching），不算进 `refetch`。 */
  let background = false;
  return {
    read: (): Promise<T> => {
      calls += 1;
      if (calls > 1) {
        if (background) {
          background = false;
          return PENDING();
        }
        fixture.refetch();
      }
      if (fixture.data !== undefined) return Promise.resolve(fixture.data);
      return fixture.isError ? Promise.reject(new Error("read failed")) : PENDING();
    },
    inBackground: (): boolean => {
      background = fixture.isFetching || fixture.isRefetching;
      return background;
    },
  };
}

async function render(scenario: Scenario = {}): Promise<Root> {
  mocks.address = "address" in scenario ? scenario.address : ME;
  mocks.spotHype = mocks.spotHypeOverride === undefined ? "2.5" : mocks.spotHypeOverride;
  mocks.spotHypeOverride = undefined;
  mocks.now = NOW;
  const validators = sourceOf(
    scenario.validators ?? query<readonly Validator[]>(VALIDATORS, {}, mocks.refetchValidators),
  );
  const overviewSource = sourceOf(
    scenario.overview ?? query<TestStakingOverview>(overview(), {}, mocks.refetchOverview),
  );
  mocks.readValidators.mockImplementation(validators.read);
  mocks.readOverview.mockImplementation(overviewSource.read);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const renderer = createRoot({
    textComponentTypes: ["Text", "Button", "Row", "Tag", "SheetHeader"],
  });
  await act(async () =>
    renderer.render(
      withStakingSpotRuntime(<StakingTab />, {
        hype: mocks.spotHype,
        account: mocks.address ?? null,
        queryClient,
        staking: {
          validators: () => mocks.readValidators(),
          overview: () => mocks.readOverview(),
        },
      }),
    ),
  );
  await act(settleSpotReads);
  // 摆「有缓存 + 后台重取进行中」：起一次挂起的重取，不等它。
  if (validators.inBackground())
    void queryClient.refetchQueries({ queryKey: ["staking", "validators"] });
  if (overviewSource.inBackground())
    void queryClient.refetchQueries({ queryKey: ["staking", "overview"] });
  await act(settleSpotReads);
  return renderer;
}

function validatorOrder(renderer: Root): string[] {
  return renderer.container
    .queryAll(
      (element) =>
        element.type === "Pressable" &&
        String(element.props.testID).startsWith("staking-validator-0x"),
    )
    .map((element) => String(element.props.accessibilityLabel));
}

async function switchView(renderer: Root, view: "validators" | "rewards" | "actions") {
  const tabs = get(renderer, "staking-view");
  await act(async () => (tabs.props as { onChange: (value: string) => void }).onChange(view));
}

/** 树里唯一一个某类替身 body（ChoiceSheet / InfoSheet / 写 sheet 替身）；不在场即抛。 */
function body(renderer: Root, type: string): TestInstance {
  const [node, ...rest] = renderer.container.queryAll((element) => element.type === type);
  if (node === undefined || rest.length > 0) throw new Error(`Expected one ${type} body`);
  return node;
}

/** 在场的写动作 body（两种替身之一）。 */
function writeBody(renderer: Root): TestInstance {
  const [node] = renderer.container.queryAll(
    (element) => element.type === "StakingTransferSheet" || element.type === "StakingDelegateSheet",
  );
  if (node === undefined) throw new Error("write sheet body not mounted");
  return node;
}

function sheetMounted(testID: string): boolean {
  return nativeSheetFake.sheet(testID).mounted;
}

/** 关闭完成后接续的呈现要多走几拍 microtask（原生替身 autoSettle）。 */
async function settle() {
  await act(async () => {
    for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
  });
}

/** 用户下拉关掉在场的写动作 sheet（按取消结算），好让下一个入口能呈现。 */
async function dismissWriteSheet() {
  await act(async () => nativeSheetFake.sheet("staking-write-native-sheet").userDismiss());
}

async function choose(renderer: Root, value: string) {
  const sheet = body(renderer, "ChoiceSheet");
  await act(async () => (sheet.props.onSelect as (value: string) => void)(value));
}

function sheetOptions(renderer: Root): string[] {
  return (body(renderer, "ChoiceSheet").props.options as { value: string }[]).map(
    (option) => option.value,
  );
}

// 排序偏好是模块级单例（SIGLA-1323），同文件多个 it() 共享同一份 import——不重置会让
// 一个用例点过的排序漏进下一个用例。未注入 storage 时退化为会话内存态，重置回出厂默认即可。
beforeEach(() => bindStakingPreferenceStorage(undefined));

describe("Explore › Staking 页头卡", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setHideBalances(false);
  });

  it("Your Stake / 全网 Total Staked 取 floor 整数；Staking Balance 四行 8 位小数，Pending 带笔数", async () => {
    const renderer = await render();

    expect(text(renderer, "staking-your-stake")).toBe("12 HYPE");
    // 500.9 + 300 + 900 + 50 = 1750.9 → floor
    expect(text(renderer, "staking-network-total-value")).toBe("1,750 HYPE");
    expect(text(renderer, "staking-balance-availableToTransfer")).toContain("2.50000000 HYPE");
    expect(text(renderer, "staking-balance-availableToStake")).toContain("3.50000000 HYPE");
    expect(text(renderer, "staking-balance-totalStaked")).toContain("12.90000000 HYPE");
    expect(text(renderer, "staking-balance-pendingWithdrawals")).toContain("1.25000000 HYPE (2)");
    await act(async () => renderer.unmount());
  });

  it("Hide balances 开时 Your Stake / Staking Balance 四行打码，占位 `--` 不遮（SIGLA-1281）", async () => {
    setHideBalances(true);
    const masked = await render();
    expect(text(masked, "staking-your-stake")).toBe("•••••• HYPE");
    expect(text(masked, "staking-balance-availableToTransfer")).toContain("••••••");
    expect(text(masked, "staking-balance-availableToStake")).toContain("••••••");
    expect(text(masked, "staking-balance-totalStaked")).toContain("••••••");
    expect(text(masked, "staking-balance-pendingWithdrawals")).toContain("••••••");
    // Total Staked 是全网公开量，不在 Hide balances 辖域。
    expect(text(masked, "staking-network-total-value")).toBe("1,750 HYPE");
    await act(async () => masked.unmount());

    setHideBalances(false);
    const shown = await render();
    expect(text(shown, "staking-your-stake")).toBe("12 HYPE");
    await act(async () => shown.unmount());
  });

  it("Hide balances 开但个人项未到：仍印 `--`（没数据 ≠ 藏起来）", async () => {
    setHideBalances(true);
    const renderer = await render({
      overview: query(undefined, { isError: true }, mocks.refetchOverview),
    });
    expect(text(renderer, "staking-your-stake")).toBe("-- HYPE");
    expect(text(renderer, "staking-balance-availableToStake")).toContain("--");
    await act(async () => renderer.unmount());
  });

  it("spot HYPE 未到：Available to Transfer 显 `--`，其余行照常", async () => {
    mocks.spotHypeOverride = null;
    const renderer = await render();

    expect(text(renderer, "staking-balance-availableToTransfer")).toContain("--");
    expect(text(renderer, "staking-balance-availableToStake")).toContain("3.50000000 HYPE");
    await act(async () => renderer.unmount());
  });

  it("Pending 行就地展开 7 天锁定说明（不弹 sheet，再点收起）；ⓘ 点开 About", async () => {
    const renderer = await render();

    expect(find(renderer, "staking-pending-tip")).toHaveLength(0);
    const toggle = async () => {
      const pending = get(renderer, "staking-balance-pendingWithdrawals");
      await act(async () => (pending.props as { onLabelPress: () => void }).onLabelPress());
    };
    await toggle();
    expect(textContent(get(renderer, "staking-pending-tip"))).toBe(
      "Transfers out of Staking Balance are locked for 7 days.",
    );
    expect(sheetMounted("staking-info-sheet")).toBe(false);
    await toggle();
    expect(find(renderer, "staking-pending-tip")).toHaveLength(0);
    await press(renderer, "staking-about");
    expect(body(renderer, "InfoSheet").props.title).toBe("About Staking");
    await act(async () => renderer.unmount());
  });

  it("移动端独有项已删除：无 USD 估值 / 加权 APR / Fee discount / 累计 Rewards", async () => {
    const renderer = await render();
    const all = textContent(renderer.container);

    for (const gone of ["Fee discount", "≈ $", "Est. APR ", "Rewards", "view-only"]) {
      expect(all).not.toContain(gone);
    }
    await act(async () => renderer.unmount());
  });

  it("账户概览读失败：个人项 `--` + Retry 条", async () => {
    const renderer = await render({
      overview: query(undefined, { isError: true }, mocks.refetchOverview),
    });

    expect(text(renderer, "staking-your-stake")).toBe("-- HYPE");
    expect(text(renderer, "staking-balance-availableToStake")).toContain("--");
    await press(renderer, "staking-account-error-retry");
    expect(mocks.refetchOverview).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
});

describe("Explore › Staking 访客", () => {
  beforeEach(() => vi.clearAllMocks());

  it("可浏览验证人；个人项 `--`，无 Staked 签、无 Your Stake 排序项与详情行，无错误条", async () => {
    const renderer = await render({ address: undefined });

    // 访客不 enable 用户概览查询：读口一次都没打。
    expect(mocks.readOverview).not.toHaveBeenCalled();
    expect(text(renderer, "staking-your-stake")).toBe("-- HYPE");
    expect(text(renderer, "staking-balance-availableToTransfer")).toContain("--");
    expect(validatorOrder(renderer)).toHaveLength(4);
    const tags = renderer.container
      .queryAll((element) => element.type === "Tag")
      .map((element) => textContent(element));
    expect(tags).not.toContain("Staked");
    expect(find(renderer, "staking-account-error")).toHaveLength(0);

    await press(renderer, "staking-validator-sort-trigger");
    expect(sheetOptions(renderer)).not.toContain("yourStake");
    await act(async () => nativeSheetFake.sheet("staking-choice-native-sheet").userDismiss());

    await press(renderer, `staking-validator-${ALPHA.address}`);
    expect(find(renderer, "staking-validator-sheet")).toHaveLength(1);
    expect(find(renderer, "staking-validator-sheet-your-stake")).toHaveLength(0);

    await switchView(renderer, "rewards");
    expect(find(renderer, "staking-rewards-empty")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });
});

describe("Explore › Staking 验证人", () => {
  beforeEach(() => vi.clearAllMocks());

  it("显示全部验证人（含 Offline / Inactive），默认按状态升序、档内 stake 升序（同 web 出厂序）", async () => {
    const renderer = await render();

    expect(validatorOrder(renderer)).toEqual(["Bravo", "Alpha", "Sleeper", "Jailed One"]);
    expect(textContent(get(renderer, `staking-validator-${JAILED.address}`))).toContain("Offline");
    expect(textContent(get(renderer, `staking-validator-${INACTIVE.address}`))).toContain(
      "Inactive",
    );
    // 有委托的挂 Staked。
    expect(textContent(get(renderer, `staking-validator-${ALPHA.address}`))).toContain("Staked");
    expect(text(renderer, `staking-validator-stake-${ALPHA.address}`)).toBe("500");
    expect(text(renderer, `staking-validator-apr-${ALPHA.address}`)).toBe("3.00%");
    await act(async () => renderer.unmount());
  });

  it("排序：选新列从升序起，再选同列翻向；可选列同 web 全集", async () => {
    const renderer = await render();

    await press(renderer, "staking-validator-sort-trigger");
    expect(sheetOptions(renderer)).toEqual([
      "status",
      "stake",
      "yourStake",
      "apr",
      "uptime",
      "commission",
      "name",
      "description",
    ]);
    await choose(renderer, "stake");
    expect(sheetMounted("staking-choice-native-sheet")).toBe(false);
    expect(validatorOrder(renderer)).toEqual(["Sleeper", "Bravo", "Alpha", "Jailed One"]);
    expect(text(renderer, "staking-validator-sort-trigger")).toContain("Sort: Stake ↑");

    await press(renderer, "staking-validator-sort-trigger");
    await choose(renderer, "stake");
    expect(validatorOrder(renderer)).toEqual(["Jailed One", "Alpha", "Bravo", "Sleeper"]);
    await act(async () => renderer.unmount());
  });

  it("统计窗口 24h / 7D / 30D 切换 Est. APR；样本不齐位显示 N/A", async () => {
    const lagging = validator(5, {
      name: "Lagging",
      stats: { day: stats("0.05", "1", 3), week: stats("0.05"), month: stats("0.05") },
    });
    const renderer = await render({
      validators: query([ALPHA, lagging], {}, mocks.refetchValidators),
    });

    await press(renderer, "staking-bucket-trigger");
    expect(sheetOptions(renderer)).toEqual(["day", "week", "month"]);
    expect(body(renderer, "ChoiceSheet").props.footer).toContain(
      "Estimated annualized staking yield",
    );
    await choose(renderer, "day");
    expect(text(renderer, "staking-bucket-trigger")).toBe("APR 24h");
    expect(text(renderer, `staking-validator-apr-${ALPHA.address}`)).toBe("2.00%");
    expect(text(renderer, `staking-validator-apr-${lagging.address}`)).toBe("N/A");
    await act(async () => renderer.unmount());
  });

  it("点行开详情 sheet：Status / Stake / Your Stake（round）/ Uptime / 窗口 APR / Commission / Address", async () => {
    const renderer = await render();
    await press(renderer, `staking-validator-${ALPHA.address}`);
    const detail = renderer;
    const value = (id: string) => textContent(get(detail, id));
    expect(value("staking-validator-sheet-status")).toContain("Active");
    expect(value("staking-validator-sheet-stake")).toContain("500 HYPE");
    // 12.5 → round = 13（Stake 列是 floor，这里刻意不同）。
    expect(value("staking-validator-sheet-your-stake")).toContain("13 HYPE");
    expect(value("staking-validator-sheet-uptime")).toContain("100.00%");
    expect(value("staking-validator-sheet-apr")).toContain("Est. APR (7D):3.00%");
    expect(value("staking-validator-sheet-commission")).toContain("4.00%");
    expect(value("staking-validator-sheet-address")).toContain(ALPHA.address);
    expect(textContent(detail.container)).toContain("desc 1");
    await act(async () => detail.unmount());
  });

  it("三态：首读骨架 / 读失败 + Retry / 空集", async () => {
    const loading = await render({ validators: query(undefined) });
    expect(find(loading, "staking-validators-loading")).toHaveLength(1);
    expect(text(loading, "staking-network-total-value")).toBe("--");
    await act(async () => loading.unmount());

    const failed = await render({
      validators: query(undefined, { isError: true }, mocks.refetchValidators),
    });
    await press(failed, "staking-validators-error-retry");
    expect(mocks.refetchValidators).toHaveBeenCalledTimes(1);
    await act(async () => failed.unmount());

    const empty = await render({ validators: query([]) });
    expect(find(empty, "staking-validators-empty")).toHaveLength(1);
    await act(async () => empty.unmount());
  });

  it("Load more：每次多露 25 行、文案带剩余条数，直到全量", async () => {
    const many = Array.from({ length: 30 }, (_, index) => validator(100 + index));
    const renderer = await render({ validators: query(many) });

    expect(validatorOrder(renderer)).toHaveLength(25);
    expect(text(renderer, "staking-load-more")).toBe("Load more · 5 remaining");
    await press(renderer, "staking-load-more");
    expect(validatorOrder(renderer)).toHaveLength(30);
    expect(find(renderer, "staking-load-more")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("落盘恢复后的后台重取期间标「Updating…」（SIGLA-715）", async () => {
    const renderer = await render({
      validators: query(VALIDATORS, { isFetching: true }, mocks.refetchValidators),
    });
    expect(find(renderer, "staking-validators-updating")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });
});

describe("Explore › Staking Reward History", () => {
  beforeEach(() => vi.clearAllMocks());

  it("Source / Time / Amount；默认时间倒序，可按 web 三列排序", async () => {
    const rewards = [
      reward(NOW - 2000, { amountHype: "0.5" }),
      reward(NOW - 1000, { source: "commission", amountHype: "0.1" }),
    ];
    const renderer = await render({ overview: query(overview({ rewards })) });
    await switchView(renderer, "rewards");

    const rows = () =>
      renderer.container
        .queryAll((element) => String(element.props.testID).startsWith("staking-reward-amount-"))
        .map((element) => textContent(element));
    expect(rows()).toEqual(["+0.10000000 HYPE", "+0.50000000 HYPE"]);
    expect(textContent(renderer.container)).toContain("Commission");

    await press(renderer, "staking-reward-sort-trigger");
    expect(sheetOptions(renderer)).toEqual(["time", "source", "amount"]);
    await choose(renderer, "amount");
    expect(rows()).toEqual(["+0.10000000 HYPE", "+0.50000000 HYPE"]);
    await press(renderer, "staking-reward-sort-trigger");
    await choose(renderer, "amount");
    expect(rows()).toEqual(["+0.50000000 HYPE", "+0.10000000 HYPE"]);
    await act(async () => renderer.unmount());
  });

  it("三态：首读中 / 读失败 + Retry / 空集", async () => {
    const loading = await render({ overview: query(undefined) });
    await switchView(loading, "rewards");
    expect(find(loading, "staking-rewards-loading")).toHaveLength(1);
    await act(async () => loading.unmount());

    const failed = await render({
      overview: query(undefined, { isError: true }, mocks.refetchOverview),
    });
    await switchView(failed, "rewards");
    await press(failed, "staking-rewards-error-retry");
    expect(mocks.refetchOverview).toHaveBeenCalledTimes(1);
    await act(async () => failed.unmount());

    const empty = await render();
    await switchView(empty, "rewards");
    expect(find(empty, "staking-rewards-empty")).toHaveLength(1);
    await act(async () => empty.unmount());
  });
});

describe("Explore › Staking Action History", () => {
  beforeEach(() => vi.clearAllMocks());

  it("动作名 / 验证人标签 / 金额；提取队列 pending 显倒计时，已配对显 Completed", async () => {
    // 提取到期 = 发起 + 7 天、「已配对」= 后有同额 finalized（内核 mapper 推出，这里按 wire 语义摆）。
    const WEEK = 7 * 86_400_000;
    const actions = [
      action("0xstake", { validator: ALPHA.address, amountHype: "0.1" }),
      action("0xpending", {
        kind: "withdrawal",
        withdrawalPhase: "initiated",
        amountHype: "2",
        timeMs: NOW + 2 * 86_400_000 + 3_661_000 - WEEK,
      }),
      action("0xdone", {
        kind: "withdrawal",
        withdrawalPhase: "initiated",
        timeMs: NOW + 1000 - WEEK,
      }),
      action("0xdonefinal", {
        kind: "withdrawal",
        withdrawalPhase: "finalized",
        timeMs: NOW - 4000,
      }),
    ];
    const renderer = await render({ overview: query(overview({ actions })) });
    await switchView(renderer, "actions");

    expect(textContent(get(renderer, "staking-action-row-0xstake"))).toContain("Stake");
    expect(text(renderer, "staking-action-amount-0xstake")).toBe("0.1");
    expect(text(renderer, "staking-action-validator-0xstake")).toBe(`Alpha: ${ALPHA.address}`);
    expect(text(renderer, "staking-action-countdown-0xpending")).toBe("Countdown · 2d 01:01:01");
    expect(text(renderer, "staking-action-countdown-0xdone")).toBe("Completed");
    expect(textContent(get(renderer, "staking-action-row-0xpending"))).toContain(
      "Staking to Spot Transfer Initiated",
    );
    expect(find(renderer, "staking-action-countdown-0xstake")).toHaveLength(0);

    await press(renderer, "staking-action-sort-trigger");
    expect(sheetOptions(renderer)).toEqual(["time", "action", "validator", "amount"]);
    await act(async () => renderer.unmount());
  });

  it("空集", async () => {
    const renderer = await render();
    await switchView(renderer, "actions");
    expect(find(renderer, "staking-actions-empty")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("多条 finalized withdrawal 共享全零 hash 时，行 key / testID 按 id 区分，不坍缩成一行（SIGLA-1329）", async () => {
    const ZERO_HASH = `0x${"0".repeat(64)}`;
    const actions = [
      action(ZERO_HASH, {
        id: "5000-withdrawal-1#1",
        kind: "withdrawal",
        withdrawalPhase: "finalized",
        timeMs: 5000,
        amountHype: "1",
      }),
      action(ZERO_HASH, {
        id: "5000-withdrawal-1#2",
        kind: "withdrawal",
        withdrawalPhase: "finalized",
        timeMs: 5000,
        amountHype: "1",
      }),
      action(ZERO_HASH, {
        id: "5000-withdrawal-1#3",
        kind: "withdrawal",
        withdrawalPhase: "finalized",
        timeMs: 5000,
        amountHype: "1",
      }),
    ];
    const renderer = await render({ overview: query(overview({ actions })) });
    await switchView(renderer, "actions");

    expect(find(renderer, "staking-action-row-5000-withdrawal-1#1")).toHaveLength(1);
    expect(find(renderer, "staking-action-row-5000-withdrawal-1#2")).toHaveLength(1);
    expect(find(renderer, "staking-action-row-5000-withdrawal-1#3")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });
});

describe("Explore › Staking 下拉刷新（SIGLA-642）", () => {
  beforeEach(() => vi.clearAllMocks());

  it("validators 与 overview 任一在重取，refreshing 即为真", async () => {
    const renderer = await render({
      overview: query(overview(), { isRefetching: true }, mocks.refetchOverview),
    });
    expect(refreshControlOf(renderer.container).props.refreshing).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("onRefresh 同时打中 validators 与 overview 的 refetch", async () => {
    const renderer = await render();
    expect(refreshControlOf(renderer.container).props.refreshing).toBe(false);

    await act(async () => refreshControlOf(renderer.container).props.onRefresh());
    expect(mocks.refetchValidators).toHaveBeenCalledTimes(1);
    expect(mocks.refetchOverview).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
});

describe("Explore › Staking 写入口（SIGLA-1054）", () => {
  beforeEach(() => vi.clearAllMocks());

  it("页头三键：Transfer / Stake / Unstake 各开对应 sheet，会话绑定当前地址；Stake / Unstake 不预选", async () => {
    const renderer = await render();

    await press(renderer, "staking-open-transfer");
    expect(writeBody(renderer).type).toBe("StakingTransferSheet");
    expect(writeBody(renderer).props).toMatchObject({ address: ME });
    await dismissWriteSheet();

    await press(renderer, "staking-open-stake");
    expect(writeBody(renderer).type).toBe("StakingDelegateSheet");
    expect(writeBody(renderer).props).toMatchObject({
      address: ME,
      mode: "stake",
      validator: null,
      bucket: "week",
    });
    await dismissWriteSheet();

    await press(renderer, "staking-open-unstake");
    expect(writeBody(renderer).props).toMatchObject({
      address: ME,
      mode: "unstake",
      validator: null,
      bucket: "week",
    });
    // 提交成功由 body 请持有者收起。
    await act(async () => (writeBody(renderer).props.onClose as () => void)());
    expect(sheetMounted("staking-write-native-sheet")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("点验证人行 = 开详情 sheet；详情里点 Stake ⇒ 详情先收起，关闭完成后呈现预选该验证人的写 sheet；行上无 ⓘ", async () => {
    const renderer = await render();

    expect(find(renderer, `staking-validator-info-${BRAVO.address}`)).toHaveLength(0);
    await press(renderer, `staking-validator-${BRAVO.address}`);
    expect(sheetMounted("staking-validator-native-sheet")).toBe(true);
    expect(sheetMounted("staking-write-native-sheet")).toBe(false);

    await press(renderer, "staking-validator-sheet-stake-action");
    await settle();
    // 互不相关的两张依次呈现：详情已离场，写 sheet 在场。
    expect(sheetMounted("staking-validator-native-sheet")).toBe(false);
    expect(writeBody(renderer).type).toBe("StakingDelegateSheet");
    expect(writeBody(renderer).props).toMatchObject({
      address: ME,
      mode: "stake",
      validator: BRAVO.address,
      bucket: "week",
    });
    await act(async () => renderer.unmount());
  });

  it("详情 sheet 底部 Stake / Unstake 预选该验证人；在该验证人无委托时 Unstake 置灰；下拉关详情不开写 sheet", async () => {
    const renderer = await render();

    await press(renderer, `staking-validator-${ALPHA.address}`);
    expect(disabled(renderer, "staking-validator-sheet-unstake-action")).toBe(false);
    await press(renderer, "staking-validator-sheet-unstake-action");
    await settle();
    expect(writeBody(renderer).props).toMatchObject({
      address: ME,
      mode: "unstake",
      validator: ALPHA.address,
      bucket: "week",
    });
    await dismissWriteSheet();

    await press(renderer, `staking-validator-${BRAVO.address}`);
    expect(disabled(renderer, "staking-validator-sheet-unstake-action")).toBe(true);
    await act(async () => nativeSheetFake.sheet("staking-validator-native-sheet").userDismiss());
    await settle();
    expect(sheetMounted("staking-write-native-sheet")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("零委托：Unstake 置灰（按稿），Transfer / Stake 仍可点", async () => {
    const renderer = await render({
      overview: query(
        overview({
          summary: {
            delegatedHype: "0",
            undelegatedHype: "3.5",
            pendingWithdrawalHype: "0",
            nPendingWithdrawals: 0,
          },
          delegations: [],
        }),
      ),
    });

    expect(disabled(renderer, "staking-open-unstake")).toBe(true);
    expect(disabled(renderer, "staking-open-stake")).toBe(false);
    expect(disabled(renderer, "staking-open-transfer")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("访客：任何写入口（三键 / 验证人行 / 详情两键）只拉登录 sheet", async () => {
    const renderer = await render({ address: undefined });

    for (const id of ["staking-open-transfer", "staking-open-unstake", "staking-open-stake"]) {
      expect(disabled(renderer, id)).toBe(false);
      await press(renderer, id);
    }
    await press(renderer, `staking-validator-${ALPHA.address}`);
    expect(disabled(renderer, "staking-validator-sheet-unstake-action")).toBe(false);
    await press(renderer, "staking-validator-sheet-stake-action");
    await settle();
    // 四个写入口都只经账户门请求登录，一个写 sheet 都不开。
    expect(accountGate.requestLogin).toHaveBeenCalledTimes(4);
    expect(sheetMounted("staking-write-native-sheet")).toBe(false);
    await act(async () => renderer.unmount());
  });
});

describe("Explore › Staking CSV 导出（SIGLA-1057）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.shareCsvFile.mockResolvedValue({ kind: "shared" });
  });

  it("Reward History：内容 = 包根 buildStakingRewardCsv（按当前排序，同 web），文件名同 web", async () => {
    const rewards = [reward(NOW - 2000, { amountHype: "0.5" }), reward(NOW - 1000)];
    const renderer = await render({ overview: query(overview({ rewards })) });
    await switchView(renderer, "rewards");
    expect(disabled(renderer, "staking-rewards-export")).toBe(false);
    await press(renderer, "staking-rewards-export");

    expect(mocks.shareCsvFile).toHaveBeenCalledExactlyOnceWith(
      buildStakingRewardCsv(sortStakingRewards(rewards, DEFAULT_REWARD_SORT), "en-US"),
      STAKING_REWARD_CSV_FILE_NAME,
    );
    await act(async () => renderer.unmount());
  });

  it("Action History：内容 = 包根 buildStakingActionCsv（validator 纯地址，同官方），文件名同 web", async () => {
    const actions = [
      action("0xstake", { validator: ALPHA.address }),
      action("0xpending", { kind: "withdrawal", withdrawalPhase: "initiated", timeMs: NOW - 3000 }),
    ];
    const renderer = await render({ overview: query(overview({ actions })) });
    await switchView(renderer, "actions");
    await press(renderer, "staking-actions-export");

    expect(mocks.shareCsvFile).toHaveBeenCalledExactlyOnceWith(
      buildStakingActionCsv(sortStakingActions(actions, DEFAULT_ACTION_SORT), "en-US"),
      STAKING_ACTION_CSV_FILE_NAME,
    );
    const [content] = mocks.shareCsvFile.mock.calls[0] as [string, string];
    expect(content).toContain(`,${ALPHA.address},`);
    await act(async () => renderer.unmount());
  });

  it("无数据（空集 / 访客）时入口置灰，点不出分享", async () => {
    let renderer = await render();
    await switchView(renderer, "rewards");
    expect(disabled(renderer, "staking-rewards-export")).toBe(true);
    await switchView(renderer, "actions");
    expect(disabled(renderer, "staking-actions-export")).toBe(true);
    await act(async () => renderer.unmount());

    renderer = await render({ address: undefined });
    await switchView(renderer, "rewards");
    expect(disabled(renderer, "staking-rewards-export")).toBe(true);
    await act(async () => renderer.unmount());
    expect(mocks.shareCsvFile).not.toHaveBeenCalled();
  });
});
