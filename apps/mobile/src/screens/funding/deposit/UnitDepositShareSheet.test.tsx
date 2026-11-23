// Unit 收款分享 sheet（SIGLA-915）：卡面要素齐全 + testnet 水印按网络开关 + 两个按钮打到哪条导出路径。
//
// 导出管线（出图 / 存相册 / 分享 / 权限拒绝降级）的判别式归 `platform/share-card` 自己的单测；
// 这里只证 sheet 把「卡面节点 + 带警示的随图文字」交给了它，且存图不带文字。
import { act, createElement, type ReactNode } from "react";
import { i18n } from "@lingui/core";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { FundingCapability } from "@sigla/funds";

import { UnitDepositShareSheet } from "./UnitDepositShareSheet";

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
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../platform/share-card/shareCardImage", () => ({
  saveShareCardImage: mocks.save,
  shareCardImageViaSystemSheet: mocks.share,
}));

const ADDRESS = "bc1qexampleaddressexampleaddressexample0";
const UNIT_BTC_CAPABILITY: FundingCapability = {
  id: "unit-deposit:BTC:bitcoin",
  kind: "unit-deposit",
  direction: "deposit",
  asset: "BTC",
  chain: { id: "bitcoin", label: "Bitcoin" },
  form: "address",
  minimum: "0.0003",
  fee: { amount: "0.00001", asset: "BTC" },
  eta: "20m",
  route: null,
  vendorAssetSymbol: "btc",
};
const WARNING =
  "There is a minimum deposit of 0.0003 BTC. This address can only receive BTC on the Bitcoin network. Deposits below 0.0003 BTC will result in a loss of funds.";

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
    renderer.render(<UnitDepositShareSheet capability={UNIT_BTC_CAPABILITY} address={ADDRESS} />);
  });
  return renderer;
}

function texts(container: TestInstance): string[] {
  return container
    .queryAll((element) => typeof element.props.children === "string")
    .map((element) => String(element.props.children));
}

function byTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

function press(container: TestInstance, testID: string): Promise<void> {
  const [match] = byTestId(container, testID);
  const onPress = match?.props.onPress as () => void;
  return act(async () => {
    onPress();
  });
}

describe("卡面要素", () => {
  it("标题（资产 · 网络）/ QR 编的就是完整地址 / 地址全文 / 警示 / 页脚服务方", async () => {
    const renderer = await renderSheet();

    const rendered = texts(renderer.container);
    expect(rendered).toContain("Deposit BTC · Bitcoin network");
    expect(rendered).toContain(ADDRESS);
    expect(rendered).toContain("Important:");
    expect(rendered).toContain(WARNING);
    expect(rendered).toContain("SIGLA");
    expect(rendered).toContain("via Unit");
    const [qr] = renderer.container.queryAll((element) => element.type === "QRCodeStyled");
    expect(qr?.props.data).toBe(ADDRESS);

    await act(async () => renderer.unmount());
  });

  it("testnet ⇒ 水印 + 页脚 TESTNET 标", async () => {
    const renderer = await renderSheet();

    expect(byTestId(renderer.container, "receive-share-card-testnet-watermark")).toHaveLength(1);
    expect(byTestId(renderer.container, "receive-share-card-testnet-badge")).toHaveLength(1);

    await act(async () => renderer.unmount());
  });

  it("mainnet ⇒ 不带任何 TESTNET 标记", async () => {
    mocks.network = "mainnet";
    const renderer = await renderSheet();

    expect(byTestId(renderer.container, "receive-share-card-testnet-watermark")).toHaveLength(0);
    expect(byTestId(renderer.container, "receive-share-card-testnet-badge")).toHaveLength(0);
    expect(texts(renderer.container)).not.toContain("TESTNET");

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
        "Deposit BTC on the Bitcoin network to this address:",
        ADDRESS,
        "",
        `Important: ${WARNING}`,
      ].join("\n"),
    );

    await act(async () => renderer.unmount());
  });

  it("Save image：走存相册路径；权限被拒只出 toast，Share 仍可用", async () => {
    mocks.save.mockResolvedValue({ kind: "permissionDenied" });
    const renderer = await renderSheet();

    await press(renderer.container, "receive-share-save");

    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith(
      "Allow photo access in Settings to save the image",
      "warning",
      { whileSheetOpen: "show" },
    );
    const [share] = byTestId(renderer.container, "receive-share-system");
    expect(share?.props.disabled).toBe(false);

    await act(async () => renderer.unmount());
  });
});
