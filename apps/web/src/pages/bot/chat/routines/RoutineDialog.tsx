// 新建 / 编辑 Routine 的弹层（稿 `web-bot-routines`）：名字 + 任务 → Runs（条件 / 定时二选一，新建时可切）→ 对应字段 →
// Model → 允许自动下单 + 预算（SIGLA-1835）→ 编辑态 Delete。服务端只认封闭原因码，失败文案在 `routineCopy`。开关不在表单里（列表行内直接生效）。
// 会话由调用方注入；弹层内容在每次打开时才挂载，表单态随之重置为 routine / draft 的初值。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle, Laptop } from "lucide-react";

import type { ModelSlot } from "@sigla/agent-tooling";
import { useAnswerApproval, type BotOwnerSession } from "@sigla/bot";
import { useConnections, useConnectorCatalog } from "@sigla/connectors";
import { useBotDesktopNodes, type DesktopNodeView } from "@sigla/execution-target";
import {
  useCreateRoutine,
  useDeleteRoutine,
  useUpdateRoutine,
  type ProposedRoutine,
  type RoutineDetailView,
  type RoutineView,
  type ScheduleDraft,
} from "@sigla/routines";
import {
  calendarConditionConnections,
  deviceTimeZone,
  emailConditionConnections,
  ISO_WEEKDAYS,
  nextFireOf,
  ROUTINE_NAME_MAX_LENGTH,
  ROUTINE_TASK_MAX_LENGTH,
  routineFailureOf,
  SCHEDULE_CADENCES,
  timeZoneOptions,
} from "@sigla/routines/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useExecutionApprovalAnswer } from "@sigla/trade-execution";
import { cn } from "@sigla/uikit";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { NativeSelect, NativeSelectOption } from "@sigla/uikit/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@sigla/uikit/ui/radio-group";
import { toast } from "@sigla/uikit/ui/sonner";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { useRoutineBlockerReason } from "@/platform/bot/thread/chatCopy";
import { useRoutineGrantWriter } from "@/platform/bot/useRoutineGrantWriter";

import { AutoTradeFields } from "./AutoTradeFields";
import { ConditionFields } from "./ConditionFields";
import {
  useCadenceLabel,
  useRelativeWhen,
  useRoutineFailureMessage,
  useWeekdayLabel,
} from "./routineCopy";
import { RoutineDesktopNodeNotice } from "./RoutineDesktopNodeNotice";
import {
  buildRoutineWrite,
  initRoutineForm,
  isRoutineFormValid,
  withTriggerType,
  type RoutineFormState,
  type RoutineTriggerType,
} from "./routineForm";
import { Segmented } from "./Segmented";
import { WebhookAddressFields, WebhookCreateNote } from "./WebhookAddressFields";

export interface RoutineDialogProps {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 编辑已有 Routine（传详情视图也行）；不传 = 新建。 */
  readonly routine?: RoutineView | RoutineDetailView;
  /** 新建时的预填草稿（对话里 bot 提议的 Routine，「Edit first」）。 */
  readonly draft?: ProposedRoutine;
  /**
   * 草稿来自哪张提案卡（SIGLA-1841）：给了，保存 = 以编辑后的参数批准这张卡（一次写入、不续跑、卡进终态），不再另走新建，
   * 否则原卡仍可点「Set up」建出第二条。
   */
  readonly draftApprovalId?: string;
  /** 保存或删除成功后（弹层已关）。 */
  readonly onSaved?: () => void;
}

export function RoutineDialog({ open, onOpenChange, routine, ...rest }: RoutineDialogProps) {
  const existing =
    routine === undefined ? undefined : "routine" in routine ? routine.routine : routine;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" data-testid="routine-dialog" className="gap-0 p-0">
        <RoutineDialogBody {...rest} routine={existing} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function RoutineDialogBody({
  session,
  botId,
  routine,
  draft,
  draftApprovalId,
  onSaved,
  close,
}: Omit<RoutineDialogProps, "open" | "onOpenChange" | "routine"> & {
  readonly routine: RoutineView | undefined;
  readonly close: () => void;
}) {
  const { t, i18n } = useLingui();
  const failureMessage = useRoutineFailureMessage();
  const device = deviceTimeZone();
  const editing = routine !== undefined;
  const [form, setForm] = useState<RoutineFormState>(() =>
    initRoutineForm(routine ?? draft, device),
  );
  const grants = useRoutineGrantWriter(session);
  const create = useCreateRoutine(session, botId, grants);
  const update = useUpdateRoutine(session, botId, routine?.routineId ?? "", grants);
  const approve = useAnswerApproval(session, botId, useExecutionApprovalAnswer(session));
  const remove = useDeleteRoutine(session, botId);
  const saving = create.isPending || update.isPending || approve.isPending;
  const desktopNodes = useBotDesktopNodes(session, ACTIVE_MARKET_DATA_DEMAND).data?.nodes ?? [];
  // connector 条件可引用的连接（ADR-0297 §1）：对这个 bot 至少只读；收到邮件随 Gmail 发布闸（目录里有 Gmail 才给选，§4）
  const connectionViews = useConnections(session, ACTIVE_MARKET_DATA_DEMAND).data ?? [];
  const catalog = useConnectorCatalog(session, ACTIVE_MARKET_DATA_DEMAND).data ?? [];
  const conditionConnections = {
    calendar: calendarConditionConnections(connectionViews, botId),
    email: emailConditionConnections(connectionViews, botId),
    emailAvailable: catalog.some((entry) => entry.connectorId === "gmail"),
  };
  const valid = isRoutineFormValid(form);
  const failure = routineFailureOf(create.error ?? update.error ?? approve.error ?? remove.error);

  const patch = (next: Partial<RoutineFormState>) => setForm((prev) => ({ ...prev, ...next }));
  const done = () => {
    close();
    onSaved?.();
  };

  const submit = () => {
    const write = buildRoutineWrite(form, routine);
    if (write === null || saving) return;
    if (write.kind === "create" && draftApprovalId !== undefined)
      approve.mutate(
        // 对话确认卡「Edit first」建的 Routine 不带自动下单：授权住执行环境，建好后在 Routine 设置面再开（SIG-91）
        {
          approvalId: draftApprovalId,
          approved: true,
          routine: (({ autoTrade: _autoTrade, ...input }) => input)(write.input),
        },
        { onSuccess: done },
      );
    else if (write.kind === "create")
      create.mutate(write.input, {
        // Routine 已建好：授权没写成也关弹窗（防重复建），原因走 toast
        onSuccess: ({ grantFailure }) => {
          if (grantFailure !== null) toast.warning(failureMessage(grantFailure));
          done();
        },
      });
    else update.mutate(write.patch, { onSuccess: done });
  };

  const requestDelete = async () => {
    if (routine === undefined || remove.isPending) return;
    const name = routine.name;
    const ok = await confirm({
      title: t`Delete routine`,
      description: i18n._(
        msg({ message: `Delete “${ph({ name })}”? Its past runs stay in the conversation.` }),
      ),
      confirmText: t`Delete routine`,
      cancelText: t`Cancel`,
      confirmProps: { variant: "destructive" },
    });
    if (ok) remove.mutate(routine.routineId, { onSuccess: done });
  };

  return (
    <form
      className="flex max-h-[85vh] min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <DialogHeader className="px-6 pt-6 pb-4">
        <DialogTitle>{editing ? t`Edit routine` : t`New routine`}</DialogTitle>
        <DialogDescription className="sr-only">
          {t`Orders a routine wants to place wait for your confirmation, unless you allow automatic orders.`}
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4" data-thin-scroll>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="routine-name">{t`Name`}</FieldLabel>
            <Input
              id="routine-name"
              data-testid="routine-name"
              value={form.name}
              maxLength={ROUTINE_NAME_MAX_LENGTH}
              onChange={(event) => patch({ name: event.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="routine-task">
              {form.triggerType === "condition"
                ? t`When it fires, the bot will`
                : form.triggerType === "webhook"
                  ? t`When a webhook arrives, the bot will`
                  : t`Each time, the bot will`}
            </FieldLabel>
            <Textarea
              id="routine-task"
              data-testid="routine-task"
              rows={3}
              value={form.task}
              maxLength={ROUTINE_TASK_MAX_LENGTH}
              placeholder={t`For example: summarize BTC and ETH funding and my open positions.`}
              onChange={(event) => patch({ task: event.target.value })}
            />
            <FieldDescription>
              {t`Orders a routine wants to place wait for your confirmation, unless you allow automatic orders.`}
            </FieldDescription>
          </Field>
          {/* task 来自读过第三方文本的对话（SIGLA-2027）：亲手改过 task 前，自动下单开着也一律等确认 */}
          {routine?.taskUntrusted === true && (
            <div
              role="note"
              data-testid="routine-task-untrusted-note"
              className="bg-warning/12 text-warning rounded-control flex gap-2.5 px-3 py-2.5"
            >
              <AlertTriangle
                className="mt-px size-4 shrink-0"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="text-label text-foreground flex flex-col gap-0.5">
                <span className="text-warning font-medium">
                  {t`This task came from a chat that read third-party text`}
                </span>
                {t`Orders from this routine wait for your confirmation, even with automatic orders on. Edit the task yourself to turn automatic orders back on.`}
              </span>
            </div>
          )}
          <Field>
            <FieldLabel>{t({ message: "Runs", context: "bot-routine-trigger" })}</FieldLabel>
            {editing ? (
              <span className="text-body-lg" data-testid="routine-trigger-fixed">
                {form.triggerType === "schedule"
                  ? t`On a schedule`
                  : form.triggerType === "webhook"
                    ? t`When a webhook arrives`
                    : t`When something happens`}
              </span>
            ) : (
              <Segmented<RoutineTriggerType>
                label={t({ message: "Runs", context: "bot-routine-trigger" })}
                data-testid="routine-trigger-type"
                options={[
                  { value: "condition", label: t`When something happens` },
                  { value: "schedule", label: t`On a schedule` },
                  { value: "webhook", label: t`When a webhook arrives` },
                ]}
                value={form.triggerType}
                onChange={(type) => setForm((prev) => withTriggerType(prev, type))}
              />
            )}
          </Field>
          {form.triggerType === "webhook" ? (
            routine === undefined ? (
              <WebhookCreateNote />
            ) : (
              <WebhookAddressFields
                session={session}
                botId={botId}
                routineId={routine.routineId}
                webhook={routine.webhook}
              />
            )
          ) : form.triggerType === "condition" ? (
            <ConditionFields
              draft={form.condition}
              connections={conditionConnections}
              onChange={(condition) => patch({ condition })}
            />
          ) : (
            <ScheduleFields
              draft={form.schedule}
              device={device}
              onChange={(next) => patch({ schedule: { ...form.schedule, ...next } })}
              // 关着的 Routine 不会跑：编辑它时不给「Next run」预告；开着但不生效时标暂停原因（SIGLA-1671）
              showNextRun={routine?.enabled !== false}
              blocker={routine?.enabled === true ? routine.blocker : null}
            />
          )}
          <Field>
            <FieldLabel>{t`Model`}</FieldLabel>
            <RadioGroup
              value={form.modelSlot}
              onValueChange={(value) => {
                if (value === "chat" || value === "check") patch({ modelSlot: value });
              }}
              data-testid="routine-model"
              className="grid grid-cols-2 gap-2"
            >
              <ModelOption slot="chat" label={t`Chat model`} sub={t`Best answers`} />
              <ModelOption
                slot="check"
                label={t`Watch model`}
                sub={t`Cheaper, for routines that fire often`}
              />
            </RadioGroup>
          </Field>
          <RoutineRunFields
            form={form}
            routine={routine}
            desktopNodes={desktopNodes}
            patch={patch}
            autoTradeAvailable={draftApprovalId === undefined}
          />
          {failure !== null && (
            <FieldError data-testid="routine-error">{failureMessage(failure)}</FieldError>
          )}
        </FieldGroup>
      </div>

      <DialogFooter className="border-border border-t px-6 py-4 sm:justify-between">
        {editing ? (
          <Button
            type="button"
            variant="ghost"
            data-testid="routine-delete"
            loading={remove.isPending}
            className="text-destructive hover:text-destructive"
            onClick={() => void requestDelete()}
          >
            {t`Delete routine`}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button type="button" variant="ghost" data-testid="routine-cancel" onClick={close}>
            {t`Cancel`}
          </Button>
          <Button
            type="submit"
            variant="primary"
            data-testid="routine-submit"
            loading={saving}
            disabled={!valid}
          >
            {editing ? t`Save` : t`Add routine`}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

/** 自动下单与「使用你的电脑」两组字段（webhook 触发器的放权限制，ADR-0305 §6 / §9）。 */
function RoutineRunFields({
  form,
  routine,
  desktopNodes,
  patch,
  autoTradeAvailable,
}: {
  readonly form: RoutineFormState;
  readonly routine: RoutineView | undefined;
  readonly desktopNodes: readonly DesktopNodeView[];
  readonly patch: (next: Partial<RoutineFormState>) => void;
  /** 对话确认卡「Edit first」建的 Routine 没有自动下单（授权住执行环境，建好后再开，SIG-91）。 */
  readonly autoTradeAvailable: boolean;
}) {
  const { t } = useLingui();
  return (
    <>
      {/* webhook 触发器（ADR-0305 §6）：自动下单只在手机上打开；已开的在 web 上只能关、调低 */}
      {autoTradeAvailable &&
        form.triggerType === "webhook" &&
        (routine?.autoTrade == null && routine?.autoTradeUnavailable !== true ? (
          <p
            data-testid="routine-auto-trade-webhook-phone"
            className="text-muted-foreground text-label leading-4"
          >
            {t`Automatic orders for a webhook routine can only be turned on in the Sigla app on your phone. Anyone with its address could then make it place orders within the budget.`}
          </p>
        ) : (
          <AutoTradeFields
            draft={form.autoTrade}
            current={routine?.autoTrade ?? null}
            webhook
            unavailable={routine?.autoTradeUnavailable === true}
            onChange={(autoTrade) => patch({ autoTrade })}
          />
        ))}
      {/* webhook 触发器（ADR-0305 §9）：不能绑电脑 */}
      {form.triggerType !== "webhook" && (
        <>
          {/* 开与调高只认手机会话（SIG-91）：没开的在 web 上不给开关（否则 Routine 先建好、授权再被 403），已开的只能关、调低 */}
          {autoTradeAvailable &&
            (routine?.autoTrade == null && routine?.autoTradeUnavailable !== true ? (
              <p
                data-testid="routine-auto-trade-phone"
                className="text-muted-foreground text-label leading-4"
              >
                {t`Turning on automatic orders for a routine, or raising its budget, only works in the Sigla app on your phone. Here you can turn it off or lower it.`}
              </p>
            ) : (
              <AutoTradeFields
                draft={form.autoTrade}
                current={routine?.autoTrade ?? null}
                unavailable={routine?.autoTradeUnavailable === true}
                onChange={(autoTrade) => patch({ autoTrade })}
              />
            ))}
          {routine !== undefined && (
            <RoutineDesktopNodeNotice desktopNodeId={routine.desktopNodeId} nodes={desktopNodes} />
          )}
          <DesktopNodeFields
            value={form.desktopNodeId}
            nodes={desktopNodes}
            onChange={(desktopNodeId) => patch({ desktopNodeId })}
          />
        </>
      )}
      {/* 两个都开（ADR-0267 §3）：用了电脑的那次触发，下单转审批——卡上明示。 */}
      {form.triggerType !== "webhook" && form.autoTrade.enabled && form.desktopNodeId !== null && (
        <p
          data-testid="routine-auto-trade-computer-note"
          className="text-muted-foreground text-label leading-4"
        >
          {t`In a run that used your computer, orders wait for your confirmation even with automatic orders on.`}
        </p>
      )}
    </>
  );
}

function ModelOption({
  slot,
  label,
  sub,
}: {
  readonly slot: ModelSlot;
  readonly label: string;
  readonly sub: string;
}) {
  const id = `routine-model-${slot}`;
  return (
    <FieldLabel htmlFor={id} className="rounded-container border p-3">
      <Field orientation="horizontal">
        <RadioGroupItem id={id} value={slot} data-testid={id} />
        <span className="flex flex-col gap-0.5">
          <span className="text-body font-medium">{label}</span>
          <span className="text-muted-foreground text-label font-normal">{sub}</span>
        </span>
      </Field>
    </FieldLabel>
  );
}

/** 定时触发器字段：Repeat / Day（仅每周）/ Time / Time zone + 「Next run」预告（按草稿现算）。 */
function ScheduleFields({
  draft,
  device,
  onChange,
  showNextRun,
  blocker,
}: {
  readonly draft: ScheduleDraft;
  readonly device: string;
  readonly onChange: (patch: Partial<ScheduleDraft>) => void;
  readonly showNextRun: boolean;
  /** 开着但不生效时的现算原因；新建 / 关着 = null。 */
  readonly blocker: RoutineView["blocker"] | null | undefined;
}) {
  const { t, i18n } = useLingui();
  const cadenceLabel = useCadenceLabel();
  const weekdayLabel = useWeekdayLabel();
  const relativeWhen = useRelativeWhen();
  const blockerReason = useRoutineBlockerReason();
  // 打开弹层那一刻为准：预告只作预览，不随秒跳
  const [now] = useState(() => Date.now());
  const next = relativeWhen(nextFireOf(draft, now), now, draft.tz);
  const day = next.day;
  const time = next.time;
  const reason = blocker == null ? null : blockerReason(blocker);
  const nextRunLabel =
    reason === null
      ? i18n._(msg({ message: `Next run: ${ph({ day })} at ${ph({ time })}.` }))
      : i18n._(
          msg({
            message: `Paused · ${ph({ reason })}`,
            comment: "Routine dialog next-run line when blocked",
          }),
        );

  return (
    <div data-testid="routine-schedule" className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor="routine-cadence">{t`Repeat`}</FieldLabel>
        <NativeSelect
          id="routine-cadence"
          data-testid="routine-cadence"
          className="w-full"
          value={draft.cadence}
          onChange={(event) => {
            const cadence = SCHEDULE_CADENCES.find((item) => item === event.target.value);
            if (cadence !== undefined) onChange({ cadence });
          }}
        >
          {SCHEDULE_CADENCES.map((cadence) => (
            <NativeSelectOption key={cadence} value={cadence}>
              {cadenceLabel(cadence)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {draft.cadence === "weekly" && (
        <Field>
          <FieldLabel htmlFor="routine-weekday">{t`Day`}</FieldLabel>
          <NativeSelect
            id="routine-weekday"
            data-testid="routine-weekday"
            className="w-full"
            value={String(draft.weekday)}
            onChange={(event) => {
              const weekday = ISO_WEEKDAYS.find((item) => String(item) === event.target.value);
              if (weekday !== undefined) onChange({ weekday });
            }}
          >
            {ISO_WEEKDAYS.map((weekday) => (
              <NativeSelectOption key={weekday} value={String(weekday)}>
                {weekdayLabel(weekday)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor="routine-time">{t`Time`}</FieldLabel>
        <Input
          id="routine-time"
          data-testid="routine-time"
          type="time"
          value={draft.time}
          onChange={(event) => {
            if (event.target.value !== "") onChange({ time: event.target.value });
          }}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="routine-tz">{t`Time zone`}</FieldLabel>
        <NativeSelect
          id="routine-tz"
          data-testid="routine-tz"
          className="w-full"
          value={draft.tz}
          onChange={(event) => onChange({ tz: event.target.value })}
        >
          {timeZoneOptions(draft.tz, device).map((tz) => (
            <NativeSelectOption key={tz} value={tz}>
              {tz}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {showNextRun && (
        <span data-testid="routine-next-run" className="text-muted-foreground text-label">
          {nextRunLabel}
        </span>
      )}
    </div>
  );
}

/**
 * 「允许使用你的电脑」（SIGLA-2259 / 2264，规格 §6，ADR-0267 §2 / ADR-0274 §9）：关，或一台打开着「允许 Bot 使用这台电脑」的电脑。
 * 单选卡摊开所有选项，每格写出信任与在线状态——选的时候就看得出「会不会推到手机」；绑定的电脑已被移除时保留原 id 并标出来。
 */
function DesktopNodeFields({
  value,
  nodes,
  onChange,
}: {
  readonly value: string | null;
  readonly nodes: readonly DesktopNodeView[];
  readonly onChange: (nodeId: string | null) => void;
}) {
  const { t } = useLingui();
  const eligible = nodes.filter((node) => node.enabled);
  const missing = value !== null && !nodes.some((node) => node.nodeId === value);
  return (
    <Field>
      <FieldLabel>{t`Use your computer`}</FieldLabel>
      <RadioGroup
        value={value ?? "off"}
        onValueChange={(next) => {
          if (next !== "off" && next === value) return;
          onChange(next === "off" ? null : next);
        }}
        data-testid="routine-desktop-node"
        className="grid gap-2 sm:grid-cols-3"
      >
        <DesktopNodeOption
          id="routine-desktop-node-off"
          value="off"
          label={t({ message: "Off", context: "toggle-state" })}
          sub={t`Bot won’t use a computer`}
          selected={value === null}
        />
        {eligible.map((node) => (
          <DesktopNodeOption
            key={node.nodeId}
            id={`routine-desktop-node-${node.nodeId}`}
            value={node.nodeId}
            label={node.name}
            sub={
              node.trusted
                ? node.online
                  ? t`Trusted · Online`
                  : t`Trusted · Offline`
                : node.online
                  ? t`Asks first · Online`
                  : t`Asks first · Offline`
            }
            selected={value === node.nodeId}
            laptop
          />
        ))}
        {missing && value !== null && (
          <DesktopNodeOption
            id={`routine-desktop-node-${value}`}
            value={value}
            label={t`Removed computer`}
            sub={t`Pick another one`}
            selected
            disabled
            warning
            laptop
          />
        )}
      </RadioGroup>
      <FieldDescription>
        {t`Only this computer. Until it's trusted, every step waits for your approval on your phone; if the computer is offline, that step fails.`}
      </FieldDescription>
    </Field>
  );
}

function DesktopNodeOption({
  id,
  value,
  label,
  sub,
  selected,
  laptop = false,
  disabled = false,
  warning = false,
}: {
  readonly id: string;
  readonly value: string;
  readonly label: string;
  readonly sub: string;
  readonly selected: boolean;
  readonly laptop?: boolean;
  readonly disabled?: boolean;
  readonly warning?: boolean;
}) {
  return (
    <FieldLabel
      htmlFor={id}
      className={cn(
        "rounded-control cursor-pointer border p-2.5",
        selected && "border-foreground",
        disabled && "cursor-default opacity-70",
      )}
    >
      <Field orientation="horizontal">
        <RadioGroupItem
          id={id}
          value={value}
          disabled={disabled}
          data-testid={id}
          className="mt-0.5"
        />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body flex items-center gap-1.5 font-medium">
            {laptop && (
              <Laptop className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            )}
            <span className="truncate">{label}</span>
          </span>
          <span
            className={cn(
              "text-label font-normal",
              warning ? "text-warning" : "text-muted-foreground",
            )}
          >
            {sub}
          </span>
        </span>
      </Field>
    </FieldLabel>
  );
}
