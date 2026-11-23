// 唯一的消息正文渲染器（ADR-0365 §4 / §10）：只认 `@sigla/chat-kernel` 的 RichText AST——类型上没有 src / 远程资源，
// 这里也不产出任何 `<a href>` / `<img>`：链接是 button，点开交给壳（壳经跳转页确认域名，SIGLA-2146）。
import type { ReactNode } from "react";

import type { Entity, RichBlock, RichInline, RichText as RichTextAst } from "@sigla/chat-kernel";
import { cn } from "@sigla/uikit";

/** 行内内容的长度签名：AST 不重排，key 只求同一节点跨渲染稳定。 */
function inlinesSignature(inlines: readonly RichInline[]): string {
  return inlines.map((inline) => `${inline.kind}:${inline.text.length}`).join(",");
}

/** 块级内容签名：块不可重排，签名 + 出现序号即可作稳定 key。 */
function inlinesSignatureOfBlock(block: RichBlock): string {
  if (block.kind === "list")
    return block.items
      .map((item) => `${item.marker ?? "•"}:${inlinesSignature(item.inlines)}`)
      .join("|");
  if (block.kind === "table")
    return [block.header, ...block.rows]
      .map((row) => row.map((cell) => inlinesSignature(cell)).join("/"))
      .join("|");
  return inlinesSignature(block.inlines);
}

/**
 * 内容派生的稳定 key（react-doctor no-array-index-as-key）：块 / 行 / 单元格不可重排，
 * 用内容签名，同签名的重复节点补出现序号，避免拿数组下标当 key。
 */
function contentKeys(signatures: readonly string[]): readonly string[] {
  const counts = new Map<string, number>();
  return signatures.map((signature) => {
    const occurrence = counts.get(signature) ?? 0;
    counts.set(signature, occurrence + 1);
    return `${signature}#${occurrence}`;
  });
}

export interface RichTextProps {
  readonly text: RichTextAst;
  /** 气泡底色：自己的消息在主色上，提及只加粗不换色。 */
  readonly tone?: "mine" | "theirs";
  /** 点开一个 entity（链接 / 提及 / 币种 / 技能）；缺省 = 全部只读不可点。 */
  readonly onOpenEntity?: (entity: Entity) => void;
  /**
   * 这个 entity 当前能不能点（缺省 = 能）。币种标签要看它在不在当前网络的市场清单里：
   * 不存在的币（或元数据还没到）保持普通文字，不做成按钮（SIG-251）。
   */
  readonly isEntityOpenable?: (entity: Entity) => boolean;
}

function EntityInline({
  inline,
  tone,
  onOpenEntity,
  isEntityOpenable,
}: {
  readonly inline: Extract<RichInline, { kind: "entity" }>;
  readonly tone: "mine" | "theirs";
  readonly onOpenEntity: ((entity: Entity) => void) | undefined;
  readonly isEntityOpenable: ((entity: Entity) => boolean) | undefined;
}) {
  const { entity } = inline;
  if (entity.kind === "mention")
    return (
      <span
        data-testid={entity.self === true ? "chat-mention-self" : "chat-mention"}
        className={cn(
          "font-medium",
          tone === "theirs" &&
            entity.self === true &&
            "bg-primary/15 text-primary rounded-control px-0.5",
          tone === "theirs" && entity.self !== true && "text-primary",
        )}
      >
        {inline.text}
      </span>
    );
  if (onOpenEntity === undefined || isEntityOpenable?.(entity) === false)
    return <span>{inline.text}</span>;
  return (
    // eslint-disable-next-line no-restricted-syntax -- 行内 entity 必须贴着正文排版（uikit Button 有固定高度 / 内边距）；刻意不用 <a>，避免中键 / 右键绕过跳转页
    <button
      type="button"
      data-testid={`chat-entity-${entity.kind}`}
      className={cn(
        "cursor-pointer",
        entity.kind === "link" ? "underline underline-offset-2" : "font-medium",
        entity.kind !== "link" && tone === "theirs" && "text-primary",
      )}
      onClick={() => onOpenEntity(entity)}
    >
      {inline.text}
    </button>
  );
}

function Inlines({
  inlines,
  tone,
  onOpenEntity,
  isEntityOpenable,
}: {
  readonly inlines: readonly RichInline[];
  readonly tone: "mine" | "theirs";
  readonly onOpenEntity: ((entity: Entity) => void) | undefined;
  readonly isEntityOpenable: ((entity: Entity) => boolean) | undefined;
}) {
  let offset = 0;
  return inlines.map((inline) => {
    const key = `${inline.kind}:${offset}`;
    offset += inline.text.length;
    if (inline.kind === "text") return <span key={key}>{inline.text}</span>;
    if (inline.kind === "bold")
      return (
        <strong key={key} className="font-semibold">
          {inline.text}
        </strong>
      );
    return (
      <EntityInline
        key={key}
        inline={inline}
        tone={tone}
        onOpenEntity={onOpenEntity}
        isEntityOpenable={isEntityOpenable}
      />
    );
  });
}

function Block({
  block,
  tone,
  onOpenEntity,
  isEntityOpenable,
}: {
  readonly block: RichBlock;
  readonly tone: "mine" | "theirs";
  readonly onOpenEntity: ((entity: Entity) => void) | undefined;
  readonly isEntityOpenable: ((entity: Entity) => boolean) | undefined;
}): ReactNode {
  const inlinesOf = (inlines: readonly RichInline[]) => (
    <Inlines
      inlines={inlines}
      tone={tone}
      onOpenEntity={onOpenEntity}
      isEntityOpenable={isEntityOpenable}
    />
  );
  switch (block.kind) {
    case "paragraph":
      return <p className="break-words whitespace-pre-wrap">{inlinesOf(block.inlines)}</p>;
    case "heading":
      return <p className="font-semibold break-words">{inlinesOf(block.inlines)}</p>;
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      const itemKeys = contentKeys(
        block.items.map((item) => `${item.marker ?? "•"}:${inlinesSignature(item.inlines)}`),
      );
      return (
        <List
          className={cn("flex flex-col gap-0.5 pl-5", block.ordered ? "list-decimal" : "list-disc")}
        >
          {block.items.map((item, index) => (
            <li
              key={itemKeys[index]}
              value={item.marker === null ? undefined : Number(item.marker)}
            >
              {inlinesOf(item.inlines)}
            </li>
          ))}
        </List>
      );
    }
    case "table": {
      // 表格只在 bot 消息里出现（SIG-247 迁入时按 ADR-0211 的样式细化）；这里保证内容可读。
      const rows = [block.header, ...block.rows];
      const rowKeys = contentKeys(
        rows.map((row) => row.map((cell) => inlinesSignature(cell)).join("|")),
      );
      return (
        <div className="flex flex-col gap-0.5">
          {rows.map((row, rowIndex) => {
            const cellKeys = contentKeys(row.map((cell) => inlinesSignature(cell)));
            return (
              <div
                key={rowKeys[rowIndex]}
                className={cn("flex gap-3", rowIndex === 0 && "font-semibold")}
              >
                {row.map((cell, cellIndex) => (
                  <span key={cellKeys[cellIndex]} className="min-w-0 flex-1">
                    {inlinesOf(cell)}
                  </span>
                ))}
              </div>
            );
          })}
        </div>
      );
    }
  }
}

export function RichText({ text, tone = "theirs", onOpenEntity, isEntityOpenable }: RichTextProps) {
  const blockKeys = contentKeys(
    text.map((block) => `${block.kind}:${inlinesSignatureOfBlock(block)}`),
  );
  return (
    <div data-testid="chat-rich-text" className="flex flex-col gap-2">
      {text.map((block, index) => (
        <Block
          key={blockKeys[index]}
          block={block}
          tone={tone}
          onOpenEntity={onOpenEntity}
          isEntityOpenable={isEntityOpenable}
        />
      ))}
    </div>
  );
}
