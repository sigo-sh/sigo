/**
 * shareCardImage —— 卡面视图 → PNG 文件 → 存相册 / 系统分享（ADR-0099 决策 6 的 mobile 对应面：
 * 出图在客户端，不建服务端 OG 端点）。
 *
 * 三个原生边界各自独立、各自能失败，故**结果按判别式返回**而不是抛：调用方（`useShareCardExport`）
 * 只按 kind 映文案，不去读原生错误对象。
 *
 * 临时产物生命周期：`captureRef` 落的是 app 沙箱临时文件，**每条路径都必须走 `discardCaptured`**——
 * 存相册后该文件已无用（相册里是拷贝），系统分享面板关闭后同理。删除失败静默（下次系统清缓存兜底），
 * 但不能因为删不掉就把成功报成失败。
 */
import { Platform, Share } from "react-native";
import { captureRef } from "react-native-view-shot";
import { File } from "expo-file-system";
import * as MediaLibrary from "expo-media-library";
import * as Sharing from "expo-sharing";

/** 导出结果判别式：`canceled` 是正常结果（用户关掉了系统面板），不是失败。 */
export type ShareCardExportOutcome =
  | { readonly kind: "saved" }
  | { readonly kind: "shared" }
  | { readonly kind: "canceled" }
  | { readonly kind: "permissionDenied" }
  | { readonly kind: "captureFailed" }
  | { readonly kind: "saveFailed" }
  | { readonly kind: "shareFailed" };

/** `captureRef` 收的目标：RN 视图 ref 的 current（组件实例 / 节点句柄）。 */
export type ShareCardTarget = Parameters<typeof captureRef>[0];

/**
 * 出图倍率交给原生（默认按屏幕像素比截），只钉格式与无损质量。
 *
 * 空串 / undefined 与抛错**同等对待**：原生真回了空路径时若放行，后面就会拿它去 `new File()`
 * 和分享面板，用户看到的会是误导性的「分享失败」而不是「生成失败」。
 */
async function capture(target: ShareCardTarget): Promise<string | null> {
  try {
    const uri: string | undefined = await captureRef(target, {
      format: "png",
      quality: 1,
      result: "tmpfile",
    });
    return uri ? uri : null;
  } catch {
    return null;
  }
}

/** 删临时截图。删不掉不影响业务结果，故整段吞异常。 */
function discardCaptured(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // 沙箱临时目录由系统回收兜底：删不掉不能把一次成功的导出报成失败。
  }
}

/**
 * 存进系统照片库。**先要权限再出图**——被拒时不产生任何需要清理的临时文件。
 * 只申请 write-only（`requestPermissionsAsync(true)`）：本功能从不读用户相册。
 */
export async function saveShareCardImage(target: ShareCardTarget): Promise<ShareCardExportOutcome> {
  let permission;
  try {
    permission = await MediaLibrary.requestPermissionsAsync(true);
  } catch {
    return { kind: "permissionDenied" };
  }
  if (!permission.granted) return { kind: "permissionDenied" };

  const uri = await capture(target);
  if (uri === null) return { kind: "captureFailed" };

  try {
    // SDK 57 起包根的 `saveToLibraryAsync` 已是恒抛的 legacy 桩，走新 API `Asset.create`；
    // 原生侧只校验写权限（write-only 授权即可），与上面只申请 write-only 对得上。
    await MediaLibrary.Asset.create(uri);
    return { kind: "saved" };
  } catch {
    return { kind: "saveFailed" };
  } finally {
    discardCaptured(uri);
  }
}

/**
 * 把图交给系统分享面板。**两端各用各的 API**，因为它们的缺陷正好互补：
 *
 * - **iOS 走 RN `Share`**：`url` 字段带本地文件，图才真的作为附件出去（`message` 是文本路径，
 *   附不上图）；它的 completion handler 覆盖「选了 App 又取消」，promise 恒结算，还能区分
 *   用户是不是划走了面板。
 * - **Android 走 `expo-sharing`**：RN 的 `Share` 在 Android 分支**直接把 `url` 丢掉**（只发
 *   `EXTRA_SUBJECT`/`EXTRA_TEXT`），弹出的是个空的 text/plain 选择器、图根本没出去，而 promise
 *   仍恒 resolve 成 `sharedAction` ⇒ 静默失败。`expo-sharing` 发的是 FileProvider content URI，
 *   且在 chooser 返回后（`OnActivityResult`）才结算，故这之后删临时文件不会抢在接收方读之前。
 *   代价是拿不到「用户取消了没」——但两种结果的 UX 本就一致（都不出反馈），无损。
 *
 * 随图文字 `message`（SIGLA-915 收款分享卡的地址 + 警示）：iOS 与图同一次交给面板（双载）；
 * Android 的 `expo-sharing` 只收文件、没有文字槽，故只发图——这正是随图文字不能是唯一
 * 上下文载体的原因，卡面本身必须自足。
 */
async function presentShareSheet(
  uri: string,
  message: string | undefined,
): Promise<ShareCardExportOutcome> {
  if (Platform.OS === "ios") {
    const result = await Share.share(message === undefined ? { url: uri } : { url: uri, message });
    return result.action === Share.dismissedAction ? { kind: "canceled" } : { kind: "shared" };
  }
  await Sharing.shareAsync(uri, { mimeType: "image/png" });
  return { kind: "shared" };
}

export interface ShareCardShareOptions {
  /** 随图文字；Android 丢弃（见 `presentShareSheet`）。 */
  readonly message?: string;
}

export async function shareCardImageViaSystemSheet(
  target: ShareCardTarget,
  options: ShareCardShareOptions = {},
): Promise<ShareCardExportOutcome> {
  const uri = await capture(target);
  if (uri === null) return { kind: "captureFailed" };

  try {
    return await presentShareSheet(uri, options.message);
  } catch {
    return { kind: "shareFailed" };
  } finally {
    discardCaptured(uri);
  }
}
