// 改 Routine 确认卡的正文（SIGLA-2018，ADR-0242 §11）：闹钟 + 名字 + 改前改后全文。task 变了两份 task 都全文列出；触发器变了两份
// 触发器都按结构列出（频率 + 逐条条件）；没变的那项不重复。按意图快照渲染（「改前」是建卡那一刻库里的值），不读模型复述。
// 没有单独设计稿：沿用 Routine 提案卡（稿 `mobile-bot-chat`）的头部与字阶，改前块用 fill-3 底、改后块描边区分。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ProposedRoutineUpdate, RoutineWebhookChange, Trigger } from "@sigla/routines";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Icon } from "../../../../../ui";
import { useConditionSummary } from "../../../conditionCopy";
import { useTriggerSummary } from "../../../triggerCopy";

function TriggerLines({ trigger }: { trigger: Trigger }) {
  const triggerSummary = useTriggerSummary();
  const conditionSummary = useConditionSummary();
  return (
    <>
      <Text className="text-body text-foreground">{triggerSummary(trigger)}</Text>
      {trigger.type === "condition" &&
        trigger.conditions.map((condition, index) => (
          <Text key={`${String(index)}-${condition.kind}`} className="text-caption text-foreground">
            {`· ${conditionSummary(condition)}`}
          </Text>
        ))}
    </>
  );
}

function RevisionBlock({
  testID,
  label,
  side,
  children,
}: {
  testID: string;
  label: string;
  side: "before" | "after";
  children: ReactNode;
}) {
  return (
    <View
      testID={`${testID}-${side}`}
      className={
        side === "before"
          ? "gap-1 rounded-md bg-fill-3 px-2.5 py-2"
          : "gap-1 rounded-md border border-border px-2.5 py-2"
      }
    >
      <Text className="text-caption font-semibold text-text-3">{label}</Text>
      {children}
    </View>
  );
}

/** 改成 / 改离 webhook 的后果（ADR-0305 §10）：按意图快照逐条写，不是猜。 */
function WebhookChangeLines({ testID, change }: { testID: string; change: RoutineWebhookChange }) {
  const { t, i18n } = useLingui();
  const lines =
    change.kind === "from_webhook"
      ? [t`Its current webhook address stops working right away.`]
      : [
          ...(change.autoTradeCleared ? [t`Automatic trading will be turned off.`] : []),
          ...(change.unboundComputer === null
            ? []
            : [
                change.unboundComputer.name === null
                  ? t`The computer it was set to use will be unbound.`
                  : i18n._(
                      msg({
                        message: `${ph({ computer: change.unboundComputer.name })} will be unbound from this routine.`,
                      }),
                    ),
              ]),
          t`It has no webhook address yet. After you confirm, generate one in the routine’s settings.`,
        ];
  return (
    <View testID={`${testID}-webhook-change`} className="gap-1 rounded-md bg-fill-3 px-2.5 py-2">
      {lines.map((line) => (
        <Text key={line} className="text-caption text-foreground">
          {line}
        </Text>
      ))}
    </View>
  );
}

export function ProposedRoutineUpdateBody({
  testID,
  update,
}: {
  testID: string;
  update: ProposedRoutineUpdate;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { before, after, taskChanged, triggerChanged } = update;
  return (
    <>
      <View testID={`${testID}-routine`} className="flex-row items-center gap-[12px]">
        <View
          // radius-exempt: 提议卡图标块 40 / 圆角 12，同 Routine 提案卡（稿 `mobile-bot-chat`）
          className="h-[40px] w-[40px] items-center justify-center rounded-[12px] bg-fill-2"
        >
          <Icon name="alarm-outline" size={20} color={colors.foreground} />
        </View>
        <Text
          selectable
          testID={`${testID}-name`}
          className="min-w-0 flex-1 text-title font-bold text-foreground"
        >
          {update.name}
        </Text>
      </View>
      {taskChanged && (
        <View className="gap-[8px]">
          <RevisionBlock testID={`${testID}-task`} label={t`Task before`} side="before">
            <Text selectable className="text-body text-muted-foreground">
              {before.task}
            </Text>
          </RevisionBlock>
          <RevisionBlock testID={`${testID}-task`} label={t`Task after`} side="after">
            <Text selectable className="text-body text-foreground">
              {after.task}
            </Text>
          </RevisionBlock>
        </View>
      )}
      {triggerChanged && (
        <View className="gap-[8px]">
          <RevisionBlock testID={`${testID}-trigger`} label={t`Schedule before`} side="before">
            <TriggerLines trigger={before.trigger} />
          </RevisionBlock>
          <RevisionBlock testID={`${testID}-trigger`} label={t`Schedule after`} side="after">
            <TriggerLines trigger={after.trigger} />
          </RevisionBlock>
        </View>
      )}
      {update.webhookChange !== null && (
        <WebhookChangeLines testID={testID} change={update.webhookChange} />
      )}
      <Text className="text-caption text-muted-foreground">
        {update.webhookChange?.kind === "to_webhook"
          ? t`Model and on/off stay as they are.`
          : t`Automatic trading, model and on/off stay as they are.`}
      </Text>
    </>
  );
}
