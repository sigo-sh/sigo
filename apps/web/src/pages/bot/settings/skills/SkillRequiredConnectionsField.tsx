// 编辑器的「需要的连接」（SIGLA-2482，ADR-0307 §2 / §6.1）：算版本内容，随保存出新版本、下一 Run 起改目录。只做目录门控——某个 bot 在这个
// connector 上没达到声明级别的授予时看不到这份 skill；**永不影响授予**，这里不出任何授予入口。界面文字是草稿，视觉以设计稿票为准。
import { useLingui } from "@lingui/react/macro";
import { Plus, X } from "lucide-react";

import type {
  SkillConnectorOption,
  SkillDraftIssue,
  SkillRequiredConnection,
  SkillRequiredLevel,
} from "@sigla/skills";
import { SKILL_REQUIRED_CONNECTIONS_MAX } from "@sigla/skills/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

export function SkillRequiredConnectionsField({
  value,
  options,
  issues,
  issueText,
  onChange,
}: {
  readonly value: readonly SkillRequiredConnection[];
  readonly options: readonly SkillConnectorOption[];
  readonly issues: readonly SkillDraftIssue[];
  readonly issueText: (issue: SkillDraftIssue) => string;
  readonly onChange: (next: SkillRequiredConnection[]) => void;
}) {
  const { t } = useLingui();
  const used = new Set(value.map((item) => item.connector));
  const free = options.filter((option) => !used.has(option.connectorId));
  const titleOf = (connectorId: string) =>
    options.find((option) => option.connectorId === connectorId)?.title ?? connectorId;
  const fieldIssues = issues.filter((issue) => issue.field === "requiredConnections");
  const update = (index: number, patch: Partial<SkillRequiredConnection>) =>
    onChange(value.map((item, at) => (at === index ? { ...item, ...patch } : item)));
  return (
    <Field data-invalid={fieldIssues.length > 0} data-testid="bot-skill-required-connections">
      <FieldLabel>{t`Required connections`}</FieldLabel>
      <FieldDescription>
        {t`Optional. A bot only sees this skill if it has at least this access to each connection. Adding one here never gives a bot access.`}
      </FieldDescription>
      {value.map((item, index) => (
        <div key={item.connector} className="flex items-center gap-2">
          <span className="text-body min-w-0 flex-1 truncate">{titleOf(item.connector)}</span>
          <Select
            value={item.level}
            onValueChange={(level) => update(index, { level: level as SkillRequiredLevel })}
          >
            <SelectTrigger
              className="w-40"
              aria-label={t`Access needed`}
              data-testid={`bot-skill-required-level-${item.connector}`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="read">{t`Read`}</SelectItem>
              <SelectItem value="write">{t`Read and write`}</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="ghost"
            size="small"
            iconOnly
            aria-label={t`Remove`}
            onClick={() => onChange(value.filter((_, at) => at !== index))}
          >
            <X />
          </Button>
        </div>
      ))}
      {free.length > 0 && value.length < SKILL_REQUIRED_CONNECTIONS_MAX && (
        <Select
          value=""
          onValueChange={(connector) => onChange([...value, { connector, level: "read" }])}
        >
          <SelectTrigger className="w-fit" data-testid="bot-skill-required-add">
            <Plus className="size-4" aria-hidden="true" />
            <SelectValue placeholder={t`Add connection`} />
          </SelectTrigger>
          <SelectContent>
            {free.map((option) => (
              <SelectItem
                key={option.connectorId}
                value={option.connectorId}
                data-testid={`bot-skill-required-option-${option.connectorId}`}
              >
                {option.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {fieldIssues.map((issue) => (
        <FieldError key={`${issue.code}:${issue.connector ?? ""}`}>
          {issue.code === "too_many"
            ? t`A skill can require at most 8 connections.`
            : issue.connector === undefined
              ? issueText(issue)
              : `${titleOf(issue.connector)}: ${issueText(issue)}`}
        </FieldError>
      ))}
    </Field>
  );
}
