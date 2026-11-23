// 新建 / 编辑 Routine 的 sheet（SIGLA-1660 / 1661 起是全屏表单，SIGLA-1684 照 iOS 闹钟改 sheet，稿 `mobile-bot-routines-sheet-form`
// / `-sheet-edit`）：导航栏 Cancel / New routine / Add（编辑 Done），名字 + 任务都非空才可点；名字 →「Each time, the bot will」任务卡
// → When 组（Runs / Repeat / Time / Time zone + 「Next run」注释；条件触发换成 `ConditionFields`）→ Model → 允许自动下单 + 预算
// （SIGLA-1835）→ 编辑态 Delete routine。
// 开关不在表单里（列表行内直接生效）。表单内选择一律原生 `Menu` / `TimePicker`（Android 的 Menu 退化成叠放在表单上的子 sheet，
// 返回后草稿保留）。本件只是 body：承载它的原生 sheet 归 Routine 列表屏（ADR-0233，`size="large"` 接近全屏），存好 / 删掉经 `onDone` 交回。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ModelSlot } from "@sigla/agent-tooling";
import { useConnections, useConnectorCatalog } from "@sigla/connectors";
import type { RoutineView, ScheduleDraft } from "@sigla/routines";
import {
  calendarConditionConnections,
  dateOfTime,
  deviceTimeZone,
  emailConditionConnections,
  ISO_WEEKDAYS,
  nextFireOf,
  ROUTINE_NAME_MAX_LENGTH,
  ROUTINE_TASK_MAX_LENGTH,
  SCHEDULE_CADENCES,
  timeOfDate,
  timeZoneOptions,
} from "@sigla/routines/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Callout,
  Field,
  FieldError,
  SettingsGroup,
  SettingsRow,
  SheetHeader,
  SheetScrollView,
  TextareaField,
  TimePicker,
} from "../../../ui";
import { useCadenceLabel, useWeekdayLabel } from "../triggerCopy";
import { AutoTradeGroup } from "./AutoTradeGroup";
import { ConditionFields } from "./ConditionFields";
import { DesktopNodeGroup } from "./DesktopNodeGroup";
import { useRelativeWhen, useRoutineBlockerReason, useRoutineFailureMessage } from "./routineCopy";
import { useConfirmDeleteRoutine } from "./useConfirmDeleteRoutine";
import { useRoutineForm } from "./useRoutineForm";
import { WebhookAddressGroup, WebhookCreateNote } from "./WebhookAddressGroup";
import { WebhookDeliveriesGroup } from "./WebhookDeliveriesGroup";

type TriggerType = "schedule" | "condition" | "webhook";

/** When 组页眉与 Runs 行（与旧译文「运行次数」「时间」分 context）。 */
function useTriggerLabels() {
  const { t } = useLingui();
  return {
    runs: t({ message: "Runs", context: "bot-routine-trigger" }),
    when: t({ message: "When", context: "bot-routine-trigger" }),
  };
}

export function BotRoutineFormSheet({
  session,
  botId,
  routine,
  onDone,
  onCancel,
}: {
  session: UserSessionMetadata;
  botId: string;
  /** 不传 = 新建。 */
  routine?: RoutineView;
  /** 存好 / 删掉：持有者确认并关闭（恰好一次，关闭完成后结算）。 */
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const failureMessage = useRoutineFailureMessage();
  const device = deviceTimeZone();
  const form = useRoutineForm({
    session,
    botId,
    routine,
    deviceTimeZone: device,
    onSaved: onDone,
    onGrantFailed: (failure) => notify(failureMessage(failure), "warning"),
  });
  const { confirmDelete, isDeleting } = useConfirmDeleteRoutine(session, botId);
  // connector 条件可引用的连接（ADR-0297 §1）：对这个 bot 至少只读；收到邮件随 Gmail 发布闸（目录里有 Gmail 才给选，§4）
  const demand = useScreenDemand();
  const connectionViews = useConnections(session, demand).data ?? [];
  const catalog = useConnectorCatalog(session, demand).data ?? [];
  const conditionConnections = {
    calendar: calendarConditionConnections(connectionViews, botId),
    email: emailConditionConnections(connectionViews, botId),
    emailAvailable: catalog.some((entry) => entry.connectorId === "gmail"),
  };
  const editing = routine !== undefined;
  const labels = useTriggerLabels();
  const triggerLabel = (type: TriggerType) =>
    type === "schedule"
      ? t`On a schedule`
      : type === "webhook"
        ? t`When a webhook arrives`
        : t`When conditions are met`;

  const runsRow =
    form.setTriggerType === undefined ? (
      <SettingsRow label={labels.runs} value={triggerLabel(form.triggerType)} />
    ) : (
      <SettingsRow<TriggerType>
        label={labels.runs}
        menu={{
          title: labels.runs,
          options: (["schedule", "condition", "webhook"] as const).map((value) => ({
            value,
            label: triggerLabel(value),
          })),
          value: form.triggerType,
          onSelect: form.setTriggerType,
          testID: "bot-routine-form-trigger-type",
        }}
      />
    );

  return (
    // large 档：根 flex-1 撑满 sheet，ScrollView 吃剩余高度（同 CodeSheet / TemplateExample）
    <View testID="bot-routine-form-sheet" className="flex-1">
      <SheetHeader
        title={editing ? t`Edit routine` : t`New routine`}
        cancel={{ label: t`Cancel`, onPress: onCancel, testID: "bot-routine-form-cancel" }}
        done={{
          label: editing ? t`Done` : t`Add`,
          onPress: form.submit,
          testID: "bot-routine-form-submit",
        }}
        doneDisabled={!form.valid || form.saving}
      />
      {/* 度量照稿写 px（NativeWind inlineRem=14）；键盘弹出时滚到聚焦框 */}
      <SheetScrollView underHeader contentContainerClassName="gap-[24px] px-gutter pb-6 pt-[8px]">
        <Field
          testID="bot-routine-form-name"
          label={t`Name`}
          value={form.name}
          onChangeText={form.setName}
          mono={false}
          maxLength={ROUTINE_NAME_MAX_LENGTH}
          autoCapitalize="sentences"
        />
        <TextareaField
          testID="bot-routine-form-task"
          variant="grouped"
          label={
            form.triggerType === "condition"
              ? t`When it fires, the bot will`
              : t`Each time, the bot will`
          }
          accessibilityLabel={t`What the bot does each time`}
          placeholder={t`For example: summarize BTC and ETH funding and my open positions.`}
          footer={t`Orders a routine wants to place wait for your confirmation, unless you allow automatic orders.`}
          value={form.task}
          onChangeText={form.setTask}
          maxLength={ROUTINE_TASK_MAX_LENGTH}
        />
        {/* task 来自读过第三方文本的对话（SIGLA-2027）：亲手改过 task 前，自动下单开着也一律等确认 */}
        {routine?.taskUntrusted === true && (
          <Callout
            testID="bot-routine-form-task-untrusted"
            tone="warning"
            title={t`This task came from a chat that read third-party text`}
          >
            {t`Orders from this routine wait for your confirmation, even with automatic orders on. Edit the task yourself to turn automatic orders back on.`}
          </Callout>
        )}
        {form.triggerType === "webhook" ? (
          <>
            <SettingsGroup caption={labels.when}>{runsRow}</SettingsGroup>
            {routine === undefined ? (
              <WebhookCreateNote />
            ) : (
              <>
                <WebhookAddressGroup
                  session={session}
                  botId={botId}
                  routineId={routine.routineId}
                  webhook={routine.webhook}
                />
                <WebhookDeliveriesGroup
                  session={session}
                  botId={botId}
                  routineId={routine.routineId}
                />
              </>
            )}
          </>
        ) : form.triggerType === "schedule" ? (
          <ScheduleGroup
            runsRow={runsRow}
            draft={form.draft}
            onChange={form.patchDraft}
            device={device}
            // 关着的 Routine 不会跑：编辑它时不给「Next run」预告；开着但不生效时标暂停原因（SIGLA-1671）
            showNextRun={routine?.enabled !== false}
            blocker={routine?.enabled === true ? routine.blocker : null}
          />
        ) : (
          <>
            <SettingsGroup caption={labels.when}>{runsRow}</SettingsGroup>
            <ConditionFields
              draft={form.conditionDraft}
              onChange={form.setConditionDraft}
              connections={conditionConnections}
            />
          </>
        )}
        <SettingsGroup>
          <SettingsRow<ModelSlot>
            label={t`Model`}
            menu={{
              title: t`Model`,
              options: [
                { value: "chat", label: t`Chat model` },
                { value: "check", label: t`Watch model` },
              ],
              value: form.modelSlot,
              onSelect: form.setModelSlot,
              testID: "bot-routine-form-slot",
            }}
          />
        </SettingsGroup>
        <DesktopNodeGroup
          session={session}
          value={form.desktopNodeId}
          onChange={form.setDesktopNodeId}
        />
        <AutoTradeGroup
          draft={form.autoTradeDraft}
          current={routine?.autoTrade ?? null}
          webhook={form.triggerType === "webhook"}
          unavailable={routine?.autoTradeUnavailable === true}
          onChange={form.setAutoTradeDraft}
        />
        {form.autoTradeDraft.enabled && form.desktopNodeId !== null && (
          <Text className="px-gutter text-label text-text-3">
            {t`In a run that used your computer, orders wait for your confirmation even with automatic orders on.`}
          </Text>
        )}
        {form.failure !== null && <FieldError>{failureMessage(form.failure)}</FieldError>}
        {routine !== undefined && (
          <SettingsGroup>
            <SettingsRow
              testID="bot-routine-form-delete"
              label={t`Delete routine`}
              destructive
              accessibilityRole="button"
              accessibilityState={{ disabled: isDeleting }}
              onPress={() => {
                if (!isDeleting) confirmDelete(routine, onDone);
              }}
            />
          </SettingsGroup>
        )}
      </SheetScrollView>
    </View>
  );
}

/** 定时触发器的 When 组：Runs / Repeat / Day（仅每周）/ Time / Time zone + 「Next run」注释（按草稿现算的预览）。 */
function ScheduleGroup({
  runsRow,
  draft,
  onChange,
  device,
  showNextRun,
  blocker,
}: {
  runsRow: React.ReactNode;
  draft: ScheduleDraft;
  onChange: (patch: Partial<ScheduleDraft>) => void;
  device: string;
  showNextRun: boolean;
  /** 开着但不生效时的现算原因；新建 / 关着 = null。 */
  blocker: RoutineView["blocker"] | null | undefined;
}) {
  const { t, i18n } = useLingui();
  const cadenceLabel = useCadenceLabel();
  const weekdayLabel = useWeekdayLabel();
  const relativeWhen = useRelativeWhen();
  const blockerReason = useRoutineBlockerReason();
  const labels = useTriggerLabels();
  // 打开 sheet 那一刻为准：注释只作预览，不随秒跳
  const [now] = useState(() => Date.now());
  // 与 Time 行同一个钟（草稿时区），不换算成本机时间
  const next = relativeWhen(nextFireOf(draft, now), now, draft.tz);
  const day = next.day;
  const time = next.time;
  const reason = blocker == null ? null : blockerReason(blocker);
  const footer =
    reason === null
      ? i18n._(msg({ message: `Next run: ${ph({ day })} at ${ph({ time })}.` }))
      : i18n._(
          msg({
            message: `Paused · ${ph({ reason })}`,
            comment: "Routine edit sheet next-run footer when blocked",
          }),
        );

  return (
    <SettingsGroup caption={labels.when} {...(showNextRun ? { footer } : {})}>
      {runsRow}
      <SettingsRow<ScheduleDraft["cadence"]>
        label={t`Repeat`}
        menu={{
          title: t`Repeat`,
          options: SCHEDULE_CADENCES.map((value) => ({ value, label: cadenceLabel(value) })),
          value: draft.cadence,
          onSelect: (cadence) => onChange({ cadence }),
          testID: "bot-routine-form-cadence",
        }}
      />
      {draft.cadence === "weekly" && (
        <SettingsRow
          label={t`Day`}
          menu={{
            title: t`Day of week`,
            options: ISO_WEEKDAYS.map((value) => ({
              value: String(value),
              label: weekdayLabel(value),
            })),
            value: String(draft.weekday),
            onSelect: (value) => onChange({ weekday: Number.parseInt(value, 10) }),
            testID: "bot-routine-form-weekday",
          }}
        />
      )}
      <SettingsRow
        label={t`Time`}
        control={
          <TimePicker
            testID="bot-routine-form-time"
            accessibilityLabel={t`Time`}
            value={dateOfTime(draft.time, new Date(now))}
            onChange={(date) => onChange({ time: timeOfDate(date) })}
          />
        }
      />
      <SettingsRow
        label={t`Time zone`}
        menu={{
          title: t`Time zone`,
          options: timeZoneOptions(draft.tz, device).map((value) => ({ value, label: value })),
          value: draft.tz,
          onSelect: (tz) => onChange({ tz }),
          testID: "bot-routine-form-tz",
        }}
      />
    </SettingsGroup>
  );
}
