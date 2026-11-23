// 改 Routine 确认卡的正文（SIGLA-2018，ADR-0242 §11）：名字 + 改前改后全文。task 变了两份 task 都全文列出；触发器变了两份触发器
// 都按结构列出（频率 + 逐条条件）。没变的那项不重复展示。按意图快照渲染（「改前」是建卡那一刻库里的值），不读模型复述。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { AlarmClock } from "lucide-react";

import type { ProposedRoutineUpdate, RoutineWebhookChange, Trigger } from "@sigla/routines";

import { useConditionSummary, useTriggerSummary } from "../chatCopy";

function TriggerLines({ trigger }: { trigger: Trigger }) {
  const triggerSummary = useTriggerSummary();
  const conditionSummary = useConditionSummary();
  return (
    <>
      <span className="text-label leading-4">{triggerSummary(trigger)}</span>
      {trigger.type === "condition" &&
        trigger.conditions.map((condition, index) => (
          <span key={`${String(index)}-${condition.kind}`} className="text-label leading-4">
            {`· ${conditionSummary(condition)}`}
          </span>
        ))}
    </>
  );
}

function RevisionBlock({
  label,
  side,
  children,
}: {
  label: string;
  side: "before" | "after";
  children: React.ReactNode;
}) {
  return (
    <div
      className={
        side === "before"
          ? "bg-fill-2 rounded-control text-muted-foreground flex flex-col gap-1 px-2.5 py-2"
          : "border-border rounded-control flex flex-col gap-1 border px-2.5 py-2"
      }
      data-testid={`proposal-update-${side}`}
    >
      <span className="text-muted-foreground text-label leading-4 font-medium">{label}</span>
      {children}
    </div>
  );
}

/** 改成 / 改离 webhook 的后果（ADR-0305 §10）：按意图快照逐条写，不是猜。 */
function WebhookChangeLines({ change }: { change: RoutineWebhookChange }) {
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
    <div
      className="bg-warning/12 rounded-control flex flex-col gap-1 px-2.5 py-2"
      data-testid="proposal-webhook-change"
    >
      {lines.map((line) => (
        <span key={line} className="text-label leading-4">
          {line}
        </span>
      ))}
    </div>
  );
}

export function ProposedRoutineUpdateBody({ update }: { update: ProposedRoutineUpdate }) {
  const { t } = useLingui();
  const { before, after, taskChanged, triggerChanged } = update;
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="bg-fill-2 rounded-container flex size-9 shrink-0 items-center justify-center">
          <AlarmClock className="size-[18px]" aria-hidden="true" />
        </span>
        <span
          className="text-body min-w-0 flex-1 leading-5 font-medium break-words"
          data-testid="proposal-name"
        >
          {update.name}
        </span>
      </div>
      {taskChanged && (
        <div className="flex flex-col gap-2">
          <RevisionBlock label={t`Task before`} side="before">
            <p className="text-body leading-5 break-words whitespace-pre-wrap">{before.task}</p>
          </RevisionBlock>
          <RevisionBlock label={t`Task after`} side="after">
            <p className="text-body leading-5 break-words whitespace-pre-wrap">{after.task}</p>
          </RevisionBlock>
        </div>
      )}
      {triggerChanged && (
        <div className="flex flex-col gap-2">
          <RevisionBlock label={t`Schedule before`} side="before">
            <TriggerLines trigger={before.trigger} />
          </RevisionBlock>
          <RevisionBlock label={t`Schedule after`} side="after">
            <TriggerLines trigger={after.trigger} />
          </RevisionBlock>
        </div>
      )}
      {update.webhookChange !== null && <WebhookChangeLines change={update.webhookChange} />}
      <span className="text-muted-foreground text-label leading-4">
        {update.webhookChange?.kind === "to_webhook"
          ? t`Model and on/off stay as they are.`
          : t`Automatic trading, model and on/off stay as they are.`}
      </span>
    </>
  );
}
