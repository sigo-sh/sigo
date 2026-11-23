// Skill 详情里所有者 skill 与官方条目共用的库状态段（SIGLA-2494 从 `SkillDetailPage` 抽出）：可见范围（只在详情里改，ADR-0307 §11）与调用方式。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";

import type { BotView } from "@sigla/bot";
import type { SkillInvocation, SkillScope } from "@sigla/skills";
import { SettingsGroup, SettingsSection } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { Label } from "@sigla/uikit/ui/label";
import { RadioGroup, RadioGroupItem } from "@sigla/uikit/ui/radio-group";

/** 调用方式（库状态，§1）：模型与所有者（缺省）/ 仅所有者点名。 */
export function InvocationSection({
  value,
  disabled,
  onChange,
}: {
  readonly value: SkillInvocation;
  readonly disabled: boolean;
  readonly onChange: (invocation: SkillInvocation) => void;
}) {
  const { t } = useLingui();
  return (
    <SettingsSection title={t`How it’s used`}>
      <SettingsGroup>
        <RadioGroup
          className="flex flex-col gap-3 px-4 py-3"
          value={value}
          disabled={disabled}
          onValueChange={(next) => onChange(next as SkillInvocation)}
          data-testid="bot-skill-detail-invocation"
        >
          <InvocationOption
            value="model_and_owner"
            title={t`Bots and you`}
            hint={t`Bots read it when a task matches its description. You can also ask for it by name.`}
          />
          <InvocationOption
            value="owner_only"
            title={t`Only when you ask`}
            hint={t`Bots don’t see it in their skill list or find it by searching. Use it by naming it yourself.`}
          />
        </RadioGroup>
      </SettingsGroup>
    </SettingsSection>
  );
}

function InvocationOption({
  value,
  title,
  hint,
}: {
  readonly value: SkillInvocation;
  readonly title: string;
  readonly hint: string;
}) {
  const id = `skill-invocation-${value}`;
  return (
    <div className="flex items-start gap-2">
      <RadioGroupItem
        value={value}
        id={id}
        className="mt-0.5"
        data-testid={`bot-skill-invocation-${value}`}
      />
      <Label htmlFor={id} className="flex flex-col items-start gap-0.5">
        <span className="text-body">{title}</span>
        <span className="text-muted-foreground text-label font-normal">{hint}</span>
      </Label>
    </div>
  );
}

/**
 * 可见范围（只在详情里改，ADR-0307 §11）：全部 bot / 指定 bot。指定时至少勾一个才能保存；删 bot 致集合变空的 skill 已被自动停用，这里提示重新指定。
 */
export function ScopeSection({
  scoped,
  bots,
  saving,
  onSave,
}: {
  /** 所有者 skill 或官方条目（SIGLA-2494）：只看可见范围。 */
  readonly scoped: { readonly scope: SkillScope };
  readonly bots: readonly BotView[];
  readonly saving: boolean;
  /** 存成功后调 `onSaved`（清掉本地改动，回到显示服务端值）。 */
  readonly onSave: (scope: SkillScope, onSaved: () => void) => void;
}) {
  const { t } = useLingui();
  // 只存所有者改过的那份；null = 没动过，显示服务端当前值（保存后重拉即回到 null 语义，不在 state 里复制 props）
  const [edited, setEdited] = useState<SkillScope | null>(null);
  const draft = edited ?? scoped.scope;
  const selected = new Set(draft.mode === "bots" ? draft.botIds : []);
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(scoped.scope);
  const valid = draft.mode === "all_bots" || selected.size > 0;
  const emptied = scoped.scope.mode === "bots" && scoped.scope.botIds.length === 0;
  const setMode = (mode: SkillScope["mode"]) =>
    setEdited(mode === "all_bots" ? { mode } : { mode, botIds: [...selected].sort() });
  const toggle = (botId: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(botId);
    else next.delete(botId);
    setEdited({ mode: "bots", botIds: [...next].sort() });
  };
  return (
    <SettingsSection
      title={t`Which bots can use it`}
      actions={
        <Button
          variant="primary"
          size="small"
          disabled={!dirty || !valid}
          loading={saving}
          onClick={() => onSave(draft, () => setEdited(null))}
          data-testid="bot-skill-scope-save"
        >
          {t`Save`}
        </Button>
      }
    >
      {emptied && (
        <p className="text-warning text-label" role="status" data-testid="bot-skill-scope-emptied">
          {t`The bots this skill was for were deleted, so it was turned off. Pick bots or allow all bots, then turn it back on.`}
        </p>
      )}
      <SettingsGroup>
        <RadioGroup
          className="flex flex-col gap-3 px-4 py-3"
          value={draft.mode}
          onValueChange={(value) => setMode(value === "bots" ? "bots" : "all_bots")}
          data-testid="bot-skill-scope"
        >
          <div className="flex items-center gap-2">
            <RadioGroupItem
              value="all_bots"
              id="skill-scope-all"
              data-testid="bot-skill-scope-all"
            />
            <Label htmlFor="skill-scope-all">{t`All bots`}</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="bots" id="skill-scope-bots" data-testid="bot-skill-scope-bots" />
            <Label htmlFor="skill-scope-bots">{t`Selected bots`}</Label>
          </div>
        </RadioGroup>
        {draft.mode === "bots" &&
          (bots.length === 0 ? (
            <p className="text-muted-foreground text-label px-4 py-3">{t`You don’t have any bots yet.`}</p>
          ) : (
            bots.map((bot) => {
              const id = `skill-scope-bot-${bot.botId}`;
              return (
                <div key={bot.botId} className="flex items-center gap-2 px-4 py-2.5">
                  <Checkbox
                    id={id}
                    data-testid={id}
                    checked={selected.has(bot.botId)}
                    onCheckedChange={(checked) => toggle(bot.botId, checked === true)}
                  />
                  <Label htmlFor={id} className="truncate">
                    {bot.name}
                  </Label>
                </div>
              );
            })
          ))}
      </SettingsGroup>
    </SettingsSection>
  );
}
