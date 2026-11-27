import type { GalleryId } from "./catalog.ts";
import { actionEntries } from "./entries/actions.tsx";
import { chatEntries } from "./entries/chat.tsx";
import { formEntries } from "./entries/forms.tsx";
import { layoutEntries } from "./entries/layout.tsx";
import { overlayEntries } from "./entries/overlays.tsx";
import { patternEntries } from "./entries/patterns.tsx";
import type { GalleryEntry } from "./entry.ts";

// 各分组合并成完整目录：catalog 里每个 id 必须恰有一页，缺一页这里 tsc 报错。
export const GALLERY: Record<GalleryId, GalleryEntry> = {
  ...actionEntries,
  ...chatEntries,
  ...formEntries,
  ...layoutEntries,
  ...overlayEntries,
  ...patternEntries,
};
