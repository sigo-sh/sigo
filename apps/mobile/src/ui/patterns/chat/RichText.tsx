// 唯一的消息正文渲染器（统一聊天界面 ADR-0365 §4 / §10，mobile）：只认 `@sigla/chat-kernel` 的 RichText AST——
// 类型上没有 src / 远程资源，这里也不产出 `Image` / 裸 URL 打开：链接是带 onPress 的 Text，点开交给壳。
// 度量承 `mobile-bot-chat`：正文 16 / 行高 23–24，气泡主色上用反色文字。
import { Text, View } from "react-native";

import type { Entity, RichBlock, RichInline, RichText as RichTextAst } from "./chatTypes";

type Tone = "mine" | "theirs";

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

const TEXT: Record<Tone, string> = {
  mine: "leading-[23px] text-primary-foreground",
  theirs: "leading-[24px] text-foreground",
};

function EntityInline({
  inline,
  tone,
  onOpenEntity,
  isEntityOpenable,
}: {
  readonly inline: Extract<RichInline, { kind: "entity" }>;
  readonly tone: Tone;
  readonly onOpenEntity: ((entity: Entity) => void) | undefined;
  readonly isEntityOpenable: ((entity: Entity) => boolean) | undefined;
}) {
  const { entity } = inline;
  if (entity.kind === "mention")
    return (
      <Text
        testID={entity.self === true ? "chat-mention-self" : "chat-mention"}
        className={`font-semibold ${tone === "theirs" ? "text-primary" : ""}`}
      >
        {inline.text}
      </Text>
    );
  if (onOpenEntity === undefined || isEntityOpenable?.(entity) === false)
    return <Text testID={`chat-entity-${entity.kind}`}>{inline.text}</Text>;
  return (
    <Text
      testID={`chat-entity-${entity.kind}`}
      accessibilityRole={entity.kind === "link" ? "link" : "button"}
      onPress={() => onOpenEntity(entity)}
      className={`${entity.kind === "link" ? "underline" : "font-semibold"} ${
        entity.kind !== "link" && tone === "theirs" ? "text-primary" : ""
      }`}
      style={entity.kind === "link" ? { textDecorationLine: "underline" } : undefined}
    >
      {inline.text}
    </Text>
  );
}

function Inlines({
  inlines,
  tone,
  onOpenEntity,
  isEntityOpenable,
}: {
  readonly inlines: readonly RichInline[];
  readonly tone: Tone;
  readonly onOpenEntity: ((entity: Entity) => void) | undefined;
  readonly isEntityOpenable: ((entity: Entity) => boolean) | undefined;
}) {
  // key 用行内起点偏移（内容派生，不随数组下标漂移）；先在渲染输出之前算完，避免在 JSX 回调里改局部变量。
  const keyed: { readonly inline: RichInline; readonly key: string }[] = [];
  let offset = 0;
  for (const inline of inlines) {
    keyed.push({ inline, key: `${inline.kind}:${offset}` });
    offset += inline.text.length;
  }
  return (
    <>
      {keyed.map(({ inline, key }) => {
        if (inline.kind === "text") return <Text key={key}>{inline.text}</Text>;
        if (inline.kind === "bold")
          return (
            <Text key={key} className="font-semibold">
              {inline.text}
            </Text>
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
      })}
    </>
  );
}

function Block({
  block,
  tone,
  onOpenEntity,
  isEntityOpenable,
}: {
  readonly block: RichBlock;
  readonly tone: Tone;
  readonly onOpenEntity: ((entity: Entity) => void) | undefined;
  readonly isEntityOpenable: ((entity: Entity) => boolean) | undefined;
}) {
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
      return (
        <Text className={`text-title font-normal ${TEXT[tone]}`}>{inlinesOf(block.inlines)}</Text>
      );
    case "heading":
      return (
        <Text className={`text-title font-semibold ${TEXT[tone]}`}>{inlinesOf(block.inlines)}</Text>
      );
    case "list": {
      const itemKeys = contentKeys(
        block.items.map((item) => `${item.marker ?? "•"}:${inlinesSignature(item.inlines)}`),
      );
      return (
        <View className="gap-1">
          {block.items.map((item, index) => (
            <View key={itemKeys[index]} className="flex-row gap-1.5">
              <Text className={`text-title font-normal ${TEXT[tone]}`}>
                {item.marker === null ? "•" : `${item.marker}.`}
              </Text>
              <Text className={`flex-1 text-title font-normal ${TEXT[tone]}`}>
                {inlinesOf(item.inlines)}
              </Text>
            </View>
          ))}
        </View>
      );
    }
    case "table": {
      const rows = [block.header, ...block.rows];
      const rowKeys = contentKeys(
        rows.map((row) => row.map((cell) => inlinesSignature(cell)).join("|")),
      );
      return (
        <View className="gap-1">
          {rows.map((row, rowIndex) => {
            const cellKeys = contentKeys(row.map((cell) => inlinesSignature(cell)));
            return (
              <View key={rowKeys[rowIndex]} className="flex-row gap-3">
                {row.map((cell, cellIndex) => (
                  <Text
                    key={cellKeys[cellIndex]}
                    className={`min-w-0 flex-1 text-title font-normal ${
                      rowIndex === 0 ? "font-semibold " : ""
                    }${TEXT[tone]}`}
                  >
                    {inlinesOf(cell)}
                  </Text>
                ))}
              </View>
            );
          })}
        </View>
      );
    }
  }
}

export function RichText({
  text,
  tone = "theirs",
  onOpenEntity,
  isEntityOpenable,
}: {
  readonly text: RichTextAst;
  /** 气泡底色：自己的消息在主色上，提及只加粗不换色。 */
  readonly tone?: Tone;
  /** 点开一个 entity（链接 / 提及 / 币种 / 技能）；缺省 = 全部只读不可点。 */
  readonly onOpenEntity?: (entity: Entity) => void;
  /**
   * 这个 entity 当前能不能点（缺省 = 能）。币种标签要看它在不在当前网络的市场清单里：
   * 不存在的币（或元数据还没到）保持普通文字，不做成可点（SIG-251）。
   */
  readonly isEntityOpenable?: (entity: Entity) => boolean;
}) {
  const blockKeys = contentKeys(
    text.map((block) => `${block.kind}:${inlinesSignatureOfBlock(block)}`),
  );
  return (
    <View testID="chat-rich-text" className="gap-2">
      {text.map((block, index) => (
        <Block
          key={blockKeys[index]}
          block={block}
          tone={tone}
          onOpenEntity={onOpenEntity}
          isEntityOpenable={isEntityOpenable}
        />
      ))}
    </View>
  );
}
