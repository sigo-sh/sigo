// vault 详情底部 Account State（SIGLA-989）的外部行为证据：9 tab 顺序 / 默认 Positions / 计数与卡片同源 /
// 只读（不给任何写入口）/ 筛选落到真实 portfolio 投影 / 按 tab 取数 / 失败不伪装成空表。
// 真 vault 读 hook 跑在 fake vaults runtime 上（ADR-0323 §5：按地址摆账户快照 / 活动行），Vault Account State
// 投影、perps 读模型、portfolio 行投影全走真件；perps 市场元数据 / mark 价走真 hook + fake perps runtime。
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot, type AssetCtx } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import {
  vaultsRuntimeSlot,
  type VaultDetail,
  type VaultFollowerState,
  type VaultOpenOrder,
} from "@sigla/vaults";
import {
  createTestVaultsRuntime,
  type TestVaultsRuntime,
  type TestVaultsRuntimeOptions,
} from "@sigla/vaults/testing";

import { VAULT_ACCOUNT_PAGE_SIZE } from "./vaultAccountLists";
import { VaultAccountSection } from "./VaultAccountSection";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const VAULT = "0x00000000000000000000000000000000000000a1" as Address;
const COMPONENT = "0x00000000000000000000000000000000000000b2" as Address;

vi.mock("react-native", () => ({
  Linking: { openURL: vi.fn() },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(/\{(\w+)\}/g, (_match, key: string) =>
          String(message.values?.[key] ?? ""),
        );
  return {
    Trans: ({ children }: { children?: ReactNode }) => children,
    useLingui: () => ({ _: translate, i18n: { locale: "en-US", _: translate } }),
  };
});
vi.mock("../../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ mutedForeground: "mutedForeground", text3: "text3" }),
}));
vi.mock("../../../../../ui", async () => ({
  ...(await vi.importActual("../../../../../ui/primitives/button/Button")),
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../../ui/foundation/toneClass")>(
    "../../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../../ui/trading/signed-text/SignedText")>(
    "../../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../../ui/primitives/row/Row")),
  ...(await vi.importActual("../../../../../ui/patterns/degraded-notice/DegradedNotice")),
  ...(await vi.importActual("../../../../../ui/primitives/grid-cell/GridCell")),
  ...(await vi.importActual("../../../../../ui/primitives/card-button/CardButton")),
  Coin: "Coin",
  LineTabs: "LineTabs",
  Segmented: "Segmented",
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children?: ReactNode }) => children,
  // 历史表首帧（HTTP 未落定）出骨架列表：真 hook 跑 fake runtime，首渲必经 loading 态。
  SkeletonList: "SkeletonList",
  skeletonSlotKeys: (prefix: string, count: number) =>
    Array.from({ length: count }, (_value, index) => `${prefix}-${String(index)}`),
  Tag: "Tag",
}));
vi.mock("../../../../../platform/account-activity/ActivityFilterBar", () => ({
  ActivityFilterBar: "ActivityFilterBar",
}));
// 交易页挂单 / TWAP 卡的只读形态有各自的单测（OrderCardDisplay / TwapCard），这里只证没给写入口。
vi.mock("../../../../trade/positions/OrderCard", () => ({ OrderCard: "OrderCard" }));
vi.mock("../../../../trade/positions/TwapCard", () => ({ TwapCard: "TwapCard" }));

const POSITION_COUNT = VAULT_ACCOUNT_PAGE_SIZE + 5;
const COINS = Array.from({ length: POSITION_COUNT }, (_value, index) => `C${String(index)}`);
/** 每币 mark = 110（逐 coin activeAssetCtx 首帧）。 */
const MARK_CTX: AssetCtx = {
  dayNtlVlm: "0",
  funding: "0",
  openInterest: "0",
  prevDayPx: "110",
  markPx: "110",
  midPx: null,
  oraclePx: "110",
  premium: null,
};

function createPerpsRuntime() {
  return createTestPerpsRuntime({
    markets: COINS.map((coin) => ({ coin, szDecimals: 2 })),
    assetCtxs: Object.fromEntries(COINS.map((coin) => [coin, MARK_CTX])),
  });
}

/** 各币一条持仓腿（偶数多、奇数空；快照仓位价值随 index 递增），全落在 vault 自身地址上。 */
function positionLeg(coin: string, index: number) {
  return {
    coin,
    signedSize: index % 2 === 0 ? "1" : "-1",
    entryPrice: "100",
    positionValue: String(index + 1),
    leverage: 20,
    marginMode: "cross" as const,
    liquidationPrice: null,
    marginUsed: "5",
    cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
  };
}

/** Parent Vault（自身 + Component Vault）：投影按快照仓位价值降序 ⇒ C24 打头，合并行强平价恒 null。 */
const SNAPSHOTS: NonNullable<TestVaultsRuntimeOptions["accountSnapshots"]> = [
  {
    address: VAULT,
    perp: { accountValue: "81210154.11", positions: COINS.map(positionLeg) },
    spot: [{ coin: "PURR", token: 1, total: "10", hold: "4", entryNtl: "0" }],
  },
  { address: COMPONENT, perp: { accountValue: "0", positions: [] }, spot: [] },
];

const OPEN_ORDER: VaultOpenOrder = {
  address: COMPONENT,
  oid: 42,
  coin: "C0",
  side: "buy",
  limitPx: "99",
  sz: "1",
  origSz: "1",
  timestamp: 1_770_000_000_000,
  reduceOnly: false,
  orderType: "Limit",
  triggerCondition: "N/A",
  triggerPx: "0.0",
  tif: "Gtc",
  isPositionTpsl: false,
  attachedTpslLegs: [],
};

const FOLLOWER: VaultFollowerState = {
  user: "0x00000000000000000000000000000000000000cc",
  vaultEquityUsd: "100",
  pnlUsd: "1",
  allTimePnlUsd: "2",
  daysFollowing: 3,
  vaultEntryTime: 0,
  lockupUntil: 0,
};

const DETAIL = {
  id: VAULT,
  componentVaultAddresses: [COMPONENT],
  followers: [FOLLOWER],
} as unknown as VaultDetail;

let runtime: TestVaultsRuntime;

function seedReads(activity: TestVaultsRuntimeOptions["activity"] = {}) {
  runtime = createTestVaultsRuntime({
    accountSnapshots: SNAPSHOTS,
    // HL 截断了 component 的挂单帧 ⇒ 计数印 `+`。
    activity: {
      openOrders: { [COMPONENT]: { orders: [OPEN_ORDER], isTruncated: true } },
      ...activity,
    },
  });
}

/** HTTP 首帧 / WS 首帧是异步的：让它们落定。 */
async function settle() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

async function renderSection() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(vaultsRuntimeSlot, runtime),
            bindRuntime(perpsRuntimeSlot, createPerpsRuntime()),
          ]}
        >
          <VaultAccountSection detail={DETAIL} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 市场元数据（React Query）与 mark 帧（rAF 合帧）各要一拍。
  await settle();
  await settle();
  return renderer;
}

function tabs(container: TestInstance): {
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
} {
  const lineTabs = container.queryAll((element) => element.type === "LineTabs")[0];
  if (lineTabs === undefined) throw new Error("Missing LineTabs");
  return lineTabs.props as ReturnType<typeof tabs>;
}

async function switchTab(container: TestInstance, value: string) {
  await act(async () => tabs(container).onChange(value));
}

function byTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

function text(element: TestInstance): string {
  return element.children
    .map((child) => (typeof child === "string" ? child : text(child)))
    .join("");
}

function positionCoins(container: TestInstance): string[] {
  return container
    .queryAll(
      (element) =>
        typeof element.props.testID === "string" &&
        /^vault-position-C\d+$/.test(element.props.testID as string),
    )
    .map((element) => String(element.props.testID).replace("vault-position-", ""));
}

describe("VaultAccountSection（SIGLA-989）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedReads();
  });

  it("9 个 tab 按官方顺序、默认 Positions；计数与卡片同源（挂单被 HL 截断印 +）", async () => {
    const renderer = await renderSection();
    const { value, options } = tabs(renderer.container);

    expect(value).toBe("positions");
    expect(options.map((option) => option.label)).toEqual([
      "Balances (2)",
      `Positions (${String(POSITION_COUNT)})`,
      "Open Orders (1+)",
      "TWAP (0)",
      "Trade History",
      "Funding History",
      "Order History",
      "Deposits and Withdrawals",
      "Depositors (1)",
    ]);
    await act(async () => renderer.unmount());
  });

  it("Positions：保持 vaults 给的缺省顺序（仓位价值降序）、先渲一批，Show more 追加剩余；Parent Vault 强平价印 N/A", async () => {
    const renderer = await renderSection();

    expect(positionCoins(renderer.container)).toHaveLength(VAULT_ACCOUNT_PAGE_SIZE);
    expect(positionCoins(renderer.container)[0]).toBe(`C${String(POSITION_COUNT - 1)}`);
    // 仓位价值最小的 C0 落在第二批
    expect(byTestId(renderer.container, "vault-position-liq-C0")).toHaveLength(0);
    const more = byTestId(renderer.container, "vault-positions-list-more")[0];
    expect(more && text(more)).toBe("Show more (5)");
    await act(async () => (more?.props as { onPress: () => void }).onPress());

    expect(positionCoins(renderer.container)).toHaveLength(POSITION_COUNT);
    const liq = byTestId(renderer.container, "vault-position-liq-C0")[0];
    expect(liq && text(liq)).toContain("N/A");
    await act(async () => renderer.unmount());
  });

  it("Positions 的 Side 筛选走真实投影：tab 计数随之变，卡片只剩空头", async () => {
    const renderer = await renderSection();
    const bar = renderer.container.queryAll((element) => element.type === "ActivityFilterBar")[0];
    expect(bar?.props.table).toBe("positions");
    // 稿：Positions 方向筛选 All / Long / Short 平铺。
    expect(bar?.props.flatSide).toBe(true);
    await act(async () =>
      (bar?.props as { onChange: (patch: object) => void }).onChange({ side: "sell" }),
    );

    const shorts = Math.floor(POSITION_COUNT / 2);
    expect(tabs(renderer.container).options[1]?.label).toBe(`Positions (${String(shorts)})`);
    expect(positionCoins(renderer.container).every((coin) => Number(coin.slice(1)) % 2 === 1)).toBe(
      true,
    );
    await act(async () => renderer.unmount());
  });

  it("只读：挂单卡不给撤单 / 改单 / 切市场入口，整区没有任何写动作按钮", async () => {
    const renderer = await renderSection();
    await switchTab(renderer.container, "openOrders");
    const card = renderer.container.queryAll((element) => element.type === "OrderCard")[0];

    expect(card?.props.onCancel).toBeUndefined();
    expect(card?.props.onEdit).toBeUndefined();
    expect(card?.props.onSelectMarket).toBeUndefined();
    const labels = renderer.container
      .queryAll((element) => element.type === "Pressable")
      .map((element) => text(element));
    for (const write of ["Close", "Cancel", "Reverse", "TP/SL", "Terminate", "Close All"]) {
      expect(labels).not.toContain(write);
    }
    await act(async () => renderer.unmount());
  });

  it("历史表按 tab 取数：Trade History 打开才 enabled，Aggregate 默认开（同官方 vault 页）", async () => {
    const readFills = vi.spyOn(runtime.accountActivity, "readFills");
    const renderer = await renderSection();
    expect(readFills).not.toHaveBeenCalled();
    await switchTab(renderer.container, "tradeHistory");
    await settle();

    expect(readFills).toHaveBeenLastCalledWith([VAULT, COMPONENT], true);
    expect(byTestId(renderer.container, "vault-trades-empty")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("Balances：USDC (Perps) 在前（Σ accountValue），其后 spot 资产，可用额 = total − hold", async () => {
    const renderer = await renderSection();
    await switchTab(renderer.container, "balances");
    const list = byTestId(renderer.container, "vault-balances-list")[0];
    const content = list ? text(list) : "";

    expect(content).toContain("USDC (Perps)");
    expect(content).toContain("81,210,154.11 USDC");
    expect(content).toContain("PURR");
    expect(content).toContain("6 PURR");
    expect(content.indexOf("USDC (Perps)")).toBeLessThan(content.indexOf("PURR"));
    await act(async () => renderer.unmount());
  });

  it("Depositors tab 出存款人卡", async () => {
    const renderer = await renderSection();
    await switchTab(renderer.container, "depositors");

    expect(byTestId(renderer.container, "vault-depositors-list")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("任一读失败：顶部错误条 + Retry 只重取失败的那几张，不伪装成空表", async () => {
    seedReads({ ledgerUpdates: new Error("ledger unavailable") });
    const readLedgerUpdates = vi.spyOn(runtime.accountActivity, "readLedgerUpdates");
    const readAccountState = vi.spyOn(runtime.accountState, "read");
    const renderer = await renderSection();
    await switchTab(renderer.container, "ledger");
    await settle();
    expect(readLedgerUpdates).toHaveBeenCalledTimes(1);
    const retry = byTestId(renderer.container, "vault-account-error-retry")[0];
    await act(async () => (retry?.props as { onPress: () => void }).onPress());
    await settle();

    expect(readLedgerUpdates).toHaveBeenCalledTimes(2);
    expect(readAccountState).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
});
