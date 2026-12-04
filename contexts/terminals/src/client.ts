import type { PasteResult } from "./contract.ts";
import { MAX_TERMINAL_IMAGE_BYTES } from "./image-paste-contract.ts";

export class ImagePasteFailure extends Error {}

export const terminalImageNotice = {
  unavailable:
    "Could not upload image. The terminal connection is not ready or does not support image paste.",
  changed: "Could not paste image. The terminal state changed; please try again.",
  unknown: "Could not confirm whether the image path was delivered. Check the terminal first.",
  unsent: "Image uploaded, but its path was not written to the terminal.",
  failed: "Could not finish uploading the image. Its path was not written to the terminal.",
};

const imageNotice = {
  tooLarge: "Could not upload image. Images must be 8 MiB or smaller.",
  empty: "Could not upload image. The clipboard image is empty.",
  invalid: "Could not upload image. The image format is invalid or unsupported.",
  pathInvalid: "Image uploaded, but the path returned by the target machine cannot be pasted.",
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
