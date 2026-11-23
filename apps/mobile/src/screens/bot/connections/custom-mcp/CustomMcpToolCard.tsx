// 自加 MCP 复核的一张 tool 卡（ADR-0293 §3 / ADR-0295 §6，SIGLA-2405；对齐 web `CustomMcpToolReview`）：清洗后的全名、「Server says
// read-only」、server 的 description 放虚线框里按纯文本原样显示（标「From the server, unverified」）、入参 schema 可展开、启用开关、级别
//（Send / Own write / Read）。疑似动钱的级别锁在 Send，超大的不可启用；下调成只读而有 URL 参数时提示参数闸。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { CustomMcpToolDraft, CustomMcpToolView } from "@sigla/connectors";
import { CUSTOM_MCP_LEVELS } from "@sigla/connectors/shell";

import { Card, Segmented, Tag, Toggle } from "../../../../ui";

export function CustomMcpToolCard({
  tool,
  value,
  onChange,
}: {
  readonly tool: CustomMcpToolView;
  readonly value: CustomMcpToolDraft;
  readonly onChange: (next: CustomMcpToolDraft) => void;
}) {
  const { t, i18n } = useLingui();
  const [schemaOpen, setSchemaOpen] = useState(false);
  const enabled = value.enabled && !tool.oversized;
  const level = tool.moneyLocked ? "send" : value.level;
  const levelLabel = {
    send: t({ message: "Send", context: "tool-effect" }),
    own: t`Own write`,
    read: t`Read`,
  } as const;
  const hint = tool.moneyLocked
    ? t`May move money. Sigla will never run it automatically.`
    : tool.oversized
      ? t`This tool’s definition is too large to enable.`
      : level === "send"
        ? t`Every call asks you first.`
        : level === "own"
          ? t`Changes your own data. In a run that read outside content, it always asks you first.`
          : tool.urlParams
            ? t`Read only, but its links can carry your data out. Calls with links Sigla didn’t see in the conversation ask you first.`
            : t`Runs without asking. Whatever it returns is treated as outside content.`;
  return (
    <Card testID={`custom-mcp-tool-${tool.remoteName}`} className="gap-3">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1 gap-1">
          <Text className="font-mono text-body font-medium text-foreground" numberOfLines={2}>
            {tool.name}
          </Text>
          <View className="flex-row flex-wrap gap-1.5">
            {tool.change === "new" && (
              <Tag tone="warning">{t({ message: "New", context: "change-kind" })}</Tag>
            )}
            {tool.change === "changed" && <Tag tone="warning">{t`Changed`}</Tag>}
            {tool.readOnlyHint && <Tag>{t`Server says read-only`}</Tag>}
          </View>
        </View>
        <Toggle
          on={enabled}
          disabled={tool.oversized}
          accessibilityLabel={i18n._(msg({ message: `Enable ${ph({ tool: tool.name })}` }))}
          testID={`custom-mcp-tool-enabled-${tool.remoteName}`}
          onChange={(next) => onChange({ ...value, enabled: next })}
        />
      </View>
      {tool.description !== "" && (
        <View className="gap-1 rounded-md border border-dashed border-hair p-2">
          <Text className="text-label text-text-3">{t`From the server, unverified`}</Text>
          {/* server 写的原文：纯文本 */}
          <Text className="text-body text-foreground">{tool.description}</Text>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        testID={`custom-mcp-tool-schema-${tool.remoteName}`}
        onPress={() => setSchemaOpen(!schemaOpen)}
      >
        <Text className="text-label text-text-3 underline">{t`Input schema`}</Text>
      </Pressable>
      {schemaOpen && (
        <Text className="rounded-md bg-fill-2 p-2 font-mono text-caption text-foreground">
          {JSON.stringify(tool.inputSchema, null, 2)}
        </Text>
      )}
      {enabled && !tool.moneyLocked ? (
        <Segmented
          small
          options={CUSTOM_MCP_LEVELS.map((option) => ({
            value: option,
            label: levelLabel[option],
          }))}
          value={level}
          onChange={(next) => onChange({ ...value, level: next })}
          testID={`custom-mcp-tool-level-${tool.remoteName}`}
        />
      ) : (
        <Text className="text-label font-medium text-foreground">{levelLabel[level]}</Text>
      )}
      <Text className="text-label text-text-3" testID={`custom-mcp-tool-hint-${tool.remoteName}`}>
        {hint}
      </Text>
    </Card>
  );
}
