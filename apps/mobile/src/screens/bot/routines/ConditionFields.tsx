// Routine 表单的条件触发器编辑（SIGLA-1661）：检查间隔四档 + 1~5 条条件（kind / 参数），与对话确认卡 / 风控巡检模板是同一份
// 结构。表单态与校验在 `conditionDraft`（纯函数）；这里只渲染与回调。种类 / 付费方走原生 `Menu`：本件住在 Routine sheet 里，
// 再开选择 sheet 会顶掉表单（单槽宿主，SIGLA-1684）。卡片说明写「每 N 分钟检查一次」+ 价格类 / 状态类各一句。
// 日程临近（ADR-0297 §3，SIGLA-2403）引用一个 Google Calendar 连接、收到邮件（§4，SIGLA-2404）引用一个 Gmail 连接：可选项由调用方按
// 「对这个 bot 至少只读」筛好传进来；Gmail 发布闸关着（目录里没有 Gmail）时不给选收到邮件。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ConnectionView } from "@sigla/connectors";
import type {
  ConditionDraft,
  ConditionKind,
  ConditionTriggerDraft,
  FundingSide,
} from "@sigla/routines";
import {
  CALENDAR_ATTENDEE_FILTERS,
  CHECK_INTERVALS_MIN,
  CONDITION_KINDS,
  conditionTriggerOf,
  defaultConditionDraft,
  FUNDING_SIDES,
  MAX_COIN_LENGTH,
  MAX_CONDITIONS_PER_ROUTINE,
  withKind,
} from "@sigla/routines/shell";

import { Button, DropButton, Field, IconButton, Menu, Segmented } from "../../../ui";
import {
  useCalendarAttendeesLabel,
  useConditionKindLabel,
  useConditionNotes,
  useFundingSideLabel,
} from "../conditionCopy";
import { useTriggerSummary } from "../triggerCopy";

/** connector 条件可引用的连接（各自已按「对这个 bot 至少只读」筛好）。 */
export interface ConditionConnectionChoices {
  /** 日程临近：Google Calendar。 */
  readonly calendar: readonly ConnectionView[];
  /** 收到邮件：Gmail。 */
  readonly email: readonly ConnectionView[];
  /** Gmail 过了发布闸（目录里有 Gmail）：没过时不给选收到邮件。 */
  readonly emailAvailable: boolean;
}

export function ConditionFields({
  draft,
  onChange,
  connections,
}: {
  draft: ConditionTriggerDraft;
  onChange: (draft: ConditionTriggerDraft) => void;
  connections: ConditionConnectionChoices;
}) {
  const { t, i18n } = useLingui();
  const triggerSummary = useTriggerSummary();
  const conditionNotes = useConditionNotes();
  const trigger = conditionTriggerOf(draft);
  const patchCondition = (index: number, next: ConditionDraft) =>
    onChange({
      ...draft,
      conditions: draft.conditions.map((item, i) => (i === index ? next : item)),
    });

  return (
    <View testID="bot-routine-form-conditions" className="gap-3">
      <Text className="text-label text-muted-foreground">{t`Check every`}</Text>
      <Segmented
        testID="bot-routine-form-interval"
        options={CHECK_INTERVALS_MIN.map((minutes) => ({
          value: String(minutes),
          label: i18n._(msg({ message: `${ph({ minutes })} min`, context: "bot-check-interval" })),
        }))}
        value={String(draft.intervalMin)}
        onChange={(value) =>
          onChange({
            ...draft,
            intervalMin:
              CHECK_INTERVALS_MIN.find((minutes) => String(minutes) === value) ?? draft.intervalMin,
          })
        }
      />
      {trigger !== null && (
        <View testID="bot-routine-form-cadence-notes" className="gap-0.5">
          <Text className="text-caption text-text-3">{triggerSummary(trigger)}</Text>
          {conditionNotes(trigger).map((note) => (
            <Text key={note} className="text-caption text-text-3">
              {note}
            </Text>
          ))}
        </View>
      )}
      <Text className="text-label text-muted-foreground">{t`Alert when any of these is true`}</Text>
      {draft.conditions.map((condition, index) => (
        <ConditionRow
          // 条件没有稳定 id：按位置 + kind 作 key，删一条时其后各行按位置重挂（表单态在父级，不丢值）
          key={`${String(index)}-${condition.kind}`}
          index={index}
          draft={condition}
          connections={connections}
          removable={draft.conditions.length > 1}
          onChange={(next) => patchCondition(index, next)}
          onRemove={() =>
            onChange({ ...draft, conditions: draft.conditions.filter((_, i) => i !== index) })
          }
        />
      ))}
      {draft.conditions.length < MAX_CONDITIONS_PER_ROUTINE && (
        <Button
          testID="bot-routine-form-add-condition"
          variant="secondary"
          size="regular"
          leftIcon="add"
          className="self-start"
          onPress={() =>
            onChange({ ...draft, conditions: [...draft.conditions, defaultConditionDraft()] })
          }
        >
          {t`Add condition`}
        </Button>
      )}
    </View>
  );
}

function ConditionRow({
  index,
  draft,
  connections,
  removable,
  onChange,
  onRemove,
}: {
  index: number;
  draft: ConditionDraft;
  connections: ConditionConnectionChoices;
  removable: boolean;
  onChange: (draft: ConditionDraft) => void;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const kindLabel = useConditionKindLabel();
  const testID = `bot-routine-form-condition-${String(index)}`;
  const set = (patch: Partial<ConditionDraft>) => onChange({ ...draft, ...patch });
  // 收到邮件随 Gmail 发布闸（ADR-0297 §4）：闸关时不给选；已有的条件照常显示
  const kinds = CONDITION_KINDS.filter(
    (kind) => kind !== "email_received" || connections.emailAvailable || draft.kind === kind,
  );

  return (
    <View testID={testID} className="gap-2.5 rounded-card bg-fill-2 px-3 py-3">
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1 flex-row">
          <Menu<ConditionKind>
            testID={`${testID}-kind`}
            title={t`Condition type`}
            options={kinds.map((kind) => ({ value: kind, label: kindLabel(kind) }))}
            value={draft.kind}
            onSelect={(kind) => {
              const next = withKind(draft, kind);
              // connector 条件缺省引用第一个可用的连接（切 kind 时换成该 connector 的）
              const choices =
                kind === "calendar_upcoming"
                  ? connections.calendar
                  : kind === "email_received"
                    ? connections.email
                    : null;
              const firstConnection = choices?.[0]?.connectionId;
              onChange(
                choices !== null && !choices.some((item) => item.connectionId === next.connectionId)
                  ? { ...next, connectionId: firstConnection ?? "" }
                  : next,
              );
            }}
          >
            <DropButton label={kindLabel(draft.kind)} grow />
          </Menu>
        </View>
        {removable && (
          <IconButton
            testID={`${testID}-remove`}
            name="trash-outline"
            accessibilityLabel={t`Remove condition`}
            onPress={onRemove}
          />
        )}
      </View>
      <ConditionParams testID={testID} draft={draft} connections={connections} set={set} />
    </View>
  );
}

/** 连接的展示名：别名 · 外部账号（邮箱）。 */
function connectionLabel(connection: ConnectionView): string {
  return connection.externalAccount === null
    ? connection.alias
    : `${connection.alias} · ${connection.externalAccount}`;
}

function CoinField({
  testID,
  draft,
  set,
}: {
  testID: string;
  draft: ConditionDraft;
  set: (patch: Partial<ConditionDraft>) => void;
}) {
  const { t } = useLingui();
  return (
    <Field
      testID={`${testID}-coin`}
      label={t`Coin (Hyperliquid perp)`}
      value={draft.coin}
      onChangeText={(coin) => set({ coin })}
      mono={false}
      autoCapitalize="none"
      autoCorrect={false}
      maxLength={MAX_COIN_LENGTH}
    />
  );
}

function ConditionParams({
  testID,
  draft,
  connections,
  set,
}: {
  testID: string;
  draft: ConditionDraft;
  connections: ConditionConnectionChoices;
  set: (patch: Partial<ConditionDraft>) => void;
}) {
  const { t } = useLingui();
  const sideLabel = useFundingSideLabel();
  const attendeesLabel = useCalendarAttendeesLabel();
  const heldScope = (
    <Segmented
      testID={`${testID}-scope`}
      small
      options={[
        { value: "held", label: t`Coins I hold` },
        { value: "coin", label: t`One coin` },
      ]}
      value={draft.scope === "coin" ? "coin" : "held"}
      onChange={(scope) => set({ scope })}
    />
  );

  switch (draft.kind) {
    case "price_cross":
      return (
        <>
          <CoinField testID={testID} draft={draft} set={set} />
          <Segmented
            testID={`${testID}-direction`}
            small
            options={[
              { value: "above", label: t`Crosses above` },
              { value: "below", label: t`Crosses below` },
            ]}
            value={draft.direction}
            onChange={(direction) => set({ direction })}
          />
          <Field
            testID={`${testID}-price`}
            label={t`Price (USD)`}
            value={draft.price}
            onChangeText={(price) => set({ price })}
            inputMode="decimal"
            keyboardType="decimal-pad"
          />
        </>
      );
    case "liquidation_distance":
      return (
        <>
          {heldScope}
          {draft.scope === "coin" && <CoinField testID={testID} draft={draft} set={set} />}
          <Field
            testID={`${testID}-threshold-pct`}
            label={t`Within this distance of liquidation`}
            unit="%"
            value={draft.thresholdPct}
            onChangeText={(thresholdPct) => set({ thresholdPct })}
            inputMode="decimal"
            keyboardType="decimal-pad"
          />
        </>
      );
    case "margin_ratio":
      return (
        <Field
          testID={`${testID}-margin`}
          label={t`Margin ratio at or above (1 = liquidation)`}
          value={draft.marginThreshold}
          onChangeText={(marginThreshold) => set({ marginThreshold })}
          inputMode="decimal"
          keyboardType="decimal-pad"
        />
      );
    case "funding_rate":
      return (
        <>
          {heldScope}
          {draft.scope === "coin" && <CoinField testID={testID} draft={draft} set={set} />}
          <View className="flex-row">
            <Menu<FundingSide>
              testID={`${testID}-side`}
              title={t`Who pays`}
              options={FUNDING_SIDES.map((side) => ({ value: side, label: sideLabel(side) }))}
              value={draft.side}
              onSelect={(side) => set({ side })}
            >
              <DropButton label={sideLabel(draft.side)} grow />
            </Menu>
          </View>
          <Field
            testID={`${testID}-hourly-rate`}
            label={t`Hourly funding at or above`}
            unit="%/h"
            value={draft.hourlyRatePct}
            onChangeText={(hourlyRatePct) => set({ hourlyRatePct })}
            inputMode="decimal"
            keyboardType="decimal-pad"
          />
        </>
      );
    case "position_change":
      return (
        <>
          <Segmented
            testID={`${testID}-scope`}
            small
            options={[
              { value: "all", label: t`All positions` },
              { value: "coin", label: t`One coin` },
            ]}
            value={draft.scope === "coin" ? "coin" : "all"}
            onChange={(scope) => set({ scope })}
          />
          {draft.scope === "coin" && <CoinField testID={testID} draft={draft} set={set} />}
          <Field
            testID={`${testID}-size-change`}
            label={t`Also when size changes by (optional)`}
            unit="%"
            value={draft.sizeChangePct}
            onChangeText={(sizeChangePct) => set({ sizeChangePct })}
            inputMode="decimal"
            keyboardType="decimal-pad"
          />
        </>
      );
    case "calendar_upcoming": {
      const calendarConnections = connections.calendar;
      if (calendarConnections.length === 0) {
        return (
          <Text testID={`${testID}-no-calendar`} className="text-caption text-text-3">
            {t`Connect Google Calendar in Connectors and give this bot access first.`}
          </Text>
        );
      }
      const selected = calendarConnections.find(
        (connection) => connection.connectionId === draft.connectionId,
      );
      return (
        <>
          <View className="flex-row">
            <Menu<string>
              testID={`${testID}-connection`}
              title={t`Calendar connection`}
              options={calendarConnections.map((connection) => ({
                value: connection.connectionId,
                label: connectionLabel(connection),
              }))}
              value={draft.connectionId}
              onSelect={(connectionId) => set({ connectionId })}
            >
              <DropButton
                label={selected === undefined ? t`Calendar connection` : connectionLabel(selected)}
                grow
              />
            </Menu>
          </View>
          <Field
            testID={`${testID}-calendars`}
            label={t`Calendars (ids, comma-separated)`}
            value={draft.calendarIds}
            onChangeText={(calendarIds) => set({ calendarIds })}
            mono={false}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Field
            testID={`${testID}-lead`}
            label={t`Alert this long before it starts`}
            unit={t`min`}
            value={draft.leadMin}
            onChangeText={(leadMin) => set({ leadMin })}
            inputMode="numeric"
            keyboardType="number-pad"
          />
          <Segmented
            testID={`${testID}-accepted`}
            small
            options={[
              { value: "accepted", label: t`Accepted or mine` },
              { value: "all", label: t`Any status` },
            ]}
            value={draft.acceptedOnly ? "accepted" : "all"}
            onChange={(value) => set({ acceptedOnly: value === "accepted" })}
          />
          <Segmented
            testID={`${testID}-attendees`}
            small
            options={CALENDAR_ATTENDEE_FILTERS.map((value) => ({
              value,
              label: attendeesLabel(value),
            }))}
            value={draft.attendees}
            onChange={(attendees) => set({ attendees })}
          />
          <Segmented
            testID={`${testID}-all-day`}
            small
            options={[
              { value: "skip", label: t`Skip all-day` },
              { value: "include", label: t`Include all-day` },
            ]}
            value={draft.skipAllDay ? "skip" : "include"}
            onChange={(value) => set({ skipAllDay: value === "skip" })}
          />
        </>
      );
    }
    case "email_received": {
      if (connections.email.length === 0) {
        return (
          <Text testID={`${testID}-no-gmail`} className="text-caption text-text-3">
            {t`Connect Gmail in Connectors and give this bot access first.`}
          </Text>
        );
      }
      const selected = connections.email.find(
        (connection) => connection.connectionId === draft.connectionId,
      );
      return (
        <>
          <View className="flex-row">
            <Menu<string>
              testID={`${testID}-connection`}
              title={t`Gmail connection`}
              options={connections.email.map((connection) => ({
                value: connection.connectionId,
                label: connectionLabel(connection),
              }))}
              value={draft.connectionId}
              onSelect={(connectionId) => set({ connectionId })}
            >
              <DropButton
                label={selected === undefined ? t`Gmail connection` : connectionLabel(selected)}
                grow
              />
            </Menu>
          </View>
          <Field
            testID={`${testID}-senders`}
            label={t`From these senders (emails or domains, comma-separated)`}
            value={draft.senders}
            onChangeText={(senders) => set({ senders })}
            mono={false}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
          />
          <Segmented
            testID={`${testID}-dkim`}
            small
            options={[
              { value: "aligned", label: t`Signed by sender domain` },
              { value: "any", label: t`Don’t check` },
            ]}
            value={draft.requireDkimAligned ? "aligned" : "any"}
            onChange={(value) => set({ requireDkimAligned: value === "aligned" })}
          />
          {!draft.requireDkimAligned && (
            <Text testID={`${testID}-dkim-warning`} className="text-caption text-warning">
              {t`Without the signature check, anyone can fake one of these sender addresses and wake this bot.`}
            </Text>
          )}
          <Segmented
            testID={`${testID}-inbox`}
            small
            options={[
              { value: "inbox", label: t`Inbox only` },
              { value: "all", label: t`Include archived` },
            ]}
            value={draft.inboxOnly ? "inbox" : "all"}
            onChange={(value) => set({ inboxOnly: value === "inbox" })}
          />
        </>
      );
    }
  }
}
