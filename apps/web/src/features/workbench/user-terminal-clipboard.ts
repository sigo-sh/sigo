import {
  MAX_TERMINAL_IMAGE_BYTES,
  terminalImageTypes,
  terminalImageTypeSchema,
  type TerminalImageType,
} from "@sigo/terminals/contract";
import { z } from "zod";

import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import { ImagePasteFailure } from "./terminal-image-paste.ts";

const clipboardText = z.string();
const nativePaste = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: clipboardText }),
  z.object({ kind: z.literal("too-large") }),
  z.object({
    kind: z.literal("image"),
    type: terminalImageTypeSchema,
    bytes: z.instanceof(Uint8Array).refine((value) => value.byteLength <= MAX_TERMINAL_IMAGE_BYTES),
  }),
]);

export function userTerminalClipboard(desktop: DesktopWorkbench | undefined) {
  if (desktop) {
    const native = desktop.clipboard;
    if (!native) return;
    return {
      async read(): Promise<string | Blob> {
        const result = nativePaste.parse(await native.read());
        if (result.kind === "text") return result.text;
        if (result.kind === "too-large")
          throw new ImagePasteFailure("未能上传图片。单张图片不能超过 8 MiB。");
        return new Blob([new Uint8Array(result.bytes)], { type: result.type });
      },
      readText: async () => clipboardText.parse(await native.readText()),
      writeText: (text: string) => native.writeText(text),
    };
  }
  const clipboard = navigator.clipboard;
  if (!clipboard) return;
  return {
    async read(): Promise<string | Blob> {
      if (!clipboard.read) return clipboard.readText();
      const items = await clipboard.read();
      for (const item of items) {
        const type = terminalImageTypes.find((candidate) => item.types.includes(candidate));
        if (type) return item.getType(type);
      }
      const text = items.find((item) => item.types.includes("text/plain"));
      return text ? (await text.getType("text/plain")).text() : "";
    },
    readText: () => clipboard.readText(),
    writeText: (text: string) => clipboard.writeText(text),
  };
}

const typeByExtension: Record<string, TerminalImageType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export function clipboardEventImage(data: DataTransfer | null) {
  for (const file of data?.files ?? []) {
    const type = terminalImageTypeSchema.safeParse(file.type);
    if (type.success) return file;
    if (file.type && file.type !== "application/octet-stream") continue;
    const extension = file.name.split(".").at(-1)?.toLowerCase();
    const inferred =
      extension && Object.hasOwn(typeByExtension, extension) && typeByExtension[extension];
    if (inferred) return file.slice(0, file.size, inferred);
  }
}

export function clipboardFailure(
  action: "copy" | "paste",
  desktop: boolean,
  reason: "unavailable" | "failed",
): string {
  const label = action === "copy" ? "复制" : "粘贴";
  const access = action === "copy" ? "写入" : "读取";
  const failure =
    reason === "unavailable"
      ? `当前宿主无法${access}系统剪贴板。`
      : `系统剪贴板${access}失败，请检查权限。`;
  const fallback = desktop ? "试试系统编辑菜单" : "试试终端右键菜单";
  const systemPaste =
    !desktop && action === "paste"
      ? `也可在终端输入区按系统粘贴键（${/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘V" : "Ctrl+V"}）。`
      : "";
  return `未能${label}。${failure}${fallback}中的「${label}」。${systemPaste}`;
}
