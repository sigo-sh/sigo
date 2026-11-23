// embedded 钱包 USDC 收款分享 sheet（SIGLA-916）：卡面警示与页面同源 + 随图文字自足。
//
// 卡面 / 导出按钮归通用 `ReceiveAddressShareSheet`（Unit 场景见 `UnitDepositShareSheet.test`）；
// 导出管线的判别式归 `platform/share-card` 自己的单测。
import { act, createElement, type ReactNode } from "react";
import { i18n } from "@lingui/core";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { FundingRouteNetworkConfig } from "@sigla/funds";
import { getFundingRoutes, resolveUsdcRouting } from "@sigla/funds/testing";

import type { EmbeddedDepositNotice } from "./embeddedDepositNoticeText";
import { EmbeddedDepositShareSheet } from "./EmbeddedDepositShareSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  share: vi.fn(),
  notify: vi.fn(),
  network: "testnet" as "testnet" | "mainnet",
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("react-native-qrcode-styled", () => ({ default: "QRCodeStyled" }));
vi.mock("@lingui/react", async () => {
  const { i18n: realI18n } = await import("@lingui/core");
  return { useLingui: () => ({ _: realI18n._.bind(realI18n), i18n: realI18n }) };
});
vi.mock("../../../boot/platformRuntime", () => ({
  platformRuntime: { network: { getCurrentNetwork: () => mocks.network } },
}));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/foundation/fixedColors")),
  ...(await vi.importActual("../../../ui/primitives/qr-card/QrCard")),
  ...(await vi.importActual("../../../ui/foundation/radius")),
  Button: ({ children, ...props }: { children: ReactNode }) =>
    createElement("Button", props, createElement("Text", null, children)),
  Coin: "Coin",
  SheetHeader: ({ title }: { title: ReactNode }) => createElement("Text", {}, title),
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../platform/share-card/shareCardImage", () => ({
  saveShareCardImage: mocks.save,
  shareCardImageViaSystemSheet: mocks.share,
}));

const network: FundingRouteNetworkConfig = {
  getCurrentNetwork: () => "testnet",
  getChainId: () => 421_614,
  getRpcUrl: () => "https://rpc.example",
  getUsdcDecimals: () => 6,
  getMinDepositUsdc: () => "5",
  getCircleUsdcAddress: () => "0x1111111111111111111111111111111111111111",
  getCctpExtensionAddress: () => "0x2222222222222222222222222222222222222222",
  getCctpForwarderAddress: () => "0x3333333333333333333333333333333333333333",
  getCoreDepositWalletAddress: () => "0x4444444444444444444444444444444444444444",
  getHyperEvmRpcUrl: () => "https://hyperevm.example",
  getHyperEvmChainId: () => 998,
  getLegacyUsdcAddress: () => "0x5555555555555555555555555555555555555555",
  getLegacyBridgeAddress: () => "0x6666666666666666666666666666666666666666",
  isCctpFundingEnabled: () => true,
};
const CCTP_ROUTE = getFundingRoutes(
  network,
  "deposit",
  resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
).find((route) => route.id === "cctp");
if (CCTP_ROUTE === undefined) throw new Error("Missing test route cctp");

const ADDRESS = "0x7777777777777777777777777777777777777777";
const NOTICE: EmbeddedDepositNotice = {
  asset: "USDC",
  chainLabel: "Arbitrum Sepolia",
  minUsdc: "1.2",
  route: CCTP_ROUTE,
};
const WARNING =
  "This address only accepts native USDC on Arbitrum Sepolia (not USDC.e or other chains), and requires a small amount of ETH for gas. Minimum deposit is 1.2 USDC.";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.network = "testnet";
  mocks.save.mockResolvedValue({ kind: "saved" });
  mocks.share.mockResolvedValue({ kind: "shared" });
});

async function renderSheet() {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button"] });
  await act(async () => {
    renderer.render(<EmbeddedDepositShareSheet notice={NOTICE} address={ADDRESS} />);
  });
  return renderer;
}

function texts(container: TestInstance): string[] {
  return container
    .queryAll((element) => typeof element.props.children === "string")
    .map((element) => String(element.props.children));
}

function press(container: TestInstance, testID: string): Promise<void> {
  const [match] = container.queryAll((element) => element.props.testID === testID);
  const onPress = match?.props.onPress as () => void;
  return act(async () => {
    onPress();
  });
}

describe("卡面要素", () => {
  it("标题（USDC · 网络）/ QR 编完整地址 / 地址全文 / 与页面同源警示 / 无第三方服务方页脚", async () => {
    const renderer = await renderSheet();

    const rendered = texts(renderer.container);
    expect(rendered).toContain("Deposit USDC · Arbitrum Sepolia network");
    expect(rendered).toContain(ADDRESS);
    expect(rendered).toContain("Important:");
    expect(rendered).toContain(WARNING);
    expect(rendered).toContain("SIGLA");
    expect(rendered).not.toContain("via Unit");
    const [qr] = renderer.container.queryAll((element) => element.type === "QRCodeStyled");
    expect(qr?.props.data).toBe(ADDRESS);

    await act(async () => renderer.unmount());
  });
});

describe("导出", () => {
  it("Share：卡面节点 + 带地址与警示的随图文字一起交给系统分享", async () => {
    const renderer = await renderSheet();

    await press(renderer.container, "receive-share-system");

    expect(mocks.share).toHaveBeenCalledTimes(1);
    const [, options] = mocks.share.mock.calls[0] as [unknown, { message: string }];
    expect(options.message).toBe(
      [
        "Deposit USDC on the Arbitrum Sepolia network to this address:",
        ADDRESS,
        "",
        `Important: ${WARNING}`,
      ].join("\n"),
    );

    await act(async () => renderer.unmount());
  });

  it("Save image：走存相册路径，不带文字", async () => {
    const renderer = await renderSheet();

    await press(renderer.container, "receive-share-save");

    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save.mock.calls[0]).toHaveLength(1);

    await act(async () => renderer.unmount());
  });
});
