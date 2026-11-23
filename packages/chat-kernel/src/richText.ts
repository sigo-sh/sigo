// 三种会话共用的富文本 AST（ADR-0365 §1）：块（段落 / 标题 / 列表 / 表格）+ 行内（文字 / 粗体 / entity）。
// **类型上没有 src / 远程资源**：ADR-0211 §4「只含文字的 AST」从 bot 专属扩到私信与群聊，渲染器从类型上拿不到可加载的东西。
// 块形状与 bot 受限 markdown 解析器（`parseChatMarkdown`，SIG-247 已迁入本包）的输出对齐，另加 entity 行内节点。
import { validEntitiesOf, type Entity } from "./entity";

export type RichInline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "bold"; readonly text: string }
  | { readonly kind: "entity"; readonly text: string; readonly entity: Entity };

export type RichTableAlign = "none" | "left" | "center" | "right";

export interface RichListItem {
  /** 有序列表的原文数字（不重编号）；无序列表为 null。 */
  readonly marker: string | null;
  readonly inlines: readonly RichInline[];
}

export type RichBlock =
  | { readonly kind: "paragraph"; readonly inlines: readonly RichInline[] }
  | { readonly kind: "heading"; readonly inlines: readonly RichInline[] }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly RichListItem[] }
  | {
      readonly kind: "table";
      readonly align: readonly RichTableAlign[];
      readonly header: readonly (readonly RichInline[])[];
      readonly rows: readonly (readonly (readonly RichInline[])[])[];
    };

export type RichText = readonly RichBlock[];

/**
 * 人写的消息：纯文本 + entities → 单段落 RichText（人写的消息不解析 markdown，ADR-0211 §5；换行原样留在文字里，渲染器保留空白）。
 * 不合法 / 重叠 / 越界的 entity 按 `validEntitiesOf` 丢掉，那一段退回普通文字。空串 → 空 RichText。
 */
export function richTextFromPlain(text: string, entities: readonly Entity[] = []): RichText {
  if (text === "") return [];
  const inlines: RichInline[] = [];
  let cursor = 0;
  for (const entity of validEntitiesOf(text, entities)) {
    if (entity.start > cursor)
      inlines.push({ kind: "text", text: text.slice(cursor, entity.start) });
    inlines.push({ kind: "entity", text: text.slice(entity.start, entity.end), entity });
    cursor = entity.end;
  }
  if (cursor < text.length) inlines.push({ kind: "text", text: text.slice(cursor) });
  return [{ kind: "paragraph", inlines }];
}

function inlinesText(inlines: readonly RichInline[]): string {
  return inlines.map((inline) => inline.text).join("");
}

/**
 * RichText 里的全部 entity（编辑时回填输入框用，SIG-255）：实体只出现在段落 / 标题的行内，
 * 列表与表格暂不携带 entity。按出现顺序原样返回，区间与 `plainTextOf` 的正文同口径。
 */
export function richTextEntitiesOf(text: RichText): Entity[] {
  return text.flatMap((block) =>
    block.kind === "paragraph" || block.kind === "heading"
      ? block.inlines.flatMap((inline) => (inline.kind === "entity" ? [inline.entity] : []))
      : [],
  );
}

/** RichText 的纯文字（复制 / 引用摘录 / 无障碍标签用）：块之间换行，表格单元格用制表符。 */
export function plainTextOf(text: RichText): string {
  return text
    .map((block) => {
      switch (block.kind) {
        case "paragraph":
        case "heading":
          return inlinesText(block.inlines);
        case "list":
          return block.items
            .map(
              (item) =>
                `${item.marker === null ? "-" : `${item.marker}.`} ${inlinesText(item.inlines)}`,
            )
            .join("\n");
        case "table":
          return [block.header, ...block.rows]
            .map((row) => row.map(inlinesText).join("\t"))
            .join("\n");
      }
    })
    .join("\n");
}
