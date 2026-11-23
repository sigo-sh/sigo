// Skill 详情里所有者 skill 与官方条目共用的库状态段（SIGLA-2495）：可见范围（全部 bot / 指定 bot，改完点 Save）、
// 调用方式（Bots and you / Only when you ask）。库状态不出版本、只影响下一 Run 的目录（ADR-0307 §1）。
import { useState } from "react";
import { ScrollView, Text, type ScrollViewProps } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { BotView } from "@sigla/bot";
import type { SkillInvocation, SkillScope } from "@sigla/skills";

import { Button, SettingsGroup, SettingsRow } from "../../../ui";
import { INVOCATION_LABELS } from "./skillListCopy";

/** 调用方式（库状态）：模型与所有者（缺省）/ 仅所有者点名。 */
export function InvocationRows({
  value,
  disabled,
  onChange,
}: {
  readonly value: SkillInvocation;
  readonly disabled: boolean;
  readonly onChange: (invocation: SkillInvocation) => void;
}) {
  const { t, i18n } = useLingui();
  const hint =
    value === "owner_only"
      ? t`Bots don’t see it in their skill list or find it by searching. Use it by naming it yourself.`
      : t`Bots read it when a task matches its description. You can also ask for it by name.`;
  const options: readonly SkillInvocation[] = ["model_and_owner", "owner_only"];
  return (
    <SettingsGroup caption={t`How it’s used`} footer={hint}>
      {options.map((option, index) => (
        <SettingsRow
          key={option}
          testID={`bot-skill-invocation-${option}`}
          label={i18n._(INVOCATION_LABELS[option])}
          last={index === options.length - 1}
          accessibilityRole="radio"
          accessibilityState={{ selected: value === option, disabled }}
          {...(value === option ? { value: "✓" } : {})}
          onPress={() => {
            if (!disabled && value !== option) onChange(option);
          }}
        />
      ))}
    </SettingsGroup>
  );
}

/**
 * 可见范围：全部 bot / 指定 bot。指定时至少勾一个才能保存；删 bot 致集合变空的 skill 已被自动停用，这里提示重新指定。
 */
export function ScopeEditor({
  scoped,
  bots,
  saving,
  onSave,
}: {
  readonly scoped: { readonly scope: SkillScope };
  readonly bots: readonly BotView[];
  readonly saving: boolean;
  /** 存成功后调 `onSaved`（清本地改动，回到显示服务端值）。 */
  readonly onSave: (scope: SkillScope, onSaved: () => void) => void;
}) {
  const { t } = useLingui();
  // 只存所有者改过的那份；null = 没动过，显示服务端当前值
  const [edited, setEdited] = useState<SkillScope | null>(null);
  const draft = edited ?? scoped.scope;
  const selected = new Set(draft.mode === "bots" ? draft.botIds : []);
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(scoped.scope);
  const valid = draft.mode === "all_bots" || selected.size > 0;
  const emptied = scoped.scope.mode === "bots" && scoped.scope.botIds.length === 0;
  const toggle = (botId: string) => {
    const next = new Set(selected);
    if (next.has(botId)) next.delete(botId);
    else next.add(botId);
    setEdited({ mode: "bots", botIds: [...next].sort() });
  };
  return (
    <>
      <SettingsGroup
        caption={t`Which bots can use it`}
        {...(emptied
          ? {
              footer: t`The bots this skill was for were deleted, so it was turned off. Pick bots or allow all bots, then turn it back on.`,
            }
          : {})}
      >
        <SettingsRow
          testID="bot-skill-scope-all"
          label={t`All bots`}
          accessibilityRole="radio"
          accessibilityState={{ selected: draft.mode === "all_bots" }}
          {...(draft.mode === "all_bots" ? { value: "✓" } : {})}
          last={false}
          onPress={() => setEdited({ mode: "all_bots" })}
        />
        <SettingsRow
          testID="bot-skill-scope-bots"
          label={t`Selected bots`}
          accessibilityRole="radio"
          accessibilityState={{ selected: draft.mode === "bots" }}
          {...(draft.mode === "bots" ? { value: "✓" } : {})}
          last={draft.mode !== "bots"}
          onPress={() => setEdited({ mode: "bots", botIds: [...selected].sort() })}
        />
        {draft.mode === "bots" &&
          (bots.length === 0 ? (
            <SettingsRow label={t`You don’t have any bots yet.`} last />
          ) : (
            bots.map((bot, index) => (
              <SettingsRow
                key={bot.botId}
                testID={`bot-skill-scope-bot-${bot.botId}`}
                label={bot.name}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected.has(bot.botId) }}
                {...(selected.has(bot.botId) ? { value: "✓" } : {})}
                last={index === bots.length - 1}
                onPress={() => toggle(bot.botId)}
              />
            ))
          ))}
      </SettingsGroup>
      {dirty && (
        <Button
          variant="primary"
          disabled={!valid}
          loading={saving}
          testID="bot-skill-scope-save"
          onPress={() => onSave(draft, () => setEdited(null))}
        >
          {t`Save`}
        </Button>
      )}
      {draft.mode === "bots" && !valid && (
        <Text className="text-label text-warning">{t`Pick at least one bot.`}</Text>
      )}
    </>
  );
}

/** 整屏级的加载 / 失败 / 缺失态容器：透明原生头下要走 automatic inset，否则内容被头盖住。 */
export function StateScroll({ children }: Pick<ScrollViewProps, "children">) {
  return <ScrollView contentInsetAdjustmentBehavior="automatic">{children}</ScrollView>;
}
