// 分享卡导出的卡外编排（SIGLA-917）：结果判别式 → toast 的文案 / severity / 呈现时机。
//
// 替身只有原生边界 `shareCardImage`（契约另由 shareCardImage.test 钉）与 toast 通道 `notify`；
// 编排本体（重入守卫 / 结果映反馈）跑真身。分享 sheet 操作完仍开着 ⇒ 每条反馈都必须声明
// `whileSheetOpen: "show"`，否则会被 defer-until-idle 扣到 sheet 关闭（SIGLA-917 根因）。
import { act, createElement } from "react";
import { createRoot, type Root } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ShareCardExportOutcome, ShareCardTarget } from "./shareCardImage";
import { useShareCardExport, type ShareCardExport } from "./useShareCardExport";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  saveShareCardImage: vi.fn(),
  shareCardImageViaSystemSheet: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("./shareCardImage", () => ({
  saveShareCardImage: mocks.saveShareCardImage,
  shareCardImageViaSystemSheet: mocks.shareCardImageViaSystemSheet,
}));
vi.mock("../feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});

const SHOW = { whileSheetOpen: "show" } as const;
const target = { nodeHandle: 1 } as unknown as ShareCardTarget;

let mounted: Root | undefined;

/** hook 返回值挂在宿主节点 props 上，测试从渲染树读（不在 render 里写外部变量）。 */
function Probe({ readTarget }: { readonly readTarget: () => ShareCardTarget | null }) {
  return createElement("Probe", { exporter: useShareCardExport(readTarget) });
}

async function mount(readTarget: () => ShareCardTarget | null = () => target): Promise<Root> {
  const renderer = createRoot();
  await act(async () => renderer.render(<Probe readTarget={readTarget} />));
  mounted = renderer;
  return renderer;
}

function exporter(): ShareCardExport {
  const [probe] = mounted?.container.queryAll((element) => element.type === "Probe") ?? [];
  if (probe === undefined) throw new Error("Probe not mounted");
  return (probe.props as { exporter: ShareCardExport }).exporter;
}

async function press(action: "saveImage" | "shareImage") {
  await act(async () => {
    exporter()[action]();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mounted = undefined;
});

describe("useShareCardExport 反馈：sheet 开着也立即发布 + severity 对语义", () => {
  it.each([
    ["saved", "Image saved to your photos", "success"],
    ["permissionDenied", "Allow photo access in Settings to save the image", "warning"],
    ["captureFailed", "The image couldn't be created. Please try again.", "error"],
    ["saveFailed", "The image couldn't be saved. Please try again.", "error"],
  ] as const)("存图 %s → %s（%s）", async (kind, message, severity) => {
    mocks.saveShareCardImage.mockResolvedValue({ kind } satisfies ShareCardExportOutcome);
    const renderer = await mount();
    await press("saveImage");
    expect(mocks.saveShareCardImage).toHaveBeenCalledExactlyOnceWith(target);
    expect(mocks.notify).toHaveBeenCalledExactlyOnceWith(message, severity, SHOW);
    await act(async () => renderer.unmount());
  });

  it("分享失败 → error toast，立即发布", async () => {
    mocks.shareCardImageViaSystemSheet.mockResolvedValue({ kind: "shareFailed" });
    const renderer = await mount();
    await press("shareImage");
    expect(mocks.notify).toHaveBeenCalledExactlyOnceWith(
      "The image couldn't be shared. Please try again.",
      "error",
      SHOW,
    );
    await act(async () => renderer.unmount());
  });

  it.each(["shared", "canceled"] as const)("分享 %s 不出反馈", async (kind) => {
    mocks.shareCardImageViaSystemSheet.mockResolvedValue({ kind });
    const renderer = await mount();
    await press("shareImage");
    expect(mocks.notify).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("卡未挂上（target 为 null）：不碰原生边界，按生成失败立即反馈", async () => {
    const renderer = await mount(() => null);
    await press("saveImage");
    expect(mocks.saveShareCardImage).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledExactlyOnceWith(
      "The image couldn't be created. Please try again.",
      "error",
      SHOW,
    );
    await act(async () => renderer.unmount());
  });
});
