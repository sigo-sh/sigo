// Fees 屏（SIGLA-788）的证据。判据：
//   ① ready：Perps / Spot 切换换的是同一份读里的两套生效费率（4 位百分比），14D Volume 与单日行走同一份投影；
//   ② loading：费率与 14D Volume 出骨架，行位出 14 行骨架，不印 `—` / `$0`；
//   ③ error：费率印 —、14D Volume 印 Unavailable，行位出 Retry 且点了真的调 retry；
//   ④ 行列表经 `src/ui` 的 FlashList 单门（不是 `.map()`），脚注恒在；
//   ⑤ 隐私：hide balances 时 14D Volume 与自己的 Maker / Taker 遮罩，费率与全交易所量不遮。
import { act, type ReactNode } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type DailyUserVolumeHistory } from "@sigla/perps";
import { projectUserFeeTiers } from "@sigla/perps/testing";
import { setHideBalances } from "@sigla/trade-settings";

import type { VolumeHistoryRead } from "../useVolumeHistoryRead";
import { FeesView } from "./FeesScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Segmented 的 iOS 分支（SwiftUI Picker）不在本测试范围：走 Android JS 件，原生模块给空替身
vi.mock("@expo/ui/swift-ui", () => ({}));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("@lingui/react", () => {
  const translate = (d: { message?: string } | string) =>
    typeof d === "string" ? d : (d.message ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../platform/theme/useThemeColors", () => ({ useThemeColors: () => ({}) }));
vi.mock("../../../platform/auth/AuthGate", () => ({ AuthGate: () => null }));
vi.mock("../../settings/account/setup/SetupWalletSheet", () => ({ SetupWalletSheet: () => null }));
vi.mock("../../../ui/primitives/card/Card", () => ({
  Card: ({ children, ...rest }: { children: ReactNode }) => (
    <view-card {...rest}>{children}</view-card>
  ),
}));
// FlashList 假件：全量挂载 data、渲染 Header / Empty / Footer，容器 testID 原样落在元素上（判「走了单门」）。
vi.mock("../../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  const { Button } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/button/Button",
  );
  const { Segmented } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/segmented/Segmented",
  );
  const { Skeleton } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/skeleton/Skeleton",
  );
  const { skeletonSlotKeys } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/skeleton/skeletonSlotKeys",
  );
  return {
    // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
    ...(await vi.importActual<typeof import("../../../ui/foundation/toneClass")>(
      "../../../ui/foundation/toneClass",
    )),
    ...(await vi.importActual<typeof import("../../../ui/trading/signed-text/SignedText")>(
      "../../../ui/trading/signed-text/SignedText",
    )),
    ...(await vi.importActual("../../../ui/primitives/divider/Divider")),
    ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
    SkeletonList: (await import("../../../ui/testing")).SkeletonListFake,
    ...(await vi.importActual("../../../ui/primitives/row/Row")),
    ...(await vi.importActual("../../../ui/primitives/tag/Tag")),
    ...(await vi.importActual("../../../ui/primitives/card/Card")),
    Button,
    Segmented,
    Skeleton,
    skeletonSlotKeys,
    Header: () => null,
    FlashList: ({
      data,
      renderItem,
      ListHeaderComponent,
      ListEmptyComponent,
      ListFooterComponent,
      ...rest
    }: {
      data: readonly unknown[];
      renderItem: (input: { item: unknown; index: number }) => ReactNode;
      ListHeaderComponent?: ReactNode;
      ListEmptyComponent?: ReactNode;
      ListFooterComponent?: ReactNode;
    }) =>
      React.createElement(
        "FlashList",
        rest,
        ListHeaderComponent,
        data.length === 0
          ? ListEmptyComponent
          : data.map((item, index) =>
              React.createElement(React.Fragment, { key: index }, renderItem({ item, index })),
            ),
        ListFooterComponent,
      ),
  };
});

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- 测试内的宿主元素替身
  namespace JSX {
    interface IntrinsicElements {
      "view-card": Record<string, unknown>;
    }
  }
}

function query(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function textOf(container: TestInstance, testID: string): string {
  const children = query(container, testID)?.props.children;
  // `Row` 的数值节点是 [value, sub?]；只取第一个槽
  return String(Array.isArray(children) ? children[0] : children);
}

function row(date: string, exchange: string, maker: string, taker: string): DailyUserVolumeHistory {
  return {
    date,
    exchangeVolume: new BigNumber(exchange),
    weightedMakerVolume: new BigNumber(maker),
    weightedTakerVolume: new BigNumber(taker),
  };
}

const READY: VolumeHistoryRead = {
  kind: "ready",
  rollingVolumeUsdc: new BigNumber("42180"),
  perps: { takerRate: "0.00045", makerRate: "0.00015" },
  spot: { takerRate: "0.0007", makerRate: "0.0004" },
  history: [row("2026-10-07", "1310000000", "0", "1200"), row("2026-10-06", "980000000", "0", "0")],
  tiers: undefined,
};

// 与 testnet 实测 userFees 同构（SIGLA-1158）：取前 2 档 vip，14D 加权量 $42,180 ⇒ Tier 0。
const TIERS = projectUserFeeTiers(
  {
    dailyUserVlm: [
      { date: "2026-10-07", exchange: "1310000000", userAdd: "0", userCross: "42180" },
    ],
    feeSchedule: {
      cross: "0.00045",
      add: "0.00015",
      spotCross: "0.0007",
      spotAdd: "0.0004",
      tiers: {
        vip: [
          {
            ntlCutoff: "5000000.0",
            cross: "0.0004",
            add: "0.00012",
            spotCross: "0.0006",
            spotAdd: "0.0003",
          },
          {
            ntlCutoff: "25000000.0",
            cross: "0.00035",
            add: "0.0",
            spotCross: "0.0005",
            spotAdd: "0.0",
          },
        ],
        mm: [],
      },
      referralDiscount: "0.04",
      stakingDiscountTiers: [{ bpsOfMaxSupply: "0.0", discount: "0.0" }],
    },
    activeStakingDiscount: { bpsOfMaxSupply: "0.0", discount: "0.0" },
    activeReferralDiscount: "0.04",
  },
  new Date("2026-10-08T00:30:00.000Z"),
);

async function render(read: VolumeHistoryRead) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => renderer.render(<FeesView read={read} />));
  return renderer;
}

beforeEach(() => setHideBalances(false));
afterEach(() => setHideBalances(false));

describe("Fees 屏（SIGLA-788）", () => {
  it("ready：Perps 默认，切到 Spot 换成 spot 那套生效费率", async () => {
    const renderer = await render(READY);
    const { container } = renderer;

    expect(textOf(container, "fees-taker-rate")).toBe("0.0450%");
    expect(textOf(container, "fees-maker-rate")).toBe("0.0150%");
    expect(textOf(container, "fees-14d-volume")).toBe("$42.2K");

    const spotTab = query(container, "fees-market-spot");
    await act(async () => (spotTab?.props.onPress as () => void)());
    expect(textOf(container, "fees-taker-rate")).toBe("0.0700%");
    expect(textOf(container, "fees-maker-rate")).toBe("0.0400%");
    await act(async () => renderer.unmount());
  });

  it("单日行经 FlashList 单门渲染，脚注恒在", async () => {
    const renderer = await render(READY);
    const { container } = renderer;

    const list = container.queryAll((element) => element.type === "FlashList")[0];
    expect(list?.props.testID).toBe("fees-screen-list");
    expect(query(container, "portfolio-volume-row-2026-10-07")).toBeDefined();
    expect(query(container, "portfolio-volume-row-2026-10-06")).toBeDefined();
    expect(query(container, "portfolio-volume-history-footnote")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("loading：费率与 14D Volume 出骨架，不印 — / $0", async () => {
    const renderer = await render({ kind: "loading" });
    const { container } = renderer;

    expect(query(container, "fees-taker-rate-loading")).toBeDefined();
    expect(query(container, "fees-maker-rate-loading")).toBeDefined();
    expect(query(container, "fees-14d-volume-loading")).toBeDefined();
    expect(query(container, "fees-taker-rate")).toBeUndefined();
    expect(query(container, "portfolio-volume-history-loading")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("error：费率印 —、14D Volume 印 Unavailable，Retry 调 retry", async () => {
    const retry = vi.fn();
    const renderer = await render({ kind: "error", retry, isRetrying: false });
    const { container } = renderer;

    expect(textOf(container, "fees-taker-rate")).toBe("—");
    expect(textOf(container, "fees-14d-volume")).toBe("Unavailable");
    const retryBtn = container.queryAll(
      (element) =>
        element.props.testID === "portfolio-volume-history-error-retry" &&
        typeof element.props.onPress === "function",
    )[0];
    await act(async () => (retryBtn?.props.onPress as () => void)());
    expect(retry).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("hide balances：14D Volume 遮罩，费率不遮", async () => {
    setHideBalances(true);
    const renderer = await render(READY);
    const { container } = renderer;

    expect(textOf(container, "fees-14d-volume")).not.toContain("42");
    expect(textOf(container, "fees-taker-rate")).toBe("0.0450%");
    await act(async () => renderer.unmount());
  });

  it("tiers：Tag、升档进度、Discounts applied、档位表行数 = 响应档位数并高亮当前档", async () => {
    const renderer = await render({ ...READY, tiers: TIERS });
    const { container } = renderer;

    // lingui 替身不代入占位符，Tag 文案只断言存在
    expect(query(container, "fees-current-tier")).toBeDefined();
    expect(query(container, "fees-tier-progress")).toBeDefined();
    expect(query(container, "fees-discount-tier")).toBeDefined();
    expect(textOf(container, "fees-discount-staking")).toBe("—");
    expect(textOf(container, "fees-discount-referral")).toBe("−4%");
    // 3 行 = Tier 0 + 2 档 vip，不多不少；只有当前档带「· You」
    expect(query(container, "fees-schedule-row-0")).toBeDefined();
    expect(query(container, "fees-schedule-row-1")).toBeDefined();
    expect(query(container, "fees-schedule-row-2")).toBeDefined();
    expect(query(container, "fees-schedule-row-3")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("原价划线：生效费率与当前档牌价不同才出（referral 4% 折后 ≠ 牌价）", async () => {
    const renderer = await render({
      ...READY,
      perps: { takerRate: "0.000432", makerRate: "0.00015" },
      tiers: TIERS,
    });
    const { container } = renderer;

    expect(textOf(container, "fees-taker-list-rate")).toBe("0.0450%");
    // maker 生效 = 牌价 ⇒ 不重复印原价
    expect(query(container, "fees-maker-list-rate")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("没有 tiers（响应缺 feeSchedule）：四块整块不渲染，不画假 0", async () => {
    const renderer = await render(READY);
    const { container } = renderer;

    for (const id of [
      "fees-current-tier",
      "fees-tier-progress",
      "fees-discounts",
      "fees-schedule",
    ]) {
      expect(query(container, id)).toBeUndefined();
    }
    await act(async () => renderer.unmount());
  });

  it("hide balances：升档进度（由 14D 量派生）不渲染，档位 Tag 与费率不遮", async () => {
    setHideBalances(true);
    const renderer = await render({ ...READY, tiers: TIERS });
    const { container } = renderer;

    expect(query(container, "fees-tier-progress")).toBeUndefined();
    expect(query(container, "fees-current-tier")).toBeDefined();
    expect(query(container, "fees-schedule")).toBeDefined();
    await act(async () => renderer.unmount());
  });
});
