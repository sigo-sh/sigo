import type { PasteResult } from "./contract.ts";
import { MAX_TERMINAL_IMAGE_BYTES } from "./image-paste-contract.ts";

export class ImagePasteFailure extends Error {}

export const terminalImageNotice = {
  unavailable: "未能上传图片。当前终端连接尚未就绪或不支持图片粘贴。",
  changed: "未能粘贴图片。终端状态已变化，请重试。",
  unknown: "无法确认图片路径是否送达。请先检查终端。",
  unsent: "图片已上传，但路径没有写入终端。",
  failed: "未能完成图片上传。路径没有写入终端。",
};

const imageNotice = {
  tooLarge: "未能上传图片。单张图片不能超过 8 MiB。",
  empty: "未能上传图片。剪贴板中的图片为空。",
  invalid: "未能上传图片。图片格式无效或不受支持。",
  pathInvalid: "图片已上传，但目标机返回的路径无法粘贴。",
};

/** 发起上传前的大小核对（HTTP 与数据通道共用）。 */
export function checkTerminalImageSize(size: number): void {
  if (size > MAX_TERMINAL_IMAGE_BYTES) throw new ImagePasteFailure(imageNotice.tooLarge);
  if (!size) throw new ImagePasteFailure(imageNotice.empty);
}

/**
 * 数据通道 paste 记录的结果（ADR-0028，SIGO-288）→ 与 HTTP 上传同一组反馈：写入与否按 written / unsent 返回，
 * 上传、格式、路径失败抛 {@link ImagePasteFailure}（文案同 HTTP 路径）。
 */
export function terminalImagePasteResult(result: PasteResult): "written" | "unsent" {
  switch (result) {
    case "done":
      return "written";
    case "rejected":
      return "unsent";
    case "unsupported":
      throw new ImagePasteFailure(terminalImageNotice.unavailable);
    case "invalid":
      throw new ImagePasteFailure(imageNotice.invalid);
    case "path_invalid":
      throw new ImagePasteFailure(imageNotice.pathInvalid);
    case "failed":
      throw new ImagePasteFailure(terminalImageNotice.failed);
  }
}
export {
  MountUplink,
  type TakeAnswer,
  type UplinkImage,
  type UplinkReceipt,
} from "./mount-uplink.ts";
