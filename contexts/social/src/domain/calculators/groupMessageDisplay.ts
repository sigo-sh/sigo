// 群消息与置顶的展示派生（SIGLA-2331 照 `*-group-states` / `*-group-pins` 稿）：墓碑分两种文案、置顶预览三态。
// 两壳只按结果选文案。

/** 墓碑：作者删除 = `deleted`（Message deleted）；staff 处置删除 = `removed`（Removed by a moderator）。 */
export type GroupMessageTombstone = "deleted" | "removed";

export function groupMessageTombstoneOf(item: {
  readonly unsent: boolean;
  readonly moderation?: "visible" | "held" | "removed";
}): GroupMessageTombstone | null {
  if (!item.unsent) return null;
  return item.moderation === "removed" ? "removed" : "deleted";
}

/** 置顶条 / 置顶列表一行的预览：原消息已删、纯图片（Photo 占位）、正文快照。 */
export type GroupPinPreview =
  | { readonly kind: "deleted" }
  | { readonly kind: "photo"; readonly count: number }
  | { readonly kind: "text"; readonly text: string };

export function groupPinPreviewOf(pin: {
  readonly body: string | null;
  readonly deleted?: boolean;
  readonly imageCount?: number;
}): GroupPinPreview {
  if (pin.deleted === true) return { kind: "deleted" };
  if (pin.body !== null && pin.body !== "") return { kind: "text", text: pin.body };
  const count = pin.imageCount ?? 0;
  return count > 0 ? { kind: "photo", count } : { kind: "deleted" };
}
