import { act, createElement, Fragment, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type Root } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bindLeaderboardPreferenceStorage,
  leaderboardRuntimeSlot,
  type LeaderboardPerformance,
  type LeaderboardPreferenceStorage,
  type LeaderboardWindow,
} from "@sigla/leaderboard";
import {
  createTestLeaderboardRuntime,
  LEADERBOARD_ORDERING_STORAGE_KEY,
  LeaderboardRow,
  type TestLeaderboardRuntime,
} from "@sigla/leaderboard/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { type Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { find, get, textContent } from "../../testing/sheetTestQueries";
import { nativeSheetFake } from "../../ui/testing";
import { LeaderboardTab } from "./LeaderboardTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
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
vi.mock("../../platform/navigation/TabBarSpacer", () => ({ TabBarSpacer: "TabBarSpacer" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "foreground", text3: "text3" }),
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/foundation/fixedColors")),
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../ui/foundation/toneClass")>(
    "../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../ui/trading/signed-text/SignedText")>(
    "../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../ui/patterns/state-panel/StatePanel")),
  ...(await vi.importActual("../../ui/primitives/sort-control/SortControl")),
  SkeletonList: (await import("../../ui/testing")).SkeletonListFake,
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
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  ChoiceSheet: "ChoiceSheet",
  SearchField: "SearchField",
  Segmented: "Segmented",
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children?: ReactNode }) =>
    createElement("SkeletonBlocks", null, children),
  // 排序 sheet 走真 Sheet + 原生替身（`nativeSheetFake` autoSettle）：验呈现 / 选中即收 / 取消不改值的接线。
  ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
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

type Perf = readonly [pnl: string, roi: string, volume: string];

function address(suffix: string): Address {
  return `0x${suffix.padStart(40, "0")}` as Address;
}

function trader(
  suffix: string,
  accountValue: string,
  windows: Partial<Record<LeaderboardWindow, Perf>> & { allTime: Perf },
  sourceIndex = 0,
): LeaderboardRow {
  const perf = ([pnl, roi, volume]: Perf): LeaderboardPerformance => ({
    pnl: new BigNumber(pnl),
    roi: new BigNumber(roi),
    volume: new BigNumber(volume),
  });
  return new LeaderboardRow({
    sourceIndex,
    address: address(suffix),
    displayName: null,
    accountValue: new BigNumber(accountValue),
    performances: {
      day: perf(windows.day ?? windows.allTime),
      week: perf(windows.week ?? windows.allTime),
      month: perf(windows.month ?? windows.allTime),
      allTime: perf(windows.allTime),
    },
  });
}

// allTime PNL：A > B > C；24h PNL：C > A > B；Account Value：B > C > A。
const A = trader("a1", "100", { allTime: ["300", "0.5", "1000"], day: ["20", "0.1", "10"] }, 0);
const B = trader("b2", "900", { allTime: ["200", "-0.25", "2000"], day: ["-5", "-0.01", "5"] }, 1);
const C = trader("c3", "500", { allTime: ["-50", "-0.1", "3000"], day: ["40", "0.2", "30"] }, 2);

function memoryStorage(initial: Record<string, string> = {}): LeaderboardPreferenceStorage & {
  db: Map<string, string>;
} {
  const db = new Map(Object.entries(initial));
  return {
    db,
    getItem: (key) => db.get(key) ?? null,
    setItem: (key, value) => void db.set(key, value),
  };
}

let renderer: Root | undefined;
/** 最近一次 render 的 fake leaderboard runtime（断言 Retry 真的重取）。 */
let runtime: TestLeaderboardRuntime;

/**
 * 真 `useLeaderboard` 跑在 fake leaderboard runtime 上：排名 / 搜索 / 窗口投影 / 排序偏好 / 格式化全走真身。
 * `rows` 不给 = 首读永远在路上；`isError` = 榜单读失败。
 */
async function render(
  rows: readonly LeaderboardRow[] | undefined,
  state: Partial<{ isError: boolean }> = {},
): Promise<Root> {
  runtime = createTestLeaderboardRuntime(
    state.isError === true ? { error: new Error("Leaderboard data is unavailable") } : { rows },
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot({ textComponentTypes: ["Text", "Button"] });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(leaderboardRuntimeSlot, runtime),
          ]}
        >
          <LeaderboardTab />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 榜单读口 Promise 落定 + React Query 的 setTimeout(0) 批量通知各让一拍。
  for (let tick = 0; tick < 2; tick += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  renderer = root;
  return root;
}

function text(root: Root, testID: string): string {
  return textContent(get(root, testID));
}

/** 列表里按顺序出现的交易者行地址后缀。 */
function rowSuffixes(root: Root): string[] {
  return root.container
    .queryAll(
      (element) =>
        typeof element.props.testID === "string" &&
        /^leaderboard-row-0x[0-9a-f]{40}$/.test(element.props.testID),
    )
    .map((element) => String(element.props.testID).replace(/^leaderboard-row-0x0*/, ""));
}

function rankOf(root: Root, row: LeaderboardRow): string {
  return text(root, `leaderboard-rank-${row.address}`);
}

async function press(root: Root, testID: string): Promise<void> {
  await act(async () => (get(root, testID).props.onPress as () => void)());
}

async function setWindow(root: Root, window: LeaderboardWindow): Promise<void> {
  await act(async () =>
    (get(root, "leaderboard-window").props.onChange as (v: string) => void)(window),
  );
}

async function search(root: Root, value: string): Promise<void> {
  await act(async () =>
    (get(root, "leaderboard-search").props.onChangeText as (v: string) => void)(value),
  );
}

function sortSheetOpen(): boolean {
  return nativeSheetFake.sheet("leaderboard-sort-native-sheet").mounted;
}

async function chooseSort(root: Root, key: string): Promise<void> {
  await press(root, "leaderboard-sort-trigger");
  expect(sortSheetOpen()).toBe(true);
  const [choice] = root.container.queryAll((node) => node.type === "ChoiceSheet");
  await act(async () => (choice?.props.onSelect as (value: string) => void)(key));
}

describe("LeaderboardTab（SIGLA-1056）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bindLeaderboardPreferenceStorage(undefined);
  });
  afterEach(async () => {
    const root = renderer;
    renderer = undefined;
    if (root !== undefined) await act(async () => root.unmount());
  });

  describe("状态", () => {
    it("首读中出骨架，列头常驻且四个排序键仍可选；页脚排除规则与 ROI 公式照常在", async () => {
      const root = await render(undefined);

      expect(find(root, "leaderboard-loading")).toHaveLength(1);
      expect(find(root, "leaderboard-sort-trigger")).toHaveLength(1);
      expect(find(root, "leaderboard-sort-direction")).toHaveLength(1);
      expect(text(root, "leaderboard-footnote")).toContain(
        "ROI = PNL / max(100, starting account value + maximum net deposits)",
      );
    });

    it("首读失败出错误面板，Retry 重取；访客无需登录（读 hook 不收地址）", async () => {
      const root = await render(undefined, { isError: true });

      expect(find(root, "leaderboard-loading")).toHaveLength(0);
      expect(text(root, "leaderboard-error")).toContain("Leaderboard data unavailable");
      await press(root, "leaderboard-error-retry");
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      // 首读 + Retry 各一次；读口只收网络，不收地址（访客可读）。
      expect(runtime.statsCalls).toEqual(["testnet", "testnet"]);
    });

    it("就绪：无偏好默认 30D · PNL 降序，Rank / 金额 / ROI / Volume 按包根格式化", async () => {
      bindLeaderboardPreferenceStorage(memoryStorage());
      const root = await render([C, B, A]);

      expect(rowSuffixes(root)).toEqual(["a1", "b2", "c3"]);
      expect(rankOf(root, A)).toBe("1");
      expect(text(root, `leaderboard-pnl-${A.address}`)).toBe("$300.00");
      expect(text(root, `leaderboard-roi-${B.address}`)).toBe("-25.00%");
      expect(text(root, `leaderboard-volume-${C.address}`)).toBe("Vol $3,000.00");
      expect(text(root, "leaderboard-sort-trigger")).toBe("PNL (30D)");
      expect(text(root, "leaderboard-count")).toBe("3 of 3");
    });
  });

  it("消费 context 符号投影，PNL/ROI 正负零的颜色保持", async () => {
    const zero = trader("d4", "100", { allTime: ["-0", "0", "10"] }, 3);
    const root = await render([A, B, C, zero]);
    expect(get(root, `leaderboard-pnl-${A.address}`).props.className).toContain("text-long");
    expect(get(root, `leaderboard-roi-${B.address}`).props.className).toContain("text-short");
    expect(get(root, `leaderboard-pnl-${C.address}`).props.className).toContain("text-short");
    for (const metric of ["pnl", "roi"]) {
      const classes = get(root, `leaderboard-${metric}-${zero.address}`).props.className;
      // 零走 neutral（SIGLA-1605 中性一种口径：text-text-3）
      expect(classes).toContain("text-text-3");
      expect(classes).not.toContain("text-long");
      expect(classes).not.toContain("text-short");
    }
  });

  it("预置窗口偏好后首屏为 7D，切窗后重启保持新偏好", async () => {
    const storage = memoryStorage({ "sigla.leaderboard.window.v1": "week" });
    bindLeaderboardPreferenceStorage(storage);
    const first = await render([A, B, C]);
    expect(text(first, "leaderboard-sort-trigger")).toBe("PNL (7D)");

    await setWindow(first, "day");
    await act(async () => first.unmount());
    renderer = undefined;
    bindLeaderboardPreferenceStorage(memoryStorage(Object.fromEntries(storage.db)));
    const restarted = await render([A, B, C]);
    expect(text(restarted, "leaderboard-sort-trigger")).toBe("PNL (24h)");
  });

  it("窗口：切 24h 按该窗口 PNL 重排并重算 Rank，列头带窗口后缀", async () => {
    const root = await render([A, B, C]);

    await setWindow(root, "day");

    expect(rowSuffixes(root)).toEqual(["c3", "a1", "b2"]);
    expect(rankOf(root, C)).toBe("1");
    expect(text(root, `leaderboard-pnl-${B.address}`)).toBe("-$5.00");
    expect(text(root, "leaderboard-sort-trigger")).toBe("PNL (24h)");
  });

  describe("搜索", () => {
    it("按地址前缀过滤，命中行保留全局 Rank", async () => {
      const root = await render([A, B, C]);

      await search(root, address("b2").slice(0, 41));

      expect(rowSuffixes(root)).toEqual(["b2"]);
      expect(rankOf(root, B)).toBe("2");
      expect(text(root, "leaderboard-count")).toBe("1 of 1");
    });

    it("无命中出空态，不出条数", async () => {
      const root = await render([A, B, C]);

      await search(root, "0xffff");

      expect(text(root, "leaderboard-empty")).toBe("No traders found");
      expect(find(root, "leaderboard-count")).toHaveLength(0);
    });
  });

  describe("排序", () => {
    it("换列从升序起（同 web 列头），箭头翻转升降；选择落盘", async () => {
      const storage = memoryStorage();
      bindLeaderboardPreferenceStorage(storage);
      const root = await render([A, B, C]);

      await chooseSort(root, "accountValue");
      expect(sortSheetOpen()).toBe(false);
      expect(rowSuffixes(root)).toEqual(["a1", "c3", "b2"]);
      // Rank 恒为完整集合的降序位置，升序只改展示顺序。
      expect(rankOf(root, A)).toBe("3");
      expect(text(root, "leaderboard-sort-trigger")).toBe("Account Value");
      expect(get(root, "leaderboard-sort-direction").props.accessibilityLabel).toBe("Ascending");

      await press(root, "leaderboard-sort-direction");
      expect(rowSuffixes(root)).toEqual(["b2", "c3", "a1"]);
      expect(JSON.parse(storage.db.get(LEADERBOARD_ORDERING_STORAGE_KEY) ?? "null")).toMatchObject({
        key: "accountValue",
        direction: "desc",
      });
    });

    it("在 sheet 里重选当前列只关 sheet，不翻转方向", async () => {
      const root = await render([A, B, C]);

      await chooseSort(root, "pnl");

      expect(sortSheetOpen()).toBe(false);
      expect(rowSuffixes(root)).toEqual(["a1", "b2", "c3"]);
    });

    it("下拉 / 遮罩关掉排序 sheet 按取消处理：排序不变，可再次打开", async () => {
      const root = await render([A, B, C]);

      await press(root, "leaderboard-sort-trigger");
      await act(async () => nativeSheetFake.sheet("leaderboard-sort-native-sheet").userDismiss());

      expect(sortSheetOpen()).toBe(false);
      expect(rowSuffixes(root)).toEqual(["a1", "b2", "c3"]);
      await press(root, "leaderboard-sort-trigger");
      expect(sortSheetOpen()).toBe(true);
    });

    it("重启后保持：持久化的排序偏好在新会话里直接生效", async () => {
      const storage = memoryStorage();
      bindLeaderboardPreferenceStorage(storage);
      const first = await render([A, B, C]);
      await chooseSort(first, "volume");
      await act(async () => first.unmount());
      renderer = undefined;

      // 模拟重启：同一份持久数据重新注入（store 的会话态被清空）。
      bindLeaderboardPreferenceStorage(memoryStorage(Object.fromEntries(storage.db)));
      const root = await render([A, B, C]);

      expect(text(root, "leaderboard-sort-trigger")).toBe("Volume (30D)");
      expect(rowSuffixes(root)).toEqual(["a1", "b2", "c3"]);
    });
  });

  it("点行打开该地址的交易员页（SIGLA-2103），不再外链 explorer", async () => {
    const root = await render([A, B, C]);

    await press(root, `leaderboard-row-${B.address}`);

    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/traders/[address]",
      params: { address: B.address },
    });
  });

  it("Load more：首屏露 20 行，点按再露一页、文案带剩余条数；搜索 / 窗口 / 排序回到第一页", async () => {
    const many = Array.from({ length: 45 }, (_, index) =>
      trader(`f${index.toString(16)}`, "100", { allTime: [String(1000 - index), "0", "0"] }, index),
    );
    const root = await render(many);
    const reachEnd = () => press(root, "leaderboard-load-more");

    expect(rowSuffixes(root)).toHaveLength(20);
    expect(text(root, "leaderboard-count")).toBe("20 of 45");
    expect(text(root, "leaderboard-load-more")).toBe("Load more · 25 remaining");
    await reachEnd();
    expect(rowSuffixes(root)).toHaveLength(40);
    expect(text(root, "leaderboard-load-more")).toBe("Load more · 5 remaining");
    await reachEnd();
    expect(text(root, "leaderboard-count")).toBe("45 of 45");
    expect(
      root.container.queryAll((element) => element.props.testID === "leaderboard-load-more"),
    ).toHaveLength(0);

    await setWindow(root, "week");
    expect(rowSuffixes(root)).toHaveLength(20);
    await reachEnd();
    await search(root, "0x");
    expect(rowSuffixes(root)).toHaveLength(20);
    await reachEnd();
    await press(root, "leaderboard-sort-direction");
    expect(rowSuffixes(root)).toHaveLength(20);
  });

  it("前三名出奖牌底，第四名起为普通数字", async () => {
    const four = [A, B, C, trader("d4", "1", { allTime: ["-100", "0", "0"] }, 3)];
    const root = await render(four);
    const badgeOf = (row: LeaderboardRow) =>
      get(root, `leaderboard-rank-${row.address}`).queryAll(
        (element) =>
          element.type === "View" &&
          typeof (element.props.style as { backgroundColor?: string } | undefined)
            ?.backgroundColor === "string",
      );

    expect(badgeOf(A)).toHaveLength(1);
    expect(badgeOf(C)).toHaveLength(1);
    expect(badgeOf(four[3] as LeaderboardRow)).toHaveLength(0);
  });
});
