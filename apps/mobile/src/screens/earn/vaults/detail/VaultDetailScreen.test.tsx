// Vault 详情屏（SIGLA-1051）：断言与 web 逐项一致的信息项、视角切换、存取门禁与三态。
//
// 真 `useVaultDetail` / `useVaultPersonalPerformance` / `useVaultEquities` 跑在 fake vaults runtime 上（ADR-0323 §5）；
// 投影、落档、可存入判定、格式化与范围偏好 store 全走 `@sigla/vaults` 真身。存取 sheet 本体另见
// `VaultTransferSheet.test.tsx`，这里只证入口把对的 sheet 交给宿主。
import { act, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { setHideBalances } from "@sigla/trade-settings";
import {
  bindVaultsPreferenceStorage,
  vaultsRuntimeSlot,
  type VaultDepositorEquity,
  type VaultDetail,
} from "@sigla/vaults";
import { createTestVaultsRuntime } from "@sigla/vaults/testing";

import { TransDefaultComponent } from "../../../../platform/i18n/transDefaultComponent";
import {
  disabled,
  find,
  get,
  press,
  text,
  textContent,
} from "../../../../testing/sheetTestQueries";
import { nativeSheetFake } from "../../../../ui/testing";
import { VaultDetailScreen } from "./VaultDetailScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ADDRESS = "0x00000000000000000000000000000000000000aa";
const OTHER_ADDRESS = "0x00000000000000000000000000000000000000bb";
const VAULT = "0x00000000000000000000000000000000000000bb";

type Branch =
  | { readonly kind: "pending" }
  | { readonly kind: "guest"; readonly reason: "unauthenticated" }
  | { readonly kind: "authed"; readonly address: string };

const mocks = vi.hoisted(() => ({
  branch: { kind: "guest", reason: "unauthenticated" } as Branch,
  /** 详情读：`data` undefined + isLoading = 首读挂起；isError = 首读失败；null = not found。 */
  detail: {} as { data?: VaultDetail | null; isLoading: boolean; isError: boolean },
  /** 个人业绩读：有入场存款 = 有个人曲线；`none` = 无个人数据；`pending` = 读取中。 */
  personal: "deposited" as "deposited" | "none" | "pending",
  equities: undefined as readonly VaultDepositorEquity[] | undefined,
  /** fake runtime 读口的取数记录（首读 + 重取都计）。 */
  readDetail: vi.fn(),
  readLedger: vi.fn(),
  readEquities: vi.fn(),
  navigate: vi.fn(),
  push: vi.fn(),
  setStringAsync: vi.fn((_value: string) => Promise.resolve(true)),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-clipboard", () => ({
  setStringAsync: (value: string) => mocks.setStringAsync(value),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mocks.navigate, push: mocks.push }),
}));
// 底部账户活动九视图自带取数与卡片，单测见 vault-account/VaultAccountSection.test.tsx；本屏只证它被挂上。
vi.mock("./vault-account/VaultAccountSection", () => ({
  VaultAccountSection: "VaultAccountSection",
}));
// 登录入口走账户门的公开契约（ADR-0233，SIGLA-1909）：这里只验「点了 = 请求登录」。
const accountGate = vi.hoisted(() => ({
  requestLogin: vi.fn(() => Promise.resolve({ status: "cancelled" as const })),
}));
vi.mock("../../../../platform/trading-write-intent/accountGate", () => ({
  useAccountGate: () => ({ requestLogin: accountGate.requestLogin, requestTradingAccess: vi.fn() }),
}));
vi.mock("./VaultTransferSheet", () => ({ VaultTransferSheet: "VaultTransferSheet" }));
vi.mock("../../../../platform/auth/AuthGate", () => ({ useAuthGateBranch: () => mocks.branch }));
vi.mock("../../../../platform/navigation/screenDemandContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", long: "long", short: "short", text3: "neutral" }),
}));
vi.mock("../../../../ui", async () => {
  const passthrough = (type: string) => {
    function Passthrough({ children, ...rest }: { children?: ReactNode }) {
      return createElement(type, rest, children);
    }
    return Passthrough;
  };
  return {
    Icon: "Ionicons",
    Screen: "Screen",
    // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
    ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
      "../../../../ui/foundation/toneClass",
    )),
    ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
      "../../../../ui/trading/signed-text/SignedText",
    )),
    ...(await vi.importActual("../../../../ui/patterns/bottom-action-bar/BottomActionBar")),
    ...(await vi.importActual("../../../../ui/patterns/state-panel/StatePanel")),
    ...(await vi.importActual("../../../../ui/trading/stat/Stat")),
    ...(await vi.importActual("../../../../ui/patterns/degraded-notice/DegradedNotice")),
    useCopy: (
      await vi.importActual<typeof import("../../../../ui")>(
        "../../../../ui/infra/use-copy/useCopy",
      )
    ).useCopy,
    AreaCurve: "AreaCurve",
    Button: passthrough("Button"),
    Card: passthrough("Card"),
    Chip: passthrough("Chip"),
    Coin: "Coin",
    // 分段 / 线 tab 替身：每档一个可点节点（`${testID}-${value}`），点了走真 onChange。
    Segmented: ({
      options,
      onChange,
      testID,
    }: {
      options: { value: string; label: string }[];
      onChange: (value: string) => void;
      testID: string;
    }) =>
      createElement(
        "Segmented",
        { testID },
        options.map((option) =>
          createElement(
            "Pressable",
            {
              key: option.value,
              testID: `${testID}-${option.value}`,
              onPress: () => onChange(option.value),
            },
            option.label,
          ),
        ),
      ),
    LineTabs: ({
      options,
      onChange,
      testID,
    }: {
      options: { value: string; label: string }[];
      onChange: (value: string) => void;
      testID: string;
    }) =>
      createElement(
        "LineTabs",
        { testID },
        options.map((option) =>
          createElement(
            "Pressable",
            {
              key: option.value,
              testID: `${testID}-${option.value}`,
              onPress: () => onChange(option.value),
            },
            option.label,
          ),
        ),
      ),
    PullRefreshControl: "PullRefreshControl",
    Row: ({ label, value, ...rest }: { label: ReactNode; value: ReactNode; testID?: string }) =>
      createElement("Row", rest, label, ":", value),
    Skeleton: "Skeleton",
    SkeletonBlocks: passthrough("SkeletonBlocks"),
    Tag: passthrough("Tag"),
    // 存取 sheet 走真 Sheet + 原生替身（`nativeSheetFake` autoSettle）；body 是替身节点，断言交出的主体。
    ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
  };
});

function snapshot(range: "day" | "week" | "month" | "allTime", value: string[], pnl: string[]) {
  return {
    range,
    accountValueHistory: value.map((v, i) => ({ timestamp: i, value: v })),
    pnlHistory: pnl.map((v, i) => ({ timestamp: i, value: v })),
    volumeUsd: "2500000",
  };
}

function vault(overrides: Partial<VaultDetail> = {}): VaultDetail {
  // 真 mapper：详情 TVL = allTime 账户价值末点；摆 `tvlUsd` 即摆这一点（null = 无 allTime 历史）。
  const tvlUsd = overrides.tvlUsd === undefined ? "1250000" : overrides.tvlUsd;
  return {
    id: VAULT,
    name: "Alpha Vault",
    symbol: "AV",
    kind: "user",
    status: "open",
    leader: "0x0000000000000000000000000000000000000001",
    description: "Delta-neutral basis",
    aprPct: "12.5",
    tvlUsd: "1250000",
    // 真 mapper：已存款时取 followerState 的权益。
    yourDepositUsd: "50",
    ageDays: 30,
    snapshot: {},
    portfolio: [
      snapshot("month", ["1000", "1100"], ["0", "-100"]),
      tvlUsd === null
        ? snapshot("allTime", [], [])
        : snapshot("allTime", ["500", tvlUsd], ["0", "700"]),
    ],
    followerState: {
      user: ADDRESS,
      vaultEquityUsd: "50",
      pnlUsd: "10",
      allTimePnlUsd: "12",
      daysFollowing: 3,
      vaultEntryTime: 0,
      lockupUntil: 0,
    },
    followers: [],
    leaderFractionPct: "5",
    leaderCommissionPct: "10",
    maxDistributableUsd: "300000",
    maxWithdrawableUsd: "200000",
    allowDeposits: true,
    alwaysCloseOnWithdraw: false,
    relationship: "normal",
    parentVaultAddress: null,
    componentVaultAddresses: [],
    ...overrides,
  };
}

/**
 * 跟投者入场存款（`followerState.vaultEntryTime` 同刻）：个人曲线由 vault 月度快照与 followerState 权益反推
 *（Modified Dietz，见 vaults 内核 `deriveVaultPersonalPerformance`）。月度 vault 收益 −10%、当前权益 50 ⇒
 * 入场时约 55.56、个人 PnL 约 −5.56。
 */
const ENTRY_DEPOSIT = {
  kind: "deposit",
  time: 0,
  hash: "0xentry",
  vaultAddress: VAULT as Address,
  amountUsd: "55.56",
} as const;

const EQUITY: VaultDepositorEquity = {
  vaultAddress: VAULT,
  equityUsd: "50",
  lockedUntilTimestamp: 0,
};

let queryClient = new QueryClient();
let runtime = createTestVaultsRuntime();

/** 按当前 mocks 摆一份 fake vaults runtime（读口包一层记录取数次数）。 */
function createRuntime() {
  const { data, isLoading, isError } = mocks.detail;
  // stats-data（TVL / age）与详情同源摆：TVL 缺失 = stats 无此 vault（SIGLA-991）。
  const stats =
    data === undefined || data === null || data.tvlUsd === null || data.ageDays === null
      ? []
      : [
          {
            id: data.id,
            name: data.name,
            symbol: data.symbol,
            kind: data.kind,
            status: data.status,
            leader: data.leader,
            aprPct: data.aprPct,
            tvlUsd: data.tvlUsd,
            yourDepositUsd: "0",
            ageDays: data.ageDays,
            description: data.description,
            snapshot: data.snapshot,
          },
        ];
  const next = createTestVaultsRuntime({
    discovery: stats,
    details:
      data === undefined
        ? isError
          ? new Error("vault detail unavailable")
          : isLoading
            ? "pending"
            : []
        : data === null
          ? []
          : [data],
    equities: mocks.equities ?? [],
    ledgerHistory: mocks.personal === "deposited" ? [ENTRY_DEPOSIT] : [],
  });
  const { getVaultDetails, getVaultLedgerHistory, getUserVaultEquities } = next.info;
  next.info.getVaultDetails = (...args) => {
    mocks.readDetail();
    return getVaultDetails.apply(next.info, args);
  };
  next.info.getVaultLedgerHistory = (...args) => {
    mocks.readLedger();
    return mocks.personal === "pending"
      ? new Promise(() => undefined)
      : getVaultLedgerHistory.apply(next.info, args);
  };
  next.info.getUserVaultEquities = (...args) => {
    mocks.readEquities();
    return getUserVaultEquities.apply(next.info, args);
  };
  return next;
}

/** 同一棵树重渲沿用同一 QueryClient / runtime（换号等场景）。 */
function tree(): ReactElement {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(vaultsRuntimeSlot, runtime)]}>
        <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
          <VaultDetailScreen id={VAULT} />
        </I18nProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 首读是异步的：让它们落定。 */
async function settle(): Promise<void> {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

async function render(): Promise<Root> {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  runtime = createRuntime();
  const renderer = createRoot({
    textComponentTypes: ["Text", "Button", "Row", "Tag", "Pressable", "Chip"],
  });
  await act(async () => renderer.render(tree()));
  await settle();
  return renderer;
}

/** 在场的存取 sheet body（替身节点）；不在场 ⇒ undefined。 */
function transferBody(renderer: Root): TestInstance | undefined {
  return renderer.container.queryAll((node) => node.type === "VaultTransferSheet")[0];
}

describe("Vault 详情屏（SIGLA-1051）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    i18n.load("en-US", {});
    i18n.activate("en-US");
    bindVaultsPreferenceStorage(undefined);
    mocks.branch = { kind: "authed", address: ADDRESS };
    mocks.detail = { data: vault(), isLoading: false, isError: false };
    mocks.personal = "deposited";
    mocks.equities = [EQUITY];
    setHideBalances(false);
  });

  describe("三态", () => {
    it("首读中 → 骨架", async () => {
      mocks.detail = { data: undefined, isLoading: true, isError: false };
      const renderer = await render();

      expect(find(renderer, "vault-detail-loading")).toHaveLength(1);
      expect(find(renderer, "vault-action-bar")).toHaveLength(0);
      await act(async () => renderer.unmount());
    });

    it("读失败 → error + Retry，Retry 打中 detail refetch", async () => {
      mocks.detail = { data: undefined, isLoading: false, isError: true };
      const renderer = await render();

      expect(textContent(get(renderer, "vault-detail-error"))).toContain("Vault data unavailable");
      mocks.readDetail.mockClear();
      await press(renderer, "vault-detail-error-retry");
      await settle();
      expect(mocks.readDetail).toHaveBeenCalledTimes(1);
      await act(async () => renderer.unmount());
    });

    it("读回 null → not-found，无 Retry", async () => {
      mocks.detail = { data: null, isLoading: false, isError: false };
      const renderer = await render();

      expect(textContent(get(renderer, "vault-detail-not-found"))).toContain("Vault not found");
      expect(find(renderer, "vault-detail-not-found-retry")).toHaveLength(0);
      await act(async () => renderer.unmount());
    });
  });

  describe("信息项与 web 逐项一致", () => {
    it("child头部TVL有值、APR为-且无User Vault，Led by整行返回parent", async () => {
      mocks.detail = {
        data: vault({
          relationship: "child",
          parentVaultAddress: ADDRESS,
          leader: ADDRESS,
          tvlUsd: "2000000",
        }),
        isLoading: false,
        isError: false,
      };
      const renderer = await render();
      expect(text(renderer, "vault-stat-tvl-value")).toBe("$2.00M");
      expect(text(renderer, "vault-stat-apr-value")).toBe("-");
      expect(
        renderer.container.queryAll((element) => element.type === "Tag").map(textContent),
      ).not.toContain("User Vault");
      const parent = get(renderer, "vault-detail-parent");
      expect(parent.props.accessibilityRole).toBe("link");
      expect(parent.props.accessibilityLabel).toBe(ADDRESS);
      await press(renderer, "vault-detail-parent");
      expect(mocks.navigate).toHaveBeenCalledWith(`/vault/${ADDRESS}`);
      await act(async () => renderer.unmount());
    });

    it("非 child 的 Led by 地址点开该 leader 的交易员页（SIGLA-2103）", async () => {
      const leader = "0x0000000000000000000000000000000000000001";
      mocks.detail = { data: vault({ leader }), isLoading: false, isError: false };
      const renderer = await render();
      const link = get(renderer, "vault-detail-leader");

      expect(link.props.accessibilityRole).toBe("link");
      expect(link.props.accessibilityLabel).toBe(leader);
      await press(renderer, "vault-detail-leader");
      expect(mocks.push).toHaveBeenCalledWith({
        pathname: "/traders/[address]",
        params: { address: leader },
      });
      expect(mocks.navigate).not.toHaveBeenCalled();
      await act(async () => renderer.unmount());
    });

    it("leader 不是合法地址时 Led by 只是文案，不冒充链接", async () => {
      mocks.detail = {
        data: vault({ leader: "protocol-vault" }),
        isLoading: false,
        isError: false,
      };
      const renderer = await render();

      expect(find(renderer, "vault-detail-leader")).toHaveLength(0);
      expect(text(renderer, "vault-detail-leader-caption")).toContain("Led by");
      expect(mocks.push).not.toHaveBeenCalled();
      await act(async () => renderer.unmount());
    });

    it("parent About 显示七个缩址，整行可点且导航到对应 component vault", async () => {
      const components: VaultDetail["componentVaultAddresses"] = [
        "0x0000000000000000000000000000000000000011",
        "0x0000000000000000000000000000000000000012",
        "0x0000000000000000000000000000000000000013",
        "0x0000000000000000000000000000000000000014",
        "0x0000000000000000000000000000000000000015",
        "0x0000000000000000000000000000000000000016",
        "0x0000000000000000000000000000000000000017",
      ];
      mocks.detail = {
        data: vault({ componentVaultAddresses: components }),
        isLoading: false,
        isError: false,
      };
      const renderer = await render();
      expect(textContent(get(renderer, "vault-about"))).toContain(
        "This vault uses the following vaults as component strategies:",
      );
      const links = get(renderer, "vault-about").queryAll(
        (element) => element.props.accessibilityRole === "link",
      );
      expect(links).toHaveLength(7);
      for (const address of components) {
        const row = get(renderer, `vault-component-${address}`);
        expect(row.props.accessibilityLabel).toBe(address);
        expect(textContent(row)).toBe(`0x0000…${address.slice(-4)}`);
        await press(renderer, `vault-component-${address}`);
        expect(mocks.navigate).toHaveBeenLastCalledWith(`/vault/${address}`);
      }
      await act(async () => renderer.unmount());
    });

    it("normal About 空数组不显示组件，description 地址保持纯文本", async () => {
      mocks.detail = {
        data: vault({ description: `Strategy at ${VAULT}` }),
        isLoading: false,
        isError: false,
      };
      const renderer = await render();
      expect(textContent(get(renderer, "vault-about"))).toContain(`Strategy at ${VAULT}`);
      expect(textContent(get(renderer, "vault-about"))).not.toContain(
        "This vault uses the following vaults as component strategies:",
      );
      expect(
        get(renderer, "vault-about").queryAll(
          (element) => element.props.accessibilityRole === "link",
        ),
      ).toHaveLength(0);
      expect(mocks.navigate).not.toHaveBeenCalled();
      await act(async () => renderer.unmount());
    });

    it("区块次序：身份头 → 统计格 → 信息卡 → 图表 → activity", async () => {
      const renderer = await render();
      const order = renderer.container
        .queryAll(
          (element) =>
            element.props.testID === "vault-detail-leader-caption" ||
            element.props.testID === "vault-stat-tvl" ||
            element.props.testID === "vault-info" ||
            element.props.testID === "vault-hero-chart" ||
            element.type === "VaultAccountSection",
        )
        .map((element) => (element.props.testID as string | undefined) ?? "activity");
      expect(order).toEqual([
        "vault-detail-leader-caption",
        "vault-stat-tvl",
        "vault-info",
        "vault-hero-chart",
        "activity",
      ]);
      await act(async () => renderer.unmount());
    });

    it("2×2 统计格：TVL / Past Month Return / Your Deposits / All-time Earned", async () => {
      const renderer = await render();

      expect(text(renderer, "vault-detail-leader-caption")).toBe("Led by 0x0000…0001 · 30d old");
      expect(text(renderer, "vault-stat-tvl-value")).toBe("$1.25M");
      expect(text(renderer, "vault-stat-apr-value")).toBe("12.50%");
      expect(text(renderer, "vault-stat-deposits-value")).toBe("$50.00");
      expect(text(renderer, "vault-stat-earned-value")).toBe("+$12.00");
      await act(async () => renderer.unmount());
    });

    it("统计格：无持仓 Your Deposits / All-time Earned 印 —；Hide balances 打码（SIGLA-1281）", async () => {
      mocks.equities = [];
      const empty = await render();
      expect(text(empty, "vault-stat-deposits-value")).toBe("—");
      expect(text(empty, "vault-stat-earned-value")).toBe("—");
      await act(async () => empty.unmount());

      mocks.equities = [EQUITY];
      setHideBalances(true);
      const masked = await render();
      expect(text(masked, "vault-stat-deposits-value")).toBe("••••••");
      expect(text(masked, "vault-stat-earned-value")).toBe("••••••");
      await act(async () => masked.unmount());
    });

    it("stats-data 无数据（tvl / age 为 null）→ TVL 印 --、身份头不带 age，不伪装成零（SIGLA-991）", async () => {
      mocks.detail = {
        data: vault({ tvlUsd: null, ageDays: null }),
        isLoading: false,
        isError: false,
      };
      const renderer = await render();

      expect(text(renderer, "vault-stat-tvl-value")).toBe("--");
      expect(text(renderer, "vault-detail-leader-caption")).toBe("Led by 0x0000…0001");
      await act(async () => renderer.unmount());
    });

    it("leader 关存入 → Vault Details 页 Capacity Closed", async () => {
      mocks.detail = { data: vault({ allowDeposits: false }), isLoading: false, isError: false };
      const renderer = await render();

      await press(renderer, "vault-info-tabs-details");
      expect(text(renderer, "vault-details-row-capacity")).toContain("Closed");
      await act(async () => renderer.unmount());
    });

    it("Your Performance：有持仓出五项；无持仓印 em dash（持仓判据是 vault equities）；原 Your Position 卡已拆", async () => {
      const renderer = await render();
      expect(find(renderer, "vault-position")).toHaveLength(0);
      await press(renderer, "vault-info-tabs-personal");
      expect(text(renderer, "vault-personal-row-equity")).toContain("$50.00");
      expect(text(renderer, "vault-personal-row-pnl")).toContain("+$10.00");
      expect(text(renderer, "vault-personal-row-deposited")).toContain("$50.00");
      expect(text(renderer, "vault-personal-row-all-time-pnl")).toContain("+$12.00");
      // vaultEntryTime 0 → 全档计入，同 vault 回撤口径：10%。
      expect(text(renderer, "vault-personal-row-max-drawdown")).toContain("10.00%");
      await act(async () => renderer.unmount());

      mocks.equities = [];
      const empty = await render();
      await press(empty, "vault-info-tabs-personal");
      expect(text(empty, "vault-personal-row-equity")).toContain("—");
      expect(text(empty, "vault-personal-row-all-time-pnl")).toContain("—");
      expect(text(empty, "vault-personal-row-max-drawdown")).toContain("—");
      await act(async () => empty.unmount());
    });

    it("Your Performance：Hide balances 开时全打码、关闭恢复真值（SIGLA-1281）", async () => {
      setHideBalances(true);
      const masked = await render();
      await press(masked, "vault-info-tabs-personal");
      expect(text(masked, "vault-personal-row-equity")).toContain("••••••");
      expect(text(masked, "vault-personal-row-pnl")).toContain("••••••");
      expect(text(masked, "vault-personal-row-deposited")).toContain("••••••");
      expect(text(masked, "vault-personal-row-all-time-pnl")).toContain("••••••");
      expect(text(masked, "vault-personal-row-max-drawdown")).toContain("••••••");
      await act(async () => masked.unmount());

      setHideBalances(false);
      const shown = await render();
      await press(shown, "vault-info-tabs-personal");
      expect(text(shown, "vault-personal-row-equity")).toContain("$50.00");
      expect(text(shown, "vault-personal-row-pnl")).toContain("+$10.00");
      await act(async () => shown.unmount());
    });

    it("Your Performance：Hide balances 开但无持仓仍印 —（没数据 ≠ 藏起来）", async () => {
      mocks.equities = [];
      setHideBalances(true);
      const renderer = await render();
      await press(renderer, "vault-info-tabs-personal");
      expect(text(renderer, "vault-personal-row-equity")).toContain("—");
      expect(text(renderer, "vault-personal-row-all-time-pnl")).toContain("—");
      await act(async () => renderer.unmount());
    });

    it("信息卡四页：About / Vault Performance / Your Performance / Vault Details", async () => {
      const renderer = await render();
      expect(
        ["about", "performance", "personal", "details"].map(
          (tab) => find(renderer, `vault-info-tabs-${tab}`).length,
        ),
      ).toEqual([1, 1, 1, 1]);
      expect(textContent(get(renderer, "vault-about"))).toContain("Delta-neutral basis");

      await press(renderer, "vault-info-tabs-performance");
      // 偏好默认 30D（month）。
      expect(text(renderer, "vault-performance-row-pnl")).toContain("$-100.00");
      expect(text(renderer, "vault-performance-row-apr")).toContain("12.50%");
      expect(text(renderer, "vault-performance-row-volume")).toContain("$2.50M");
      expect(text(renderer, "vault-performance-row-profit-share")).toContain("10.00%");

      await press(renderer, "vault-info-tabs-details");
      expect(text(renderer, "vault-details-row-leader")).toContain("0x0000…0001");
      expect(text(renderer, "vault-details-row-commission")).toContain("10.00%");
      expect(text(renderer, "vault-details-row-fraction")).toContain("5.00%");
      expect(text(renderer, "vault-details-row-capacity")).toContain("Open");
      expect(text(renderer, "vault-details-row-depositors")).toContain("0");
      expect(text(renderer, "vault-details-row-max-distributable")).toContain("$300.00K");
      expect(text(renderer, "vault-details-row-max-withdrawable")).toContain("$200.00K");
      expect(textContent(get(renderer, "vault-details-copy-address"))).toContain("0x0000…00bb");
      await act(async () => renderer.unmount());
    });

    it("Max Drawdown 可见（读 domain 投影）；无快照档位印 --", async () => {
      const renderer = await render();
      await press(renderer, "vault-info-tabs-performance");
      // 峰值 PnL 0 @ 账户价值 1000，之后 PnL −100 → (0 − (−100)) / 1000 = 10%。
      expect(text(renderer, "vault-performance-row-max-drawdown")).toContain("10.00%");
      await act(async () => renderer.unmount());

      mocks.detail = {
        data: vault({ portfolio: [snapshot("month", [], [])] }),
        isLoading: false,
        isError: false,
      };
      const noMonth = await render();
      await press(noMonth, "vault-info-tabs-performance");
      expect(text(noMonth, "vault-performance-row-max-drawdown")).toContain("--");
      await act(async () => noMonth.unmount());
    });

    it("Profit Share 点标签就地展开说明，再点收起", async () => {
      const renderer = await render();
      await press(renderer, "vault-info-tabs-performance");
      expect(find(renderer, "vault-performance-profit-share-note")).toHaveLength(0);
      const row = get(renderer, "vault-performance-row-profit-share");
      await act(async () => (row.props as { onLabelPress: () => void }).onLabelPress());
      expect(text(renderer, "vault-performance-profit-share-note")).toContain(
        "Share of profits paid to the vault leader.",
      );
      await act(async () => (row.props as { onLabelPress: () => void }).onLabelPress());
      expect(find(renderer, "vault-performance-profit-share-note")).toHaveLength(0);
      await act(async () => renderer.unmount());
    });

    it("About 的 leader 旁复制按钮写入完整 leader 地址", async () => {
      const renderer = await render();
      await press(renderer, "vault-about-copy-leader");
      expect(mocks.setStringAsync).toHaveBeenCalledWith(
        "0x0000000000000000000000000000000000000001",
      );
      await act(async () => renderer.unmount());
    });

    it("底部账户活动九视图区挂上并注入本 vault", async () => {
      const renderer = await render();
      const sections = renderer.container.queryAll(
        (element) => element.type === "VaultAccountSection",
      );

      expect(sections).toHaveLength(1);
      expect((sections[0]?.props as { detail: VaultDetail }).detail.id).toBe(VAULT);
      await act(async () => renderer.unmount());
    });
  });

  describe("图表视角切换", () => {
    it("Vault × PnL → Value：headline 换账户价值，pnl 落副行", async () => {
      const renderer = await render();
      expect(text(renderer, "vault-performance-headline")).toBe("$-100.00");
      expect(find(renderer, "vault-performance-pnl")).toHaveLength(0);

      await press(renderer, "vault-chart-metric-value");
      expect(text(renderer, "vault-performance-headline")).toBe("$1.10K");
      expect(text(renderer, "vault-performance-pnl")).toBe("$-100.00");
      await act(async () => renderer.unmount());
    });

    it("Your Performance：读个人 portfolio，带 All-time / Unrealized PnL；无个人数据走空态", async () => {
      const renderer = await render();
      await press(renderer, "vault-chart-scope-personal");

      // 月度 vault 收益 −10%、当前权益 50 ⇒ 个人 PnL −5.56（见 ENTRY_DEPOSIT 注）。
      expect(text(renderer, "vault-performance-headline")).toBe("$-5.56");
      expect(textContent(get(renderer, "vault-personal-summary"))).toContain(
        "All-time PnL: +$12.00",
      );
      expect(textContent(get(renderer, "vault-personal-summary"))).toContain(
        "Unrealized PnL: +$10.00",
      );
      await act(async () => renderer.unmount());

      mocks.personal = "none";
      const empty = await render();
      await press(empty, "vault-chart-scope-personal");
      expect(text(empty, "vault-performance-headline")).toBe("N/A");
      expect(find(empty, "vault-personal-performance-empty")).toHaveLength(1);
      await act(async () => empty.unmount());
    });

    it("个人 performance 读取中 → 图区骨架", async () => {
      mocks.personal = "pending";
      const renderer = await render();
      await press(renderer, "vault-chart-scope-personal");

      expect(find(renderer, "vault-personal-performance-loading")).toHaveLength(1);
      expect(find(renderer, "vault-personal-summary")).toHaveLength(0);
      await act(async () => renderer.unmount());
    });

    it("范围切换写共用偏好；无数据的档位置灰", async () => {
      const renderer = await render();
      expect(disabled(renderer, "vault-detail-range-day")).toBe(true);
      expect(disabled(renderer, "vault-detail-range-week")).toBe(true);

      await press(renderer, "vault-detail-range-allTime");
      expect(text(renderer, "vault-performance-headline")).toBe("+$700.00");
      await act(async () => renderer.unmount());

      // 偏好是列表与详情共用的 store：重开详情仍落在 All。
      const reopened = await render();
      expect(text(reopened, "vault-performance-headline")).toBe("+$700.00");
      await act(async () => reopened.unmount());
    });
  });

  describe("存取门禁", () => {
    it("访客：两键都可点，只拉起登录 sheet", async () => {
      mocks.branch = { kind: "guest", reason: "unauthenticated" };
      mocks.equities = undefined;
      const renderer = await render();

      expect(disabled(renderer, "vault-deposit")).toBe(false);
      expect(disabled(renderer, "vault-withdraw")).toBe(false);
      accountGate.requestLogin.mockClear();
      await press(renderer, "vault-withdraw");
      await press(renderer, "vault-deposit");
      expect(accountGate.requestLogin).toHaveBeenCalledTimes(2);
      expect(transferBody(renderer)).toBeUndefined();
      await act(async () => renderer.unmount());
    });

    it("已登录：Deposit / Withdraw 打开绑定当前地址的存取 sheet", async () => {
      const renderer = await render();

      await press(renderer, "vault-deposit");
      expect(transferBody(renderer)?.props).toMatchObject({
        vaultId: VAULT,
        mode: "deposit",
        address: ADDRESS,
      });
      // 提交成功由 body 请持有者收起。
      await act(async () => (transferBody(renderer)?.props.onClose as () => void)());
      expect(nativeSheetFake.sheet("vault-transfer-native-sheet").mounted).toBe(false);

      await press(renderer, "vault-withdraw");
      expect(transferBody(renderer)?.props).toMatchObject({ mode: "withdraw", address: ADDRESS });
      await act(async () => renderer.unmount());
    });

    it("存取 sheet 开着时换号：按取消收起，不在新账户上继续旧会话", async () => {
      const renderer = await render();
      await press(renderer, "vault-deposit");
      expect(transferBody(renderer)).toBeDefined();

      mocks.branch = { kind: "authed", address: OTHER_ADDRESS };
      await act(async () => renderer.render(tree()));
      // 换号 ⇒ 详情按新身份重读：等它落定再看 sheet。
      await settle();

      expect(nativeSheetFake.sheet("vault-transfer-native-sheet").mounted).toBe(false);
      expect(transferBody(renderer)).toBeUndefined();
      await act(async () => renderer.unmount());
    });

    it("已登录：无持仓 Withdraw 置灰；vault 不收存入 Deposit 置灰", async () => {
      mocks.equities = [];
      mocks.detail = { data: vault({ status: "closed" }), isLoading: false, isError: false };
      const renderer = await render();

      expect(disabled(renderer, "vault-withdraw")).toBe(true);
      expect(disabled(renderer, "vault-deposit")).toBe(true);
      await act(async () => renderer.unmount());
    });

    it("身份未定：两键都不开门", async () => {
      mocks.branch = { kind: "pending" };
      const renderer = await render();

      expect(disabled(renderer, "vault-withdraw")).toBe(true);
      expect(disabled(renderer, "vault-deposit")).toBe(true);
      await act(async () => renderer.unmount());
    });
  });

  it("下拉刷新：refreshing 跟随 detail isRefetching，onRefresh 刷 detail / 个人 performance / equities", async () => {
    const renderer = await render();
    const [control] = renderer.container.queryAll((element) => element.type === "ScrollView");
    const refresh = (
      control?.props as {
        refreshControl: ReactElement<{ refreshing: boolean; onRefresh: () => void }>;
      }
    ).refreshControl;

    expect(refresh.props.refreshing).toBe(false);
    mocks.readDetail.mockClear();
    mocks.readLedger.mockClear();
    mocks.readEquities.mockClear();
    await act(async () => refresh.props.onRefresh());
    await settle();
    expect(mocks.readDetail).toHaveBeenCalledTimes(1);
    // 个人业绩一次重取 = 跟投者 + vault 两条账本。
    expect(mocks.readLedger).toHaveBeenCalledTimes(2);
    expect(mocks.readEquities).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
});
