import { act, createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  bindVaultsPreferenceStorage,
  vaultsRuntimeSlot,
  type VaultDiscoveryItem,
  type VaultsPreferenceStorage,
} from "@sigla/vaults";
import {
  createTestVaultsRuntime,
  VAULT_FILTER_STORAGE_KEY,
  VAULT_RANGE_STORAGE_KEY,
  VAULT_SORT_STORAGE_KEY,
  type TestVaultsRuntime,
} from "@sigla/vaults/testing";

import { nativeSheetFake } from "../../../../ui/testing";
import { VaultTab } from "./VaultTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ME = "0x00000000000000000000000000000000000000aa";

const mocks = vi.hoisted(() => ({
  address: undefined as string | undefined,
  navigate: vi.fn(),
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
  // 带对象占位符的 descriptor（`msg({ message: \`${{ x }}\` })`）按 values 填回，断言看得到真实拼句。
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) => {
    if (typeof message === "string") return message;
    const template = message.message ?? message.id ?? "";
    return template.replace(/\{(\w+)\}/g, (_, key: string) => String(message.values?.[key] ?? ""));
  };
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: mocks.navigate }) }));
vi.mock("../../../../platform/auth/AuthGate", () => ({ useAuthedAddress: () => mocks.address }));
vi.mock("../../../../platform/navigation/screenDemandContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../../platform/navigation/TabBarSpacer", () => ({ TabBarSpacer: "TabBarSpacer" }));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    long: "long",
    short: "short",
    foreground: "foreground",
    text3: "text3",
  }),
}));
vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../ui/patterns/state-panel/StatePanel")),
  ...(await vi.importActual("../../../../ui/primitives/sort-control/SortControl")),
  ...(await vi.importActual("../../../../ui/trading/stat/Stat")),
  SkeletonList: (await import("../../../../ui/testing")).SkeletonListFake,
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
  ...(await vi.importActual<object>("../../../../ui/primitives/drop-button/DropButton")),
  ...(await vi.importActual<object>("../../../../ui/primitives/chip/Chip")),
  ...(await vi.importActual("../../../../ui/foundation/radius")),
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  Card: ({ children, ...rest }: { children?: ReactNode }) => createElement("Card", rest, children),
  ChoiceSheet: "ChoiceSheet",
  // 假 Menu：触发件原样渲染，选中由测试直接调 onSelect（真件两平台分支见 Menu.test）。
  Menu: ({ children, ...rest }: { children?: ReactNode }) => createElement("Menu", rest, children),
  Coin: "Coin",
  PullRefreshControl: "PullRefreshControl",
  SearchField: "SearchField",
  SheetHeader: "SheetHeader",
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children?: ReactNode }) =>
    createElement("SkeletonBlocks", null, children),
  Sparkline: "Sparkline",
  Tag: ({ children, ...rest }: { children?: ReactNode }) => createElement("Tag", rest, children),
  // 过滤 / 排序 sheet 走真 Sheet + 原生替身（`nativeSheetFake` autoSettle）：body 在列表子树里、读当下状态。
  ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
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

function vault(overrides: Partial<VaultDiscoveryItem> & { id: string }): VaultDiscoveryItem {
  return {
    name: `Vault ${overrides.id}`,
    symbol: "V",
    kind: "user",
    status: "open",
    leader: "0x1111111111111111111111111111111111111111",
    aprPct: "10",
    tvlUsd: "1000",
    yourDepositUsd: "0",
    ageDays: 30,
    description: "",
    snapshot: { month: ["1", "2"] },
    ...overrides,
  };
}

// mapper 按名称推导 kind：protocol vault 用 HLP 的名字。
const HLP = vault({
  id: "0xhlp",
  name: "Hyperliquidity Provider (HLP)",
  kind: "protocol",
  tvlUsd: "5000",
});
const ALPHA = vault({ id: "0xalpha", name: "Alpha", aprPct: "30", tvlUsd: "300", ageDays: 5 });
const BETA = vault({ id: "0xbeta", name: "Beta", aprPct: "-5", tvlUsd: "900", ageDays: 90 });
const MINE = vault({ id: "0xmine", name: "Mine", leader: ME, tvlUsd: "100" });
const DEPOSITED = vault({
  id: "0xdep",
  name: "Deposited One",
  yourDepositUsd: "250",
  tvlUsd: "200",
});
const CLOSED = vault({ id: "0xclosed", name: "Closed One", status: "closed", tvlUsd: "50" });

function memoryStorage(initial: Record<string, string> = {}): VaultsPreferenceStorage & {
  db: Map<string, string>;
} {
  const db = new Map(Object.entries(initial));
  return {
    db,
    getItem: (key) => db.get(key) ?? null,
    setItem: (key, value) => void db.set(key, value),
  };
}

function textContent(element: TestInstance): string {
  return element.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  const match = matches[0];
  if (matches.length !== 1 || match === undefined) {
    throw new Error(`Expected one testID ${testID}, received ${String(matches.length)}`);
  }
  return match;
}

let renderer: Root | undefined;
let harness: { readonly runtime: TestVaultsRuntime; readonly queryClient: QueryClient } | undefined;

/** 真 `useVaultDiscovery` 跑在 fake runtime 上；同一棵树重渲沿用同一 QueryClient / runtime。 */
function tree(): ReactElement {
  if (harness === undefined) throw new Error("render first");
  const { runtime, queryClient } = harness;
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(vaultsRuntimeSlot, runtime)]}>
        <VaultTab />
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** stats-data / 用户权益首拉是异步的：让它们落定。 */
async function settle(): Promise<void> {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

/** `vaults`：`undefined` = 首读未返回（loading）；`Error` = 首读失败。 */
async function render(vaults: readonly VaultDiscoveryItem[] | undefined | Error): Promise<Root> {
  const runtime = createTestVaultsRuntime({ discovery: vaults ?? "pending" });
  harness = {
    runtime,
    queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  };
  const root = createRoot({ textComponentTypes: ["Text", "Button", "Tag"] });
  await act(async () => root.render(tree()));
  await settle();
  renderer = root;
  return root;
}

function runtime(): TestVaultsRuntime {
  if (harness === undefined) throw new Error("render first");
  return harness.runtime;
}

function query(root: Root, testID: string): TestInstance[] {
  return root.container.queryAll((element) => element.props.testID === testID);
}

function text(root: Root, testID: string): string {
  return textContent(getByTestId(root.container, testID));
}

/** 列表里按顺序出现的 vault 行 id。 */
function rowIds(root: Root): string[] {
  return root.container
    .queryAll(
      (element) =>
        typeof element.props.testID === "string" &&
        /^vault-row-0x[a-z]+$/.test(element.props.testID),
    )
    .map((element) => String(element.props.testID).replace("vault-row-", ""));
}

async function press(root: Root, testID: string): Promise<void> {
  await act(async () => (getByTestId(root.container, testID).props.onPress as () => void)());
}

function sheetOpen(testID: string): boolean {
  return nativeSheetFake.sheet(testID).mounted;
}

/** 在场的排序选择 body（`ChoiceSheet` 替身节点）。 */
function sortChoice(root: Root): TestInstance {
  const [choice] = root.container.queryAll((node) => node.type === "ChoiceSheet");
  if (choice === undefined) throw new Error("sort sheet body not mounted");
  return choice;
}

async function selectChoice(root: Root, trigger: string, value: string): Promise<void> {
  await press(root, trigger);
  const choice = sortChoice(root);
  await act(async () => (choice.props.onSelect as (value: string) => void)(value));
}

async function search(root: Root, value: string): Promise<void> {
  await act(async () =>
    (getByTestId(root.container, "vault-search").props.onChangeText as (v: string) => void)(value),
  );
}

describe("VaultTab（SIGLA-1050）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.address = ME;
    bindVaultsPreferenceStorage(undefined);
  });
  afterEach(async () => {
    const root = renderer;
    renderer = undefined;
    if (root !== undefined) await act(async () => root.unmount());
  });

  describe("三态", () => {
    it("首读中出骨架，不出列表头", async () => {
      const root = await render(undefined);

      expect(query(root, "vaults-loading")).toHaveLength(1);
      expect(query(root, "vaults-tvl")).toHaveLength(0);
    });

    it("首读失败出错误面板，Retry 打中 refetch", async () => {
      const root = await render(new Error("stats-data unavailable"));
      const listVaultStats = vi.spyOn(runtime().stats, "listVaultStats");

      expect(text(root, "vaults-error")).toContain("Vault data unavailable");
      await press(root, "vaults-error-retry");
      expect(listVaultStats).toHaveBeenCalledTimes(1);
    });

    it("已有数据时后台重取失败不把列表换成错误页", async () => {
      const root = await render([HLP]);
      vi.spyOn(runtime().stats, "listVaultStats").mockRejectedValue(new Error("offline"));
      const control = getByTestId(root.container, "vaults-list").props
        .refreshControl as ReactElement<{ onRefresh: () => void }>;
      await act(async () => control.props.onRefresh());
      await settle();

      expect(query(root, "vaults-error")).toHaveLength(0);
      expect(rowIds(root)).toEqual(["0xhlp"]);
    });

    it("无 vault 或过滤后为空出空态", async () => {
      const root = await render([]);
      expect(text(root, "vaults-empty")).toBe("No vaults found");

      await act(async () => root.unmount());
      const filtered = await render([HLP]);
      await search(filtered, "zzz");
      expect(text(filtered, "vaults-empty")).toBe("No vaults found");
    });
  });

  it("TVL 汇总全部 vault（含 Closed 与被过滤掉的）", async () => {
    const root = await render([HLP, ALPHA, CLOSED]);

    expect(text(root, "vaults-tvl-value")).toBe("$5,350");
  });

  describe("过滤", () => {
    it("Leader 地址使用 ASCII 省略符，大小写不同的本人 master（含 Closed）显示 You", async () => {
      bindVaultsPreferenceStorage(
        memoryStorage({
          [VAULT_FILTER_STORAGE_KEY]: '["leading","others","closed"]',
        }),
      );
      const root = await render([ALPHA, { ...MINE, leader: ME.toUpperCase(), status: "closed" }]);
      expect(textContent(getByTestId(root.container, "vault-row-0xalpha"))).toContain(
        "0x1111...1111",
      );
      expect(textContent(getByTestId(root.container, "vault-row-0xmine"))).toContain("You ·");
      expect(textContent(root.container)).not.toContain("…");
    });

    it("排序和筛选冷启首帧恢复，重新挂载保持但不恢复搜索", async () => {
      const storage = memoryStorage({
        [VAULT_SORT_STORAGE_KEY]: '{"key":"age","direction":"asc"}',
        [VAULT_FILTER_STORAGE_KEY]: '["others"]',
      });
      bindVaultsPreferenceStorage(storage);
      const root = await render([ALPHA, BETA, MINE]);
      expect(text(root, "vault-filter-trigger")).toBe("Filter: Others");
      expect(text(root, "vault-sort-user-trigger")).toBe("Age");
      expect(rowIds(root)).not.toContain("0xmine");
      await selectChoice(root, "vault-sort-user-trigger", "apr");
      await search(root, "alpha");
      await act(async () => root.unmount());
      bindVaultsPreferenceStorage(storage);

      const remounted = await render([ALPHA, BETA, MINE]);
      expect(text(remounted, "vault-filter-trigger")).toBe("Filter: Others");
      expect(text(remounted, "vault-sort-user-trigger")).toBe("APR");
      expect(
        getByTestId(remounted.container, "vault-sort-user-direction").props.accessibilityLabel,
      ).toBe("Ascending");
      expect(getByTestId(remounted.container, "vault-search").props.value).toBe("");
    });

    it("默认 Leading / Deposited / Others，Closed 不显示", async () => {
      const root = await render([HLP, MINE, DEPOSITED, ALPHA, CLOSED]);

      expect(text(root, "vault-filter-trigger")).toBe("Filter: Leading, Deposited, Others");
      expect(rowIds(root)).not.toContain("0xclosed");
      expect(rowIds(root)).toEqual(expect.arrayContaining(["0xmine", "0xdep", "0xalpha"]));
    });

    it("sheet 内勾选即时生效，重新勾 Leading 摘要仍固定顺序；全取消显示 None", async () => {
      const root = await render([MINE, DEPOSITED, ALPHA, CLOSED]);
      await press(root, "vault-filter-trigger");
      expect(sheetOpen("vault-filter-native-sheet")).toBe(true);

      await press(root, "vault-filter-closed");
      expect(rowIds(root)).toContain("0xclosed");
      expect(text(root, "vault-filter-trigger")).toBe("Filter: Leading, Deposited, Others, Closed");
      expect(getByTestId(root.container, "vault-filter-closed").props.accessibilityState).toEqual({
        checked: true,
      });

      await press(root, "vault-filter-deposited");
      expect(rowIds(root)).not.toContain("0xdep");

      await press(root, "vault-filter-leading");
      await press(root, "vault-filter-leading");
      expect(text(root, "vault-filter-trigger")).toBe("Filter: Leading, Others, Closed");
      await press(root, "vault-filter-leading");
      await press(root, "vault-filter-others");
      await press(root, "vault-filter-closed");
      expect(text(root, "vault-filter-trigger")).toBe("Filter: None");
      expect(text(root, "vaults-empty")).toBe("No vaults found");

      await press(root, "vault-filter-done");
      expect(sheetOpen("vault-filter-native-sheet")).toBe(false);
      // 勾选即刻生效：收起不回滚。
      expect(text(root, "vault-filter-trigger")).toBe("Filter: None");
    });

    it("自己领投的 vault 标 Leader；有存款的行出 Your deposit", async () => {
      const root = await render([MINE, DEPOSITED]);

      expect(textContent(getByTestId(root.container, "vault-row-0xmine"))).toContain("Leader");
      expect(textContent(getByTestId(root.container, "vault-row-0xdep"))).not.toContain("Leader");
      expect(text(root, "vault-row-deposit-0xdep")).toBe("Your deposit $250.00");
      expect(query(root, "vault-row-deposit-0xmine")).toHaveLength(0);
    });

    it("访客无 Leading 分类：leader 是任何地址的 vault 都不标 Leader", async () => {
      mocks.address = undefined;
      const root = await render([MINE]);

      expect(textContent(getByTestId(root.container, "vault-row-0xmine"))).not.toContain("Leader");
    });

    it("closed vault 名称后出 Closed 标记，open vault 不出（SIGLA-1297）", async () => {
      const root = await render([ALPHA, CLOSED]);
      await press(root, "vault-filter-trigger");
      await press(root, "vault-filter-closed");
      await act(async () => nativeSheetFake.sheet("vault-filter-native-sheet").userDismiss());

      expect(textContent(getByTestId(root.container, "vault-row-0xclosed"))).toContain("Closed");
      expect(textContent(getByTestId(root.container, "vault-row-0xalpha"))).not.toContain("Closed");
    });
  });

  it("登录 / 换号不重置检索条件（同 web）", async () => {
    mocks.address = undefined;
    const root = await render([ALPHA, MINE]);
    await search(root, "mine");
    expect(rowIds(root)).toEqual(["0xmine"]);

    mocks.address = ME;
    await act(async () => root.render(tree()));
    await settle();

    expect(getByTestId(root.container, "vault-search").props.value).toBe("mine");
    expect(textContent(getByTestId(root.container, "vault-row-0xmine"))).toContain("Leader");
  });

  it("按名称 / leader / 地址搜索，大小写不敏感", async () => {
    const root = await render([HLP, ALPHA, MINE]);

    await search(root, "ALPHA");
    expect(rowIds(root)).toEqual(["0xalpha"]);
    await search(root, ME.slice(0, 12));
    expect(rowIds(root)).toEqual(["0xmine"]);
    await search(root, "0xhlp");
    expect(rowIds(root)).toEqual(["0xhlp"]);
  });

  describe("分区", () => {
    it("Protocol 在前、User 在后；某区无行则整段不出", async () => {
      const root = await render([ALPHA, HLP]);

      expect(query(root, "vault-section-protocol")).toHaveLength(1);
      expect(query(root, "vault-section-user")).toHaveLength(1);
      expect(rowIds(root)).toEqual(["0xhlp", "0xalpha"]);

      await search(root, "alpha");
      expect(query(root, "vault-section-protocol")).toHaveLength(0);
      expect(query(root, "vault-section-user")).toHaveLength(1);
    });

    it("User 区 Load more：每次多露一页、文案带剩余条数，检索条件一变回到第一页", async () => {
      const many = Array.from({ length: 25 }, (_, index) =>
        vault({ id: `0xu${String.fromCharCode(97 + index)}`, tvlUsd: String(1000 - index) }),
      );
      const root = await render(many);
      const loadMore = () => press(root, "vaults-load-more");

      expect(rowIds(root)).toHaveLength(10);
      expect(text(root, "vaults-user-count")).toBe("10 of 25 user vaults");
      expect(text(root, "vaults-load-more")).toBe("Load more · 15 remaining");
      await loadMore();
      expect(rowIds(root)).toHaveLength(20);
      expect(text(root, "vaults-load-more")).toBe("Load more · 5 remaining");
      await loadMore();
      expect(text(root, "vaults-user-count")).toBe("25 of 25 user vaults");
      expect(query(root, "vaults-load-more")).toHaveLength(0);

      await search(root, "vault");
      expect(rowIds(root)).toHaveLength(10);
    });
  });

  describe("排序", () => {
    it("默认 TVL 降序；换列从升序起，同列再选翻转（同 web 表头）", async () => {
      const root = await render([ALPHA, BETA, DEPOSITED]);

      expect(rowIds(root)).toEqual(["0xdep", "0xbeta", "0xalpha"]);
      expect(text(root, "vault-sort-user-trigger")).toBe("TVL");

      await selectChoice(root, "vault-sort-user-trigger", "apr");
      expect(rowIds(root)).toEqual(["0xdep", "0xbeta", "0xalpha"]);
      expect(text(root, "vault-sort-user-trigger")).toBe("APR");
      expect(sheetOpen("vault-sort-native-sheet")).toBe(false);

      await selectChoice(root, "vault-sort-user-trigger", "apr");
      expect(rowIds(root)).toEqual(["0xdep", "0xalpha", "0xbeta"]);
    });

    it("排序候选为 APR / TVL / Your Deposit / Age，两区共用一份排序态", async () => {
      const root = await render([HLP, ALPHA, BETA]);

      await press(root, "vault-sort-protocol-trigger");
      const options = sortChoice(root).props.options as ReadonlyArray<{
        value: string;
        label: string;
      }>;
      expect(options.map((option) => option.label)).toEqual(["APR", "TVL", "Your Deposit", "Age"]);

      await act(async () => (sortChoice(root).props.onSelect as (value: string) => void)("age"));
      expect(text(root, "vault-sort-user-trigger")).toBe("Age");
      expect(rowIds(root)).toEqual(["0xhlp", "0xalpha", "0xbeta"]);
    });

    it("点方向箭头同列翻转升降序，回到第一页", async () => {
      const root = await render([ALPHA, BETA, DEPOSITED]);

      await press(root, "vault-sort-user-direction");
      expect(rowIds(root)).toEqual(["0xdep", "0xalpha", "0xbeta"]);
      expect(text(root, "vault-sort-user-trigger")).toBe("TVL");
      await press(root, "vault-sort-user-direction");
      expect(rowIds(root)).toEqual(["0xdep", "0xbeta", "0xalpha"]);
    });

    it("Your Deposit 排序在正权益组内按存款额，零权益始终在后", async () => {
      const root = await render([ALPHA, DEPOSITED, { ...BETA, yourDepositUsd: "10" }]);

      await selectChoice(root, "vault-sort-user-trigger", "yourDeposit");
      expect(rowIds(root)).toEqual(["0xbeta", "0xdep", "0xalpha"]);
      await selectChoice(root, "vault-sort-user-trigger", "yourDeposit");
      expect(rowIds(root)).toEqual(["0xdep", "0xbeta", "0xalpha"]);
    });
  });

  describe("快照范围", () => {
    it("默认 30D；pull-down 菜单可选 24h / 7D / 30D / All-time，选中写入偏好 storage", async () => {
      const storage = memoryStorage();
      bindVaultsPreferenceStorage(storage);
      const root = await render([ALPHA]);

      expect(text(root, "vault-range-trigger")).toBe("30D");
      const menu = getByTestId(root.container, "vault-range-trigger");
      expect(menu.type).toBe("Menu");
      const options = menu.props.options as ReadonlyArray<{ value: string; label: string }>;
      expect(options.map((option) => option.label)).toEqual(["24h", "7D", "30D", "All-time"]);
      expect(menu.props.value).toBe("month");
      expect(menu.props.accessibilityLabel).toBe("Snapshot range: 30D");

      await act(async () => (menu.props.onSelect as (value: string) => void)("week"));
      expect(text(root, "vault-range-trigger")).toBe("7D");
      expect(storage.db.get(VAULT_RANGE_STORAGE_KEY)).toBe("week");
      // 不开 sheet：收起由 Menu 自己负责
      expect(nativeSheetFake.sheets().some((sheet) => sheet.mounted)).toBe(false);
    });

    it("重启后保持：storage 里的偏好在首帧生效；详情选 24h（day）回列表仍显示 24h（SIGLA-1296，列表详情同构）", async () => {
      bindVaultsPreferenceStorage(memoryStorage({ [VAULT_RANGE_STORAGE_KEY]: "allTime" }));
      const root = await render([ALPHA]);
      expect(text(root, "vault-range-trigger")).toBe("All-time");

      await act(async () => root.unmount());
      bindVaultsPreferenceStorage(memoryStorage({ [VAULT_RANGE_STORAGE_KEY]: "day" }));
      const fromDetail = await render([ALPHA]);
      expect(text(fromDetail, "vault-range-trigger")).toBe("24h");
    });

    it("sparkline 按所选 range 取对应序列，不拿别的 range 冒充（SIGLA-1295）", async () => {
      // week 上涨、month 下跌——故意相反，取错 range 时序列值与涨跌色都会露馅。
      const weekSeries = Array.from({ length: 8 }, (_, index) => String(index + 1));
      const monthSeries = Array.from({ length: 20 }, (_, index) => String(120 - index));
      bindVaultsPreferenceStorage(memoryStorage({ [VAULT_RANGE_STORAGE_KEY]: "week" }));
      const root = await render([
        vault({ id: "0xs", snapshot: { week: weekSeries, month: monthSeries } }),
      ]);

      const sparkline = root.container.queryAll((element) => element.type === "Sparkline")[0];
      expect(sparkline?.props.values).toEqual(weekSeries.map(Number));
      expect(sparkline?.props.color).toBe("long");
    });

    it("sparkline 涨跌色按所选 range 自己的首尾变化判断，不借用 vault 固定的 APR（SIGLA-1295）", async () => {
      // aprPct 固定为正（见 vault() 默认值），但该 range 自己的序列是下跌——sparkline 须显示跌色。
      bindVaultsPreferenceStorage(memoryStorage({ [VAULT_RANGE_STORAGE_KEY]: "allTime" }));
      const root = await render([
        vault({ id: "0xs", aprPct: "10", snapshot: { allTime: ["100", "50", "10"] } }),
      ]);

      const sparkline = root.container.queryAll((element) => element.type === "Sparkline")[0];
      expect(sparkline?.props.color).toBe("short");
    });

    it("range 缺档时 sparkline 画空占位，不回落到别的 range", async () => {
      bindVaultsPreferenceStorage(memoryStorage({ [VAULT_RANGE_STORAGE_KEY]: "week" }));
      const root = await render([vault({ id: "0xs", snapshot: { month: ["1", "2", "3"] } })]);

      expect(query(root, "vault-row-performance-empty-0xs")).toHaveLength(1);
      expect(root.container.queryAll((element) => element.type === "Sparkline")).toHaveLength(0);
    });
  });

  it("行显示 APR（涨跌色）· TVL 紧凑档，点行进 Vault 详情", async () => {
    const root = await render([BETA]);

    expect(text(root, "vault-row-apr-0xbeta")).toBe("-5.00%");
    expect(getByTestId(root.container, "vault-row-apr-0xbeta").props.className).toContain(
      "text-short",
    );
    expect(text(root, "vault-row-tvl-0xbeta")).toBe("$900.00");
    await press(root, "vault-row-0xbeta");
    expect(mocks.navigate).toHaveBeenCalledWith("/vault/0xbeta");
  });

  it("无 All / Protocol / User 分类，无 Create Vault 与 Export 入口", async () => {
    const root = await render([HLP, ALPHA]);
    const all = textContent(root.container);

    expect(root.container.queryAll((element) => element.type === "Chip")).toHaveLength(0);
    expect(all).not.toMatch(/Create Vault|Export/);
    expect(query(root, "vault-summary-deposits")).toHaveLength(0);
    expect(query(root, "vault-summary-available")).toHaveLength(0);
  });

  it("下拉刷新跟随 isRefetching，onRefresh 打中 refetch", async () => {
    const root = await render([HLP]);
    // 重取挂起：刷新指示保持转动。
    const listVaultStats = vi
      .spyOn(runtime().stats, "listVaultStats")
      .mockReturnValue(new Promise(() => undefined));
    const refreshControl = () =>
      getByTestId(root.container, "vaults-list").props.refreshControl as ReactElement<{
        refreshing: boolean;
        onRefresh: () => void;
      }>;

    expect(refreshControl().props.refreshing).toBe(false);
    await act(async () => refreshControl().props.onRefresh());
    expect(listVaultStats).toHaveBeenCalledTimes(1);
    // React Query 把 fetching 态通知排在 `setTimeout(0)`（notifyManager 默认调度），已在 onRefresh
    // 同步入队；async act 只冲微任务不等定时器。再排一个 0ms 定时器（同延时 FIFO，必在其后）冲掉它。
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(refreshControl().props.refreshing).toBe(true);
  });
});
