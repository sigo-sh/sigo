// 自加 MCP 的逐 tool 复核（ADR-0293 §3 / ADR-0295 §6，SIGLA-2405）：添加、复核页、diff 复核共用。每个 tool 一张卡：清洗后的全名、
//「Server says read-only」、server 的 description 放虚线框里按纯文本原样显示（标「From the server, unverified」，不渲染 markdown 链接与图片）、
// 入参 schema 可展开、启用开关、级别（Send / Own write / Read）。疑似动钱的级别锁在 Send，超大的不可启用；下调成只读而有 URL 参数时提示参数闸。
import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { CustomMcpLevel, CustomMcpToolDraft, CustomMcpToolView } from "@sigla/connectors";
import { CUSTOM_MCP_LEVELS } from "@sigla/connectors/shell";
import { Badge } from "@sigla/uikit/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@sigla/uikit/ui/collapsible";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";
import { Switch } from "@sigla/uikit/ui/switch";

const LEVEL_LABELS: Readonly<Record<CustomMcpLevel, MessageDescriptor>> = {
  send: msg({ message: "Send", context: "tool-effect" }),
  own: msg`Own write`,
  read: msg`Read`,
};

const CHANGE_LABELS = {
  new: msg({ message: "New", context: "change-kind" }),
  changed: msg`Changed`,
} as const;

export function CustomMcpToolReview({
  tools,
  draft,
  onChange,
  disabled = false,
}: {
  readonly tools: readonly CustomMcpToolView[];
  readonly draft: Readonly<Record<string, CustomMcpToolDraft>>;
  readonly onChange: (remoteName: string, next: CustomMcpToolDraft) => void;
  readonly disabled?: boolean;
}) {
  return (
    <ul className="flex flex-col gap-3" data-testid="custom-mcp-tools">
      {tools.map((tool) => (
        <ToolCard
          key={tool.remoteName}
          tool={tool}
          value={draft[tool.remoteName] ?? { enabled: tool.enabled, level: tool.level }}
          disabled={disabled}
          onChange={(next) => onChange(tool.remoteName, next)}
        />
      ))}
    </ul>
  );
}

function ToolCard({
  tool,
  value,
  disabled,
  onChange,
}: {
  readonly tool: CustomMcpToolView;
  readonly value: CustomMcpToolDraft;
  readonly disabled: boolean;
  readonly onChange: (next: CustomMcpToolDraft) => void;
}) {
  const { t, i18n } = useLingui();
  const enabled = value.enabled && !tool.oversized;
  return (
    <li
      className="border-border rounded-container flex flex-col gap-3 border p-3"
      data-testid={`custom-mcp-tool-${tool.remoteName}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-body truncate font-mono font-medium">{tool.name}</span>
          <div className="flex flex-wrap gap-1.5">
            {tool.change === "new" || tool.change === "changed" ? (
              <Badge color="orange" data-testid={`custom-mcp-tool-change-${tool.remoteName}`}>
                {i18n._(CHANGE_LABELS[tool.change])}
              </Badge>
            ) : null}
            {tool.readOnlyHint && <Badge>{t`Server says read-only`}</Badge>}
          </div>
        </div>
        <Switch
          checked={enabled}
          disabled={disabled || tool.oversized}
          aria-label={i18n._(msg({ message: `Enable ${ph({ tool: tool.name })}` }))}
          data-testid={`custom-mcp-tool-enabled-${tool.remoteName}`}
          onCheckedChange={(checked) => onChange({ ...value, enabled: checked })}
        />
      </div>
      {tool.description !== "" && (
        <div className="border-border rounded-control flex flex-col gap-1 border border-dashed p-2">
          <span className="text-muted-foreground text-label">{t`From the server, unverified`}</span>
          {/* server 写的原文：纯文本、保留换行，不渲染链接与图片 */}
          <p className="text-body break-words whitespace-pre-wrap">{tool.description}</p>
        </div>
      )}
      <Collapsible>
        <CollapsibleTrigger className="text-muted-foreground text-label hover:text-foreground cursor-pointer underline">
          {t`Input schema`}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre className="bg-fill rounded-control text-label mt-2 max-h-48 overflow-auto p-2 font-mono">
            {JSON.stringify(tool.inputSchema, null, 2)}
          </pre>
        </CollapsibleContent>
      </Collapsible>
      <div className="flex flex-col gap-1.5">
        <SegmentedToggleGroup
          type="single"
          value={tool.moneyLocked ? "send" : value.level}
          disabled={disabled || tool.moneyLocked || !enabled}
          aria-label={i18n._(msg({ message: `Impact level of ${ph({ tool: tool.name })}` }))}
          data-testid={`custom-mcp-tool-level-${tool.remoteName}`}
          onValueChange={(next) => {
            const level = CUSTOM_MCP_LEVELS.find((candidate) => candidate === next);
            if (level !== undefined) onChange({ ...value, level });
          }}
        >
          {CUSTOM_MCP_LEVELS.map((level) => (
            <SegmentedToggleGroupItem
              key={level}
              value={level}
              data-testid={`custom-mcp-tool-level-${tool.remoteName}-${level}`}
            >
              {i18n._(LEVEL_LABELS[level])}
            </SegmentedToggleGroupItem>
          ))}
        </SegmentedToggleGroup>
        <span className="text-muted-foreground text-label">
          {tool.moneyLocked
            ? t`May move money. Sigla will never run it automatically.`
            : tool.oversized
              ? t`This tool’s definition is too large to enable.`
              : value.level === "send"
                ? t`Every call asks you first.`
                : value.level === "own"
                  ? t`Changes your own data. In a run that read outside content, it always asks you first.`
                  : tool.urlParams
                    ? t`Read only, but its links can carry your data out. Calls with links Sigla didn’t see in the conversation ask you first.`
                    : t`Runs without asking. Whatever it returns is treated as outside content.`}
        </span>
      </div>
    </li>
  );
}
