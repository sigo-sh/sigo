// 分享卡导出的三个原生边界（SIGLA-508）：出图 / 存相册 / 系统分享。
//
// 本文件钉的是**结果判别式与临时文件生命周期**——每条路径回哪个 kind、临时截图有没有被清掉。
// 原生模块一律替身：`captureRef` / MediaLibrary / RN `Share` 在 node 下没有实现，
// 真跑它们只能证明 mock 会不会写，证不了编排。
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  captureRef: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  createAsset: vi.fn(),
  share: vi.fn(),
  shareAsync: vi.fn(),
  deleted: [] as string[],
  fileExists: true,
  deleteThrows: false,
  platform: "ios" as "ios" | "android",
}));

vi.mock("react-native-view-shot", () => ({ captureRef: mocks.captureRef }));
// SDK 57 起包根的 `saveToLibraryAsync` 是恒抛的 legacy 桩（SIGLA-915 实测：存图从未成功过），
// 存图走新 API `Asset.create`；替身只给新 API，谁退回 legacy 调用，这里就直接 undefined 报错。
vi.mock("expo-media-library", () => ({
  requestPermissionsAsync: mocks.requestPermissionsAsync,
  Asset: { create: mocks.createAsset },
}));
vi.mock("expo-file-system", () => ({
  File: class {
    readonly uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return mocks.fileExists;
    }
    delete() {
      if (mocks.deleteThrows) throw new Error("locked");
      mocks.deleted.push(this.uri);
    }
  },
}));
vi.mock("react-native", () => ({
  // `Platform.OS` 用 getter：分享路径按平台分叉，用例要能逐条切平台。
  Platform: {
    get OS() {
      return mocks.platform;
    },
  },
  Share: {
    share: mocks.share,
    dismissedAction: "dismissedAction",
    sharedAction: "sharedAction",
  },
}));
vi.mock("expo-sharing", () => ({ shareAsync: mocks.shareAsync }));

const { saveShareCardImage, shareCardImageViaSystemSheet } = await import("./shareCardImage");

/** `captureRef` 的目标只被透传，用例不关心它的形状。 */
const TARGET = {} as Parameters<typeof saveShareCardImage>[0];
const URI = "file:///tmp/sigla-share.png";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deleted.length = 0;
  mocks.fileExists = true;
  mocks.deleteThrows = false;
  mocks.platform = "ios";
  mocks.captureRef.mockResolvedValue(URI);
  mocks.requestPermissionsAsync.mockResolvedValue({ granted: true });
  mocks.createAsset.mockResolvedValue(undefined);
  mocks.share.mockResolvedValue({ action: "sharedAction" });
  mocks.shareAsync.mockResolvedValue(undefined);
});

describe("saveShareCardImage", () => {
  it("成功：只申请 write-only 权限、把出的图交给相册、清掉临时截图", async () => {
    await expect(saveShareCardImage(TARGET)).resolves.toEqual({ kind: "saved" });

    expect(mocks.requestPermissionsAsync).toHaveBeenCalledWith(true);
    expect(mocks.createAsset).toHaveBeenCalledWith(URI);
    expect(mocks.deleted).toEqual([URI]);
  });

  it("权限被拒：不出图（不留待清理的临时文件）、回 permissionDenied", async () => {
    mocks.requestPermissionsAsync.mockResolvedValue({ granted: false });

    await expect(saveShareCardImage(TARGET)).resolves.toEqual({ kind: "permissionDenied" });

    expect(mocks.captureRef).not.toHaveBeenCalled();
    expect(mocks.createAsset).not.toHaveBeenCalled();
    expect(mocks.deleted).toEqual([]);
  });

  it("权限查询本身抛错也按 permissionDenied 收，不冒泡崩交易页", async () => {
    mocks.requestPermissionsAsync.mockRejectedValue(new Error("no photos service"));

    await expect(saveShareCardImage(TARGET)).resolves.toEqual({ kind: "permissionDenied" });
    expect(mocks.captureRef).not.toHaveBeenCalled();
  });

  it("出图失败：回 captureFailed，不去碰相册", async () => {
    mocks.captureRef.mockRejectedValue(new Error("snapshot failed"));

    await expect(saveShareCardImage(TARGET)).resolves.toEqual({ kind: "captureFailed" });
    expect(mocks.createAsset).not.toHaveBeenCalled();
  });

  it("写相册失败：回 saveFailed，且已出的临时截图照样清掉（不留垃圾）", async () => {
    mocks.createAsset.mockRejectedValue(new Error("disk full"));

    await expect(saveShareCardImage(TARGET)).resolves.toEqual({ kind: "saveFailed" });
    expect(mocks.deleted).toEqual([URI]);
  });

  it("临时文件删不掉不改判结果（系统缓存回收兜底）", async () => {
    mocks.deleteThrows = true;

    await expect(saveShareCardImage(TARGET)).resolves.toEqual({ kind: "saved" });
  });
});

describe("shareCardImageViaSystemSheet", () => {
  it("iOS：以 url 字段把本地图交给系统面板（message 走文本路径附不上图），并清临时截图", async () => {
    await expect(shareCardImageViaSystemSheet(TARGET)).resolves.toEqual({ kind: "shared" });

    expect(mocks.share).toHaveBeenCalledWith({ url: URI });
    expect(mocks.deleted).toEqual([URI]);
  });

  it("iOS 带文字：url 与 message 同一次交给系统面板（图 + 文字双载，SIGLA-915）", async () => {
    await expect(
      shareCardImageViaSystemSheet(TARGET, { message: "deposit here" }),
    ).resolves.toEqual({
      kind: "shared",
    });

    expect(mocks.share).toHaveBeenCalledWith({ url: URI, message: "deposit here" });
  });

  it("用户取消：回 canceled（正常结果，不是失败）并清临时截图", async () => {
    mocks.share.mockResolvedValue({ action: "dismissedAction" });

    await expect(shareCardImageViaSystemSheet(TARGET)).resolves.toEqual({ kind: "canceled" });
    expect(mocks.deleted).toEqual([URI]);
  });

  it("系统面板真失败：回 shareFailed 并清临时截图", async () => {
    mocks.share.mockRejectedValue(new Error("activity failed"));

    await expect(shareCardImageViaSystemSheet(TARGET)).resolves.toEqual({ kind: "shareFailed" });
    expect(mocks.deleted).toEqual([URI]);
  });

  it("出图失败：回 captureFailed，不弹系统面板", async () => {
    mocks.captureRef.mockRejectedValue(new Error("snapshot failed"));

    await expect(shareCardImageViaSystemSheet(TARGET)).resolves.toEqual({ kind: "captureFailed" });
    expect(mocks.share).not.toHaveBeenCalled();
  });

  it.each([undefined, ""])(
    "原生回了空路径（%o）也按 captureFailed 收：放行会把「生成失败」误报成「分享失败」",
    async (empty) => {
      mocks.captureRef.mockResolvedValue(empty);

      await expect(shareCardImageViaSystemSheet(TARGET)).resolves.toEqual({
        kind: "captureFailed",
      });
      expect(mocks.share).not.toHaveBeenCalled();
      expect(mocks.deleted).toEqual([]);
    },
  );

  it("Android 走 expo-sharing 的 content URI，不碰 RN Share（后者会把 url 丢掉、图发不出去）", async () => {
    mocks.platform = "android";

    await expect(shareCardImageViaSystemSheet(TARGET)).resolves.toEqual({ kind: "shared" });

    expect(mocks.shareAsync).toHaveBeenCalledWith(URI, { mimeType: "image/png" });
    expect(mocks.share).not.toHaveBeenCalled();
    expect(mocks.deleted).toEqual([URI]);
  });

  it("Android 带文字：expo-sharing 只收文件，仍只发图（文字面由卡面本身承载）", async () => {
    mocks.platform = "android";

    await expect(
      shareCardImageViaSystemSheet(TARGET, { message: "deposit here" }),
    ).resolves.toEqual({
      kind: "shared",
    });

    expect(mocks.shareAsync).toHaveBeenCalledWith(URI, { mimeType: "image/png" });
    expect(mocks.share).not.toHaveBeenCalled();
  });

  it("Android 分享失败同样收成 shareFailed 并清临时截图", async () => {
    mocks.platform = "android";
    mocks.shareAsync.mockRejectedValue(new Error("no activity"));

    await expect(shareCardImageViaSystemSheet(TARGET)).resolves.toEqual({ kind: "shareFailed" });
    expect(mocks.deleted).toEqual([URI]);
  });
});
