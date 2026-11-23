// 分享 sheet 的装配（SIGLA-508）：卡面字段面 + 隐私字段面 + 两个导出按钮的编排与反馈。
//
// 本文件钉四件事：
//   1. 卡面渲染的**就是**收进来的那份冻结快照，且**只有**ADR-0099 允许的那几个字段
//      （断言取全量文本集合——多印一个 $PnL / size / 名义价值就会红）；
//   2. 两个按钮各自打到哪条原生路径，目标节点是卡面视图；
//   3. 结果判别式 → 反馈：存图成功 / 权限拒绝 / 生成失败 / 保存失败 / 分享失败各出可恢复文案，
//      分享成功与用户取消**安静收场**；
//   4. 快速连点不并发出图（ref 守卫，disabled 要下一帧才生效，挡不住同帧第二次点击）。
import { act, createElement, type ReactNode } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildPositionShareSnapshot, PerpMarket, Position } from "@sigla/perps/testing";

import { PositionShareSheet } from "./PositionShareSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  share: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("react-native-svg", () => ({ default: "Svg", Circle: "Circle", Path: "Path" }));
/** macro 展开后既可能用 `_`（`t` 模板），也可能用 `i18n._`（`msg` 描述符），两条都给。 */
function translate(descriptor: { message?: string; id?: string } | string): string {
  if (typeof descriptor === "string") return descriptor;
  return descriptor.message ?? descriptor.id ?? "";
}
vi.mock("@lingui/react", () => ({
  useLingui: () => ({ _: translate, i18n: { _: translate } }),
}));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/foundation/fixedColors")),
  ...(await vi.importActual("../../../../ui/foundation/radius")),
  Button: "Button",
  Coin: "Coin",
  SheetHeader: ({ title }: { title: ReactNode }) => createElement("Text", {}, title),
}));
vi.mock("../../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
vi.mock("../../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../../platform/share-card/shareCardImage", () => ({
  saveShareCardImage: mocks.save,
  shareCardImageViaSystemSheet: mocks.share,
}));

const BTC = new PerpMarket({
  coin: "BTC",
  assetIndex: 1,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

/** 真快照（不 mock 内核选择器）：卡面口径归 perps 自己的单测，这里只证壳照着印。 */
function snapshotWith(markPrice: string | undefined) {
  const position = new Position({
    coin: "BTC",
    signedSize: "0.5",
    entryPrice: "60000",
    leverage: 20,
    marginMode: "cross",
  });
  return buildPositionShareSnapshot({
    position,
    market: BTC,
    markPrice,
    view: markPrice === undefined ? undefined : viewFor(markPrice),
  });
}

/** 只喂卡面真正读的那一格（ROE），其余 margin view 字段与分享卡无关。 */
function viewFor(markPrice: string) {
  const pnlRatio = (Number(markPrice) - 60000) / 60000;
  // 真 BigNumber 而非鸭子替身：ROE 展示走 kernel 的 `formatPercent`，其 `safeBN` 三守卫
  // 会把非 BigNumber 的替身判成 0（SIGLA-736）。
  return { returnOnEquity: new BigNumber(pnlRatio * 20) } as never;
}

/** 显式收 markPrice：默认参数会把 `renderSheet(undefined)` 顶回有 mark 的分支（假绿）。 */
async function renderSheet(markPrice: string | undefined) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button"] });
  await act(async () => {
    renderer.render(<PositionShareSheet snapshot={snapshotWith(markPrice)} />);
  });
  return renderer;
}

function texts(container: TestInstance): string[] {
  return container
    .queryAll((element) => typeof element.props.children === "string")
    .map((element) => String(element.props.children));
}

function press(container: TestInstance, testID: string): Promise<void> {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const onPress = matches[0]?.props.onPress as () => void;
  return act(async () => {
    onPress();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.save.mockResolvedValue({ kind: "saved" });
  mocks.share.mockResolvedValue({ kind: "shared" });
});

describe("卡面字段（ADR-0099 决策 4：窄口径是隐私决策）", () => {
  it("印的就是收进来的冻结快照，且**只有**币名/方向×杠杆/ROE/两个价格/品牌位", async () => {
    const renderer = await renderSheet("63000");

    expect(texts(renderer.container)).toEqual([
      "Share position",
      "BTC-USDC",
      "LONG 20X",
      "ROE",
      "+100.0%",
      "Entry Price",
      "60,000",
      "Mark Price",
      "63,000",
      "SIGLA",
      "sigla.pro",
      "Save image",
      "Share",
      "Send in message",
    ]);
    await act(async () => renderer.unmount());
  });

  it("mark/view 未到：ROE 与标记价走共享快照的 — 降级，不崩、不臆造方向", async () => {
    const renderer = await renderSheet(undefined);

    const rendered = texts(renderer.container);
    expect(rendered).toContain("—");
    expect(rendered.filter((text) => text === "—")).toHaveLength(2);
    await act(async () => renderer.unmount());
  });
});

describe("导出编排与反馈", () => {
  it("Save image 打存相册路径，目标是卡面视图节点", async () => {
    const renderer = await renderSheet("63000");
    await press(renderer.container, "position-share-save");

    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save.mock.calls[0]?.[0]).not.toBeNull();
    expect(mocks.share).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith("Image saved to your photos", "success", {
      whileSheetOpen: "show",
    });
    await act(async () => renderer.unmount());
  });

  it("Share 打系统面板路径；成功由系统面板自己反馈，壳不再补 toast", async () => {
    const renderer = await renderSheet("63000");
    await press(renderer.container, "position-share-system");

    expect(mocks.share).toHaveBeenCalledTimes(1);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("用户取消系统面板：安静收场，不报失败", async () => {
    mocks.share.mockResolvedValue({ kind: "canceled" });
    const renderer = await renderSheet("63000");
    await press(renderer.container, "position-share-system");

    expect(mocks.notify).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it.each([
    ["permissionDenied", "Allow photo access in Settings to save the image", "warning"],
    ["captureFailed", "The image couldn't be created. Please try again.", "error"],
    ["saveFailed", "The image couldn't be saved. Please try again.", "error"],
  ])("存图 %s → 可恢复反馈", async (kind, message, severity) => {
    mocks.save.mockResolvedValue({ kind });
    const renderer = await renderSheet("63000");
    await press(renderer.container, "position-share-save");

    expect(mocks.notify).toHaveBeenCalledWith(message, severity, { whileSheetOpen: "show" });
    await act(async () => renderer.unmount());
  });

  it("系统分享真失败 → 可恢复反馈", async () => {
    mocks.share.mockResolvedValue({ kind: "shareFailed" });
    const renderer = await renderSheet("63000");
    await press(renderer.container, "position-share-system");

    expect(mocks.notify).toHaveBeenCalledWith(
      "The image couldn't be shared. Please try again.",
      "error",
      { whileSheetOpen: "show" },
    );
    await act(async () => renderer.unmount());
  });

  it("同一帧连点两次只出一次图（disabled 下一帧才生效，靠 ref 守卫）", async () => {
    let settle: (outcome: { kind: string }) => void = () => undefined;
    mocks.share.mockReturnValue(
      new Promise<{ kind: string }>((resolve) => {
        settle = resolve;
      }),
    );
    const renderer = await renderSheet("63000");
    const button = renderer.container.queryAll(
      (element) => element.props.testID === "position-share-system",
    )[0];
    const onPress = button?.props.onPress as () => void;

    await act(async () => {
      onPress();
      onPress();
    });

    expect(mocks.share).toHaveBeenCalledTimes(1);
    // 进行中两个按钮都置灰。
    expect(button?.props.disabled).toBe(true);

    await act(async () => {
      settle({ kind: "shared" });
    });
    expect(button?.props.disabled).toBe(false);
    await act(async () => renderer.unmount());
  });
});
