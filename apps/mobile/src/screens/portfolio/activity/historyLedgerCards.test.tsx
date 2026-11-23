// History 屏 Funding / Interest / Deposits & Withdrawals 卡照 mockup `screen-history.jsx`（SIGLA-832）。
// 卡片只渲染 `@sigla/portfolio` 发布的行：数值取内核的无单位 `*Value` 字段，单位进本地化标签或旁注；
// Deposits & Withdrawals 的 ↗ 用 `networkConfig.getExplorerTxUrl` 跳当前网络 explorer tx 页。
import { act, type ReactNode } from "react";
import { Linking } from "react-native";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  PortfolioFundingActivityRow,
  PortfolioInterestActivityRow,
  PortfolioTransferActivityRow,
} from "@sigla/portfolio";

import { platformRuntime } from "../../../boot/platformRuntime";
import {
  FundingCard,
  HISTORY_CARD_SHAPE,
  HistoryCardListSkeleton,
  InterestCard,
  TransferCard,
} from "./historyCards";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ hideBalances: vi.fn(() => false) }));

vi.mock("react-native", () => ({
  Linking: { openURL: vi.fn() },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#6b7280" }),
}));
// Hide Balances 用真值（由各用例经 mocks.hideBalances 驱动，ADR-0137/SIGLA-1278）。
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => mocks.hideBalances(),
}));
// Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("../../../ui", async () => {
  const { Skeleton, SkeletonBlocks } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/skeleton/Skeleton",
  );
  const { skeletonSlotKeys } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/skeleton/skeletonSlotKeys",
  );
  return {
    Icon: "Ionicons",
    // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
    ...(await vi.importActual<typeof import("../../../ui/foundation/toneClass")>(
      "../../../ui/foundation/toneClass",
    )),
    ...(await vi.importActual<typeof import("../../../ui/trading/signed-text/SignedText")>(
      "../../../ui/trading/signed-text/SignedText",
    )),
    ...(await vi.importActual("../../../ui/primitives/row/Row")),
    Coin: "Coin",
    Skeleton,
    SkeletonBlocks,
    skeletonSlotKeys,
    SkeletonList: (await import("../../../ui/testing")).SkeletonListFake,
  };
});

beforeEach(() => {
  mocks.hideBalances.mockReturnValue(false);
});

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

/** 按渲染顺序收集全部 Text 叶子文本——标签与值相邻即证明二者成对。 */
function texts(container: TestInstance): ReadonlyArray<string> {
  return container
    .queryAll((element) => element.type === "Text")
    .flatMap((element) => {
      const children: unknown = element.props.children;
      return (Array.isArray(children) ? children : [children]).filter(
        (child): child is string => typeof child === "string",
      );
    });
}

function valueOf(rendered: ReadonlyArray<string>, label: string): string | undefined {
  const labelIndex = rendered.indexOf(label);
  return labelIndex < 0 ? undefined : rendered[labelIndex + 1];
}

// ── Funding / Interest / Deposits & Withdrawals 照 mockup 的卡片版式（SIGLA-832）──────────
// Funding：表头 `market · Long/Short / time`，右上带符号 payment + USDC + `Payment`；KV Size (coin) / Rate。
// Interest：左 token + time，右 `+amount token` + `Interest earned`。
// Deposits & Withdrawals：表头 `Action · Status / time ↗`（Pending 用 warning 色），右上带符号
// Account Value Change；KV Source / Destination / Fee (asset)。

async function renderTree(node: ReactNode, locale = i18n) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => renderer.render(<I18nProvider i18n={locale}>{node}</I18nProvider>));
  return renderer.container;
}

function textClassOf(container: TestInstance, text: string): string | undefined {
  return container.queryAll((el) => el.type === "Text" && el.props.children === text).at(0)?.props
    .className as string | undefined;
}

function fundingRow(
  overrides: Partial<PortfolioFundingActivityRow> = {},
): PortfolioFundingActivityRow {
  return {
    id: "funding-1",
    time: "24/09/2026 - 00:00:00",
    coin: "ETH",
    market: "ETH-USDC",
    size: "0.1000 ETH",
    positionSide: "Long",
    payment: "0.1436 USDC",
    paymentTone: "up",
    rate: "-0.0541%",
    sizeValue: "0.1000",
    paymentValue: "+0.1436",
    ...overrides,
  };
}

function interestRow(
  overrides: Partial<PortfolioInterestActivityRow> = {},
): PortfolioInterestActivityRow {
  return {
    id: "interest-1",
    time: "21/06/2026 - 09:00:10",
    token: "USDC",
    paid: "--",
    paidTone: "neutral",
    earned: "0.00000357",
    earnedTone: "up",
    earnedValue: "+0.00000357",
    ...overrides,
  };
}

function transferRow(
  overrides: Partial<PortfolioTransferActivityRow> = {},
): PortfolioTransferActivityRow {
  return {
    id: "transfer-1",
    time: "22/09/2026 - 10:14:03",
    status: "Completed",
    statusTone: "up",
    action: "withdrawal",
    actionKind: "withdrawal",
    source: "trading",
    destination: "arbitrum",
    counterpartyAddress: null,
    valueChange: "-250 USDC",
    valueChangeTone: "down",
    fee: "1.00 USDC",
    hash: "0xfeed",
    hasExplorerLink: true,
    bridgeExplorerTxUrl: null,
    valueChangeValue: "-250.00",
    valueChangeAsset: "USDC",
    feeValue: "1.00",
    feeAsset: "USDC",
    ...overrides,
  };
}

describe("FundingCard 照 mockup 的卡片版式（SIGLA-832）", () => {
  it("表头：market · 持仓方向，下一行 time，无币圆", async () => {
    const container = await renderTree(<FundingCard row={fundingRow()} first />);
    const rendered = texts(container);

    expect(container.queryAll((el) => el.type === "Coin")).toHaveLength(0);
    expect(rendered).toContain("ETH-USDC");
    expect(rendered).toContain("Long");
    expect(textClassOf(container, "Long")).toContain("text-long");
    expect(rendered).toContain("24/09/2026 - 00:00:00");
  });

  it("右上：带符号着色的 payment + USDC 单位 + Payment 小字", async () => {
    const container = await renderTree(
      <FundingCard row={fundingRow({ paymentValue: "-0.0412", paymentTone: "down" })} first />,
    );
    const rendered = texts(container);

    expect(rendered).toContain("-0.0412");
    expect(textClassOf(container, "-0.0412")).toContain("text-short");
    expect(rendered).toContain("USDC");
    expect(rendered).toContain("Payment");
  });

  it("字段区：Size (coin) / Rate，单位在标签里", async () => {
    const rendered = texts(await renderTree(<FundingCard row={fundingRow()} first />));

    expect(valueOf(rendered, "Size (ETH)")).toBe("0.1000");
    expect(valueOf(rendered, "Rate")).toBe("-0.0541%");
  });

  it("Short 持仓用跌色", async () => {
    const container = await renderTree(
      <FundingCard row={fundingRow({ positionSide: "Short" })} first />,
    );
    expect(textClassOf(container, "Short")).toContain("text-short");
  });
});

describe("InterestCard 照 mockup 的卡片版式（SIGLA-832）", () => {
  it("左 token + time，右带符号计提额 + token 单位 + Interest earned", async () => {
    const container = await renderTree(<InterestCard row={interestRow()} first />);
    const rendered = texts(container);

    expect(rendered).toContain("USDC");
    expect(rendered).toContain("21/06/2026 - 09:00:10");
    expect(rendered).toContain("+0.00000357");
    expect(textClassOf(container, "+0.00000357")).toContain("text-long");
    expect(rendered).toContain("Interest earned");
  });
});

describe("TransferCard 照 mockup 的卡片版式（SIGLA-832）", () => {
  it("表头：Action · Status，下一行 time；右上带符号 Account Value Change + USDC", async () => {
    const container = await renderTree(<TransferCard row={transferRow()} first />);
    const rendered = texts(container);

    expect(rendered).toContain("Withdrawal");
    expect(rendered).toContain("Completed");
    expect(rendered).toContain("22/09/2026 - 10:14:03");
    expect(rendered).toContain("-250.00");
    expect(textClassOf(container, "-250.00")).toContain("text-short");
    expect(rendered).toContain("USDC");
    expect(rendered).toContain("Account Value Change");
  });

  it("Status 颜色照稿：Pending（warn）用 warning 色，Completed 弱化", async () => {
    const pending = await renderTree(
      <TransferCard row={transferRow({ status: "Pending", statusTone: "warn" })} first />,
    );
    expect(textClassOf(pending, "Pending")).toContain("text-warning");

    const completed = await renderTree(<TransferCard row={transferRow()} first />);
    expect(textClassOf(completed, "Completed")).toContain("text-text-3");
  });

  it("字段区：Source / Destination / Fee (asset)", async () => {
    const rendered = texts(await renderTree(<TransferCard row={transferRow()} first />));

    expect(valueOf(rendered, "Source")).toBe("Trading Account");
    expect(valueOf(rendered, "Destination")).toBe("Arbitrum");
    expect(valueOf(rendered, "Fee (USDC)")).toBe("1.00");
  });

  it("feeValue=null（delta 不携带费用）印 -- 并弱化，费用资产跟着 feeAsset", async () => {
    const container = await renderTree(
      <TransferCard row={transferRow({ feeValue: null, feeAsset: "HYPE" })} first />,
    );
    expect(valueOf(texts(container), "Fee (HYPE)")).toBe("--");
    expect(textClassOf(container, "--")).toContain("text-text-3");
  });

  it("↗ 点按打开当前网络 explorer tx URL；hash 不可链时不可点按", async () => {
    const linked = await renderTree(<TransferCard row={transferRow()} first />);
    const links = linked.queryAll((el) => el.type === "Pressable");
    expect(links).toHaveLength(1);
    await act(async () => {
      (links[0]!.props.onPress as () => void)();
    });
    expect(Linking.openURL).toHaveBeenCalledWith(
      platformRuntime.network.getExplorerTxUrl("0xfeed"),
    );

    const unlinked = await renderTree(
      <TransferCard row={transferRow({ hasExplorerLink: false })} first />,
    );
    expect(unlinked.queryAll((el) => el.type === "Pressable")).toHaveLength(0);
  });
});

// ── Hide Balances（ADR-0137，SIGLA-1278）────────────────────────────────────
describe("FundingCard Hide Balances（SIGLA-1278）", () => {
  it("开启后 Payment 只剩掩码，方向色中性化；关闭恢复带符号值与方向色", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const hidden = await renderTree(
      <FundingCard row={fundingRow({ paymentValue: "-0.0412", paymentTone: "down" })} first />,
    );
    expect(texts(hidden)).not.toContain("-0.0412");
    expect(textClassOf(hidden, "••••••")).toContain("text-foreground");

    mocks.hideBalances.mockReturnValue(false);
    const shown = await renderTree(
      <FundingCard row={fundingRow({ paymentValue: "-0.0412", paymentTone: "down" })} first />,
    );
    expect(texts(shown)).toContain("-0.0412");
    expect(textClassOf(shown, "-0.0412")).toContain("text-short");
  });

  it("遮罩不外溢：Size / Rate 照常带值", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const rendered = texts(await renderTree(<FundingCard row={fundingRow()} first />));
    expect(valueOf(rendered, "Size (ETH)")).toBe("0.1000");
    expect(valueOf(rendered, "Rate")).toBe("-0.0541%");
  });
});

describe("InterestCard Hide Balances（SIGLA-1278）", () => {
  it("开启后 Interest earned 只剩掩码，方向色中性化；关闭恢复", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const hidden = await renderTree(<InterestCard row={interestRow()} first />);
    expect(texts(hidden)).not.toContain("+0.00000357");
    expect(textClassOf(hidden, "••••••")).toContain("text-foreground");

    mocks.hideBalances.mockReturnValue(false);
    const shown = await renderTree(<InterestCard row={interestRow()} first />);
    expect(texts(shown)).toContain("+0.00000357");
    expect(textClassOf(shown, "+0.00000357")).toContain("text-long");
  });
});

describe("TransferCard Hide Balances（SIGLA-1278）", () => {
  it("开启后 Account Value Change / Fee 只剩掩码，Account Value Change 方向色中性化", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const container = await renderTree(<TransferCard row={transferRow()} first />);
    const rendered = texts(container);

    expect(rendered).not.toContain("-250.00");
    expect(rendered).not.toContain("1.00");
    expect(textClassOf(container, "••••••")).toContain("text-foreground");
    expect(valueOf(rendered, "Fee (USDC)")).toBe("••••••");
  });

  it("关闭后恢复明文与方向色", async () => {
    mocks.hideBalances.mockReturnValue(false);
    const container = await renderTree(<TransferCard row={transferRow()} first />);
    const rendered = texts(container);

    expect(rendered).toContain("-250.00");
    expect(textClassOf(container, "-250.00")).toContain("text-short");
    expect(valueOf(rendered, "Fee (USDC)")).toBe("1.00");
  });

  it("开遮罩时 feeValue=null 仍印 -- ，不被遮成掩码", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const container = await renderTree(
      <TransferCard row={transferRow({ feeValue: null, feeAsset: "HYPE" })} first />,
    );
    expect(valueOf(texts(container), "Fee (HYPE)")).toBe("--");
    expect(textClassOf(container, "--")).toContain("text-text-3");
  });
});

describe("Deposits & Withdrawals 骨架照新卡形状（SIGLA-832）", () => {
  it("单列 KV 3 行（Source / Destination / Fee）、无币圆、无页脚", async () => {
    const container = await renderTree(
      <HistoryCardListSkeleton {...HISTORY_CARD_SHAPE.transfer} label="Loading…" />,
    );
    const kvRows = container.queryAll((el) =>
      String(el.props.className ?? "").startsWith("flex-row items-baseline justify-between gap-3"),
    );
    // 每屏 4 张卡 × 3 行。
    expect(kvRows).toHaveLength(12);
    expect(
      container.queryAll((el) => String(el.props.className ?? "").includes("h-[30px]")),
    ).toHaveLength(0);
    expect(
      container.queryAll((el) =>
        String(el.props.className ?? "").startsWith("mt-1.5 flex-row items-center"),
      ),
    ).toHaveLength(0);
  });
});
