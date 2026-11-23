// Routine 表单的条件触发器编辑（稿 `web-bot-routines` condition 模式）：检查间隔四档 + 1~5 条条件（kind / 参数）。
// 表单态与校验在 `@sigla/bot` 的 `conditionDraft`（纯函数，数值一律十进制字符串）；这里只渲染与回调。
// 日程临近（ADR-0297 §3，SIGLA-2403）引用一个 Google Calendar 连接、收到邮件（§4，SIGLA-2404）引用一个 Gmail 连接：可选项由调用方按
// 「对这个 bot 至少只读」筛好传进来；Gmail 发布闸关着（目录里没有 Gmail）时不给选收到邮件。
import { useLingui } from "@lingui/react/macro";
import { Plus, Trash2 } from "lucide-react";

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
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { NativeSelect, NativeSelectOption } from "@sigla/uikit/ui/native-select";

import {
  useCalendarAttendeesLabel,
  useCheckIntervalLabel,
  useConditionKindLabel,
  useConditionNotes,
  useFundingSideLabel,
} from "./routineCopy";
import { Segmented } from "./Segmented";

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
  readonly draft: ConditionTriggerDraft;
  readonly onChange: (draft: ConditionTriggerDraft) => void;
  readonly connections: ConditionConnectionChoices;
}) {
  const { t } = useLingui();
  const intervalLabel = useCheckIntervalLabel();
  const conditionNotes = useConditionNotes();
  const trigger = conditionTriggerOf(draft);
  const patchCondition = (index: number, next: ConditionDraft) =>
    onChange({
      ...draft,
      conditions: draft.conditions.map((item, i) => (i === index ? next : item)),
    });

  return (
    <div data-testid="routine-conditions" className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="text-muted-foreground text-label">{t`Check every`}</span>
        <Segmented
          label={t`Check every`}
          data-testid="routine-interval"
          options={CHECK_INTERVALS_MIN.map((minutes) => ({
            value: String(minutes),
            label: intervalLabel(minutes),
          }))}
          value={String(draft.intervalMin)}
          onChange={(value) =>
            onChange({
              ...draft,
              intervalMin:
                CHECK_INTERVALS_MIN.find((minutes) => String(minutes) === value) ??
                draft.intervalMin,
            })
          }
        />
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-muted-foreground text-label">{t`Alert when any of these is true`}</span>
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
            type="button"
            variant="outline"
            size="small"
            data-testid="routine-add-condition"
            leftIcon={<Plus />}
            className="self-start"
            onClick={() =>
              onChange({ ...draft, conditions: [...draft.conditions, defaultConditionDraft()] })
            }
          >
            {t`Add condition`} · {draft.conditions.length}/{MAX_CONDITIONS_PER_ROUTINE}
          </Button>
        )}
        {trigger !== null && (
          <div data-testid="routine-condition-notes" className="flex flex-col gap-0.5">
            {conditionNotes(trigger).map((note) => (
              <span key={note} className="text-muted-foreground text-label">
                {note}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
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
  readonly index: number;
  readonly draft: ConditionDraft;
  readonly connections: ConditionConnectionChoices;
  readonly removable: boolean;
  readonly onChange: (draft: ConditionDraft) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useLingui();
  const kindLabel = useConditionKindLabel();
  const testId = `routine-condition-${String(index)}`;
  // 收到邮件随 Gmail 发布闸（ADR-0297 §4）：闸关时不给选；已有的条件照常显示
  const kinds = CONDITION_KINDS.filter(
    (kind) => kind !== "email_received" || connections.emailAvailable || draft.kind === kind,
  );
  return (
    <div data-testid={testId} className="bg-fill-2 rounded-container flex flex-col gap-3 p-3">
      <div className="flex items-center gap-2">
        <NativeSelect
          size="sm"
          aria-label={t`Condition type`}
          data-testid={`${testId}-kind`}
          className="min-w-0 flex-1"
          value={draft.kind}
          onChange={(event) => {
            const kind = kinds.find((item) => item === event.target.value);
            if (kind === undefined) return;
            const next = withKind(draft, kind satisfies ConditionKind);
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
          {kinds.map((kind) => (
            <NativeSelectOption key={kind} value={kind}>
              {kindLabel(kind)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {removable && (
          <Button
            type="button"
            variant="ghost"
            size="regular"
            iconOnly
            aria-label={t`Remove condition`}
            data-testid={`${testId}-remove`}
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        )}
      </div>
      <ConditionParams
        testId={testId}
        draft={draft}
        connections={connections}
        set={(patch) => onChange({ ...draft, ...patch })}
      />
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  unit,
  decimal = false,
  maxLength,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly unit?: string;
  readonly decimal?: boolean;
  readonly maxLength?: number;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{unit === undefined ? label : `${label} (${unit})`}</FieldLabel>
      <Input
        id={id}
        data-testid={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        {...(decimal ? { inputMode: "decimal" as const } : {})}
        {...(maxLength === undefined ? {} : { maxLength })}
      />
    </Field>
  );
}

function ConditionParams({
  testId,
  draft,
  connections,
  set,
}: {
  readonly testId: string;
  readonly draft: ConditionDraft;
  readonly connections: ConditionConnectionChoices;
  readonly set: (patch: Partial<ConditionDraft>) => void;
}) {
  const { t } = useLingui();
  const sideLabel = useFundingSideLabel();
  const attendeesLabel = useCalendarAttendeesLabel();
  const coinField = (
    <TextField
      id={`${testId}-coin`}
      label={t`Coin (Hyperliquid perp)`}
      value={draft.coin}
      onChange={(coin) => set({ coin })}
      maxLength={MAX_COIN_LENGTH}
    />
  );
  const heldScope = (
    <Segmented
      label={t`Scope`}
      data-testid={`${testId}-scope`}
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
          {coinField}
          <Segmented
            label={t`Direction`}
            data-testid={`${testId}-direction`}
            options={[
              { value: "above", label: t`Crosses above` },
              { value: "below", label: t`Crosses below` },
            ]}
            value={draft.direction}
            onChange={(direction) => set({ direction })}
          />
          <TextField
            id={`${testId}-price`}
            label={t`Price`}
            unit="USD"
            decimal
            value={draft.price}
            onChange={(price) => set({ price })}
          />
        </>
      );
    case "liquidation_distance":
      return (
        <>
          {heldScope}
          {draft.scope === "coin" && coinField}
          <TextField
            id={`${testId}-threshold-pct`}
            label={t`Within this distance of liquidation`}
            unit="%"
            decimal
            value={draft.thresholdPct}
            onChange={(thresholdPct) => set({ thresholdPct })}
          />
        </>
      );
    case "margin_ratio":
      return (
        <TextField
          id={`${testId}-margin`}
          label={t`Margin ratio at or above (1 = liquidation)`}
          decimal
          value={draft.marginThreshold}
          onChange={(marginThreshold) => set({ marginThreshold })}
        />
      );
    case "funding_rate":
      return (
        <>
          {heldScope}
          {draft.scope === "coin" && coinField}
          <NativeSelect
            size="sm"
            aria-label={t`Who pays`}
            data-testid={`${testId}-side`}
            className="w-full"
            value={draft.side}
            onChange={(event) => {
              const side = FUNDING_SIDES.find((item) => item === event.target.value);
              if (side !== undefined) set({ side: side satisfies FundingSide });
            }}
          >
            {FUNDING_SIDES.map((side) => (
              <NativeSelectOption key={side} value={side}>
                {sideLabel(side)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <TextField
            id={`${testId}-hourly-rate`}
            label={t`Hourly funding at or above`}
            unit="%/h"
            decimal
            value={draft.hourlyRatePct}
            onChange={(hourlyRatePct) => set({ hourlyRatePct })}
          />
        </>
      );
    case "position_change":
      return (
        <>
          <Segmented
            label={t`Scope`}
            data-testid={`${testId}-scope`}
            options={[
              { value: "all", label: t`All positions` },
              { value: "coin", label: t`One coin` },
            ]}
            value={draft.scope === "coin" ? "coin" : "all"}
            onChange={(scope) => set({ scope })}
          />
          {draft.scope === "coin" && coinField}
          <TextField
            id={`${testId}-size-change`}
            label={t`Also when size changes by (optional)`}
            unit="%"
            decimal
            value={draft.sizeChangePct}
            onChange={(sizeChangePct) => set({ sizeChangePct })}
          />
        </>
      );
    case "calendar_upcoming": {
      const calendarConnections = connections.calendar;
      if (calendarConnections.length === 0) {
        return (
          <span data-testid={`${testId}-no-calendar`} className="text-muted-foreground text-label">
            {t`Connect Google Calendar in Connectors and give this bot access first.`}
          </span>
        );
      }
      return (
        <>
          <ConnectionSelect
            testId={testId}
            label={t`Calendar connection`}
            value={draft.connectionId}
            choices={calendarConnections}
            onChange={(connectionId) => set({ connectionId })}
          />
          <TextField
            id={`${testId}-calendars`}
            label={t`Calendars (ids, comma-separated)`}
            value={draft.calendarIds}
            onChange={(calendarIds) => set({ calendarIds })}
          />
          <TextField
            id={`${testId}-lead`}
            label={t`Alert this long before it starts`}
            unit={t`min`}
            value={draft.leadMin}
            onChange={(leadMin) => set({ leadMin })}
          />
          <Segmented
            label={t`My status`}
            data-testid={`${testId}-accepted`}
            options={[
              { value: "accepted", label: t`Accepted or mine` },
              { value: "all", label: t`Any status` },
            ]}
            value={draft.acceptedOnly ? "accepted" : "all"}
            onChange={(value) => set({ acceptedOnly: value === "accepted" })}
          />
          <Segmented
            label={t`Attendees`}
            data-testid={`${testId}-attendees`}
            options={CALENDAR_ATTENDEE_FILTERS.map((value) => ({
              value,
              label: attendeesLabel(value),
            }))}
            value={draft.attendees}
            onChange={(attendees) => set({ attendees })}
          />
          <Segmented
            label={t`All-day events`}
            data-testid={`${testId}-all-day`}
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
    case "email_received":
      if (connections.email.length === 0) {
        return (
          <span data-testid={`${testId}-no-gmail`} className="text-muted-foreground text-label">
            {t`Connect Gmail in Connectors and give this bot access first.`}
          </span>
        );
      }
      return (
        <>
          <ConnectionSelect
            testId={testId}
            label={t`Gmail connection`}
            value={draft.connectionId}
            choices={connections.email}
            onChange={(connectionId) => set({ connectionId })}
          />
          <TextField
            id={`${testId}-senders`}
            label={t`From these senders (emails or domains, comma-separated)`}
            value={draft.senders}
            onChange={(senders) => set({ senders })}
          />
          <Segmented
            label={t`Sender check`}
            data-testid={`${testId}-dkim`}
            options={[
              { value: "aligned", label: t`Signed by sender domain` },
              { value: "any", label: t`Don’t check` },
            ]}
            value={draft.requireDkimAligned ? "aligned" : "any"}
            onChange={(value) => set({ requireDkimAligned: value === "aligned" })}
          />
          {!draft.requireDkimAligned && (
            <span data-testid={`${testId}-dkim-warning`} className="text-warning text-label">
              {t`Without the signature check, anyone can fake one of these sender addresses and wake this bot.`}
            </span>
          )}
          <Segmented
            label={t`Mailbox`}
            data-testid={`${testId}-inbox`}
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

/** connector 条件的连接下拉：别名 · 外部账号。 */
function ConnectionSelect({
  testId,
  label,
  value,
  choices,
  onChange,
}: {
  readonly testId: string;
  readonly label: string;
  readonly value: string;
  readonly choices: readonly ConnectionView[];
  readonly onChange: (connectionId: string) => void;
}) {
  return (
    <NativeSelect
      size="sm"
      aria-label={label}
      data-testid={`${testId}-connection`}
      className="w-full"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {choices.map((connection) => (
        <NativeSelectOption key={connection.connectionId} value={connection.connectionId}>
          {connection.externalAccount === null
            ? connection.alias
            : `${connection.alias} · ${connection.externalAccount}`}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}
