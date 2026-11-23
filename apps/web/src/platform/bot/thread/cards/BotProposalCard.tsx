// 确认卡（SIGLA-1658 / SIGLA-1831）：bot 的提案按意图快照渲染——标题按 tool、字段按意图结构（不是模型复述），确认 / 拒绝
// 两键。卡的状态取线程里该审批的回执（`proposalModel`），断线 / 驱逐后重连自然恢复；结算后另有一行回执追加在线程里。
// web 直接确认（ADR-0197 §2：写画像 / 建改 Routine 不动钱，不用手机）；Routine 卡另有「Edit first」打开编辑弹层。
// 改 Routine 卡（SIGLA-2018）列改前改后全文，没有「Edit first」。
// 升连接授予卡（SIGLA-2396，ADR-0295 §9）：「Let <bot> write to <connector> · <alias>?」+ 模型给的理由；「Allow writing」在连接缺写 scope
// 时先在这台设备上补授权（同开写那条路），回调成功再批准这张卡。
// 提出它的模型上下文读过第三方文本（闸理由码 `tainted_context`，SIGLA-1834）或本 Run 读过网页（`readUntrusted`）时，卡上标
// 「读过第三方文本」+ 来源域名（有的话）。
import { useState, type ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  AlarmClock,
  AlertCircle,
  CheckCircle2,
  Clock,
  KeyRound,
  Laptop,
  XCircle,
} from "lucide-react";

import type { ProposalStatus } from "@sigla/agent-tooling";
import type { BotOwnerSession } from "@sigla/bot";
import { PROFILE_MAX_ENTRIES, profileProposalReasons } from "@sigla/bot/shell";
import { useConnectionGrantApproval, type ConnectionGrantProposalCard } from "@sigla/connectors";
import type { ProposedRoutine, Trigger } from "@sigla/routines";
import { nextTriggerAt } from "@sigla/routines/shell";
import { ACTIVE_MARKET_DATA_DEMAND, formatChartDate, formatClockTime } from "@sigla/shared-kernel";
import { taintSourcesWithSkills } from "@sigla/skills/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

import {
  useCheckIntervalLabel,
  useConditionNotes,
  useConditionSummary,
  useRoutineWriteErrorMessage,
  useTriggerSummary,
} from "../chatCopy";
import type { ApprovalReceiptCard, ProposalCard, ProposeToolName } from "../proposalCards";
import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { ProposedRoutineUpdateBody } from "./ProposedRoutineUpdateBody";
import { SkillsInContextRow, TaintSourcesDetail } from "./SkillsInContext";

interface ToolCopy {
  readonly title: string;
  readonly decline: string;
  readonly confirm: string;
  readonly saved: string;
  /** 回执行：结算结论 + 这张提案是什么。 */
  readonly receipt: string;
}

function useProposalCopy() {
  const { t, i18n } = useLingui();
  const byTool: Readonly<Record<ProposeToolName, ToolCopy>> = {
    save_profile_entry: {
      title: t`Save to your profile?`,
      decline: t`Decline`,
      confirm: t`Confirm`,
      saved: t`Saved to your profile`,
      receipt: t`Profile update`,
    },
    retire_profile_entry: {
      title: t`Remove from your profile?`,
      decline: t`Keep it`,
      confirm: t`Remove`,
      saved: t`Removed from your profile`,
      receipt: t`Profile update`,
    },
    propose_routine: {
      title: t`Set up this routine?`,
      decline: t`Not now`,
      confirm: t`Set up`,
      saved: t`Routine created. Find it under Routines.`,
      receipt: t`Routine`,
    },
    propose_routine_update: {
      title: t`Update this routine?`,
      decline: t`Not now`,
      confirm: t`Update`,
      saved: t`Routine updated`,
      receipt: t`Routine update`,
    },
    propose_connection_grant: {
      title: t`Allow writing?`,
      decline: t`Decline`,
      confirm: t`Allow writing`,
      saved: t`Access updated`,
      receipt: t`Connection access`,
    },
  };
  return {
    of: (tool: ProposeToolName): ToolCopy => byTool[tool],
    status: (
      tool: ProposeToolName,
      status: Exclude<ProposalStatus, "pending" | "rejected">,
    ): string => {
      switch (status) {
        case "saved":
          return byTool[tool].saved;
        case "full":
          return i18n._(
            msg({
              message: `Not saved: your profile is full (${ph({ limit: PROFILE_MAX_ENTRIES })} entries). Remove one in Bot settings first.`,
            }),
          );
        case "declined":
          return t`Declined`;
        case "expired":
          return t`Expired. Nothing was changed.`;
        case "failed":
          return t`Couldn’t save this`;
      }
    },
  };
}

/** 「每 15 分钟 · 首次检查 10:15」/「每天 08:00 · Asia/Shanghai · 首次运行 10月27日 08:00」：今天之内只印时分。 */
function useRoutineCadenceLine(): (trigger: Trigger, ownerId: string, shownAt: number) => string {
  const { i18n } = useLingui();
  const triggerSummary = useTriggerSummary();
  const checkInterval = useCheckIntervalLabel();
  return (trigger, ownerId, shownAt) => {
    const next = nextTriggerAt(trigger, ownerId, new Date(shownAt));
    // webhook 触发器没有可预告的时刻：只说触发方式
    if (next === null) return triggerSummary(trigger);
    const first = next.getTime();
    const time =
      new Date(first).toDateString() === new Date(shownAt).toDateString()
        ? formatClockTime(first, i18n.locale)
        : formatChartDate(first, i18n.locale, { withTime: true });
    if (trigger.type === "condition") {
      const frequency = checkInterval(trigger.intervalMin);
      return i18n._(
        msg({
          message: `${ph({ frequency })} · first check ${ph({ time })}`,
          comment: "Routine proposal, e.g. “Every 15 minutes · first check 10:15”",
        }),
      );
    }
    const frequency = triggerSummary(trigger);
    return i18n._(
      msg({
        message: `${ph({ frequency })} · first run ${ph({ time })}`,
        comment: "Routine proposal, e.g. “Every day 08:00 · Asia/Shanghai · first run 08:00”",
      }),
    );
  };
}

/** Routine 提案：名字 + 频率与首次时间 + 任务；条件逐条、检查说明与模型槽按结构附在后面。 */
function ProposedRoutineBody({
  routine,
  ownerId,
  pending,
  session,
}: {
  routine: ProposedRoutine;
  ownerId: string;
  session?: BotOwnerSession | null | undefined;
  /** 还在等答复：才预告首次时间（答过的卡留在历史里，「从现在算」的时间不再是真的）。 */
  pending: boolean;
}) {
  const { t } = useLingui();
  const cadenceLine = useRoutineCadenceLine();
  const conditionSummary = useConditionSummary();
  const conditionNotes = useConditionNotes();
  // 首次时间按卡出现的时刻预告（挂载时取一次；服务端按确认时刻排程，停留跨过一拍会偏早一拍）
  const [shownAt] = useState(Date.now);
  const { trigger } = routine;
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="bg-fill-2 rounded-container flex size-9 shrink-0 items-center justify-center">
          <AlarmClock className="size-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className="text-body block leading-5 font-medium break-words"
            data-testid="proposal-name"
          >
            {routine.name}
          </span>
          {pending && (
            <span className="text-muted-foreground text-label block leading-4">
              {cadenceLine(trigger, ownerId, shownAt)}
            </span>
          )}
        </span>
      </div>
      <p className="text-body leading-5 break-words">{routine.task}</p>
      <div className="flex flex-col gap-0.5">
        {trigger.type === "condition" && (
          <>
            <span className="text-muted-foreground text-label leading-4">
              {t`Alerts when any of these is true`}
            </span>
            {trigger.conditions.map((condition, index) => (
              <span
                key={`${String(index)}-${condition.kind}`}
                className="text-label leading-4"
                data-testid={`proposal-condition-${String(index)}`}
              >
                {`· ${conditionSummary(condition)}`}
              </span>
            ))}
            {conditionNotes(trigger).map((note) => (
              <span key={note} className="text-muted-foreground text-label leading-4">
                {note}
              </span>
            ))}
          </>
        )}
        <span className="text-muted-foreground text-label leading-4">
          {routine.modelSlot === "check" ? t`Uses your watch model` : t`Uses your chat model`}
        </span>
        {/* webhook Routine（ADR-0305 §10）：批准后不签发令牌，地址只能在 Routine 设置里另外生成 */}
        {trigger.type === "webhook" && (
          <span
            className="text-muted-foreground text-label leading-4"
            data-testid="proposal-webhook-address-note"
          >
            {t`It has no webhook address yet. After you confirm, generate one in the routine’s settings.`}
          </span>
        )}
      </div>
      {routine.desktopNodeName !== null && (
        <div
          data-testid="proposal-desktop-node"
          className="rounded-control ring-border flex items-start gap-2.5 p-2.5 ring-1"
        >
          <span
            aria-hidden="true"
            className="bg-fill-2 rounded-control flex size-7 shrink-0 items-center justify-center"
          >
            <Laptop className="size-4" strokeWidth={1.5} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body leading-5 font-medium">
              <Trans>Can use your computer · {routine.desktopNodeName}</Trans>
            </span>
            <span className="text-muted-foreground text-label leading-4">
              {routine.desktopNodeTrusted ? (
                <Trans>{routine.desktopNodeName} is trusted, so steps run without asking.</Trans>
              ) : (
                <Trans>
                  {routine.desktopNodeName} isn’t trusted, so each step waits for your approval on
                  your phone. If it’s offline, that step fails.
                </Trans>
              )}
            </span>
          </span>
        </div>
      )}
    </>
  );
}

const STATUS_ICON = {
  saved: CheckCircle2,
  full: AlertCircle,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
  failed: AlertCircle,
} as const satisfies Record<Exclude<ProposalStatus, "pending">, unknown>;

/** 结算后的一句话：Routine 被拒按原因码，其余按状态。 */
function useStatusText(): (card: ProposalCard | ApprovalReceiptCard) => string {
  const { t } = useLingui();
  const copy = useProposalCopy();
  const routineFailure = useRoutineWriteErrorMessage();
  return (card) => {
    if (card.status === "pending") return "";
    if (card.status !== "rejected") return copy.status(card.tool, card.status);
    if (
      card.tool === "save_profile_entry" ||
      card.tool === "retire_profile_entry" ||
      card.rejection === undefined
    )
      return copy.status(card.tool, "failed");
    if (card.tool === "propose_connection_grant")
      return card.rejection === "needs_authorization"
        ? t`Not changed: permission to write wasn’t granted.`
        : t`Not changed: this connection needs attention. Check it in Connectors.`;
    return card.rejection === "routine_changed"
      ? t`Not changed: the routine was edited after this was proposed.`
      : routineFailure(card.rejection);
  };
}

function StatusLine({
  status,
  text,
}: {
  status: Exclude<ProposalStatus, "pending">;
  text: string;
}) {
  const StatusIcon = STATUS_ICON[status];
  return (
    <>
      <StatusIcon
        className={
          status === "saved"
            ? "text-long size-3.5 shrink-0"
            : "text-muted-foreground size-3.5 shrink-0"
        }
        aria-hidden="true"
      />
      <span className="text-muted-foreground text-label leading-4">{text}</span>
    </>
  );
}

/**
 * 回执行（SIGLA-1831）：一张审批结算了——追加在结算那一刻的末条消息之后，确认卡已滚走也看得到结论。
 * 「Routine · BTC 60k」+ 结论（与卡上状态行同一份文案）。
 */
export function BotApprovalReceipt({
  card,
  onOpenRoutine,
}: {
  card: ApprovalReceiptCard;
  /** 「去生成地址」（ADR-0305 §10）：打开该 Routine 的设置；不传（交易页窄栏）不出按钮。 */
  onOpenRoutine?: ((routineId: string) => void) | undefined;
}) {
  const { t } = useLingui();
  const copy = useProposalCopy();
  const statusText = useStatusText();
  const subject =
    card.tool === "propose_routine"
      ? card.routine.name
      : card.tool === "propose_routine_update"
        ? card.update.name
        : card.tool === "propose_connection_grant"
          ? `${card.grant.title} · ${card.grant.alias}`
          : card.body;
  const addressRoutineId =
    card.tool === "propose_routine" || card.tool === "propose_routine_update"
      ? card.webhookAddressRoutineId
      : null;
  return (
    <div
      data-testid={`bot-approval-receipt-${card.approvalId}`}
      className="bg-fill-2 rounded-container flex max-w-[560px] flex-col gap-1 px-3 py-2"
    >
      <span className="text-label leading-4 break-words">
        <span className="font-medium">{copy.of(card.tool).receipt}</span>
        {` · ${subject}`}
      </span>
      <span className="flex items-center gap-2">
        <StatusLine status={card.status} text={statusText(card)} />
      </span>
      {addressRoutineId !== null && onOpenRoutine !== undefined && (
        <Button
          type="button"
          size="small"
          variant="outline"
          className="mt-1 self-start"
          data-testid="receipt-generate-webhook-address"
          onClick={() => onOpenRoutine(addressRoutineId)}
        >
          {t`Generate address`}
        </Button>
      )}
    </div>
  );
}

export function BotProposalCard({
  card,
  botName,
  ownerId,
  untrustedDomains,
  answering,
  error,
  onAnswer,
  onEditFirst,
  session,
  botId,
}: {
  card: ProposalCard;
  /** 升连接授予卡（SIGLA-2396）补授权要用：会话与本 bot。 */
  session?: BotOwnerSession | undefined;
  botId?: string | undefined;
  /** 本 bot 的名字（推断类画像卡写「<bot> 的推断」）。 */
  botName: string;
  /** 线程所有者（条件 Routine 的检查节拍按所有者错开，预告首次检查要用）。 */
  ownerId: string;
  /** 本次回答读过网页内容 → 来源域名（可能为空）；没读过 → null。卡上「读过第三方文本」另看 `card.readThirdPartyText`（上下文级，SIGLA-1834）。 */
  untrustedDomains: readonly string[] | null;
  /** 这张卡的答复正在提交：确认 / 拒绝（另一键禁用）；没在提交 → null。 */
  answering: "approve" | "decline" | null;
  /** 提交失败的一句话（已答过 / 网络）；没有 → null。 */
  error: string | null;
  onAnswer: (approved: boolean) => void;
  /** Routine 卡「Edit first」：打开编辑弹层预填这张提案。 */
  onEditFirst: (routine: ProposedRoutine) => void;
}) {
  const { t } = useLingui();
  const toolCopy = useProposalCopy().of(card.tool);
  const statusText = useStatusText();
  const isProfile = card.tool === "save_profile_entry" || card.tool === "retire_profile_entry";

  return (
    <section
      data-testid={`bot-proposal-${card.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <span className="text-muted-foreground text-label leading-4">{toolCopy.title}</span>
      {isProfile ? (
        <ProfileProposalBody card={card} botName={botName} untrustedDomains={untrustedDomains} />
      ) : (
        <>
          <ApprovalSourceBlock
            executionTargets={[]}
            readThirdPartyText={card.readThirdPartyText}
            taintSources={card.taintSources}
            skillsInContext={card.skillsInContext}
            untrustedDomains={untrustedDomains}
          />
          {card.tool === "propose_routine" ? (
            <ProposedRoutineBody
              routine={card.routine}
              ownerId={ownerId}
              pending={card.status === "pending"}
              session={session}
            />
          ) : card.tool === "propose_routine_update" ? (
            <ProposedRoutineUpdateBody update={card.update} />
          ) : (
            <ConnectionGrantBody card={card} botName={botName} />
          )}
        </>
      )}
      {card.status === "pending" &&
      card.tool === "propose_connection_grant" &&
      session != null &&
      botId !== undefined ? (
        <ConnectionGrantActions
          card={card}
          session={session}
          botId={botId}
          answering={answering}
          onAnswer={onAnswer}
        />
      ) : card.status === "pending" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="small"
            variant="primary"
            loading={answering === "approve"}
            disabled={answering === "decline"}
            onClick={() => onAnswer(true)}
            data-testid="proposal-confirm"
          >
            {toolCopy.confirm}
          </Button>
          {card.tool === "propose_routine" && (
            <Button
              type="button"
              size="small"
              variant="outline"
              disabled={answering !== null}
              onClick={() => onEditFirst(card.routine)}
              data-testid="proposal-edit"
            >
              {t`Edit first`}
            </Button>
          )}
          <Button
            type="button"
            size="small"
            variant="ghost"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onClick={() => onAnswer(false)}
            data-testid="proposal-decline"
          >
            {toolCopy.decline}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2" data-testid="proposal-status">
          <StatusLine status={card.status} text={statusText(card)} />
        </div>
      )}
      {error !== null && (
        <span role="alert" className="text-destructive text-label leading-4">
          {error}
        </span>
      )}
    </section>
  );
}

/**
 * 画像卡（SIGLA-2023，稿 `web-bot-chat` memory=mixed / edge）：为什么要确认——读过第三方文本（来源域名）/ 是 bot 的推断（「你没直接说」）
 * ——一块；要写的那条；再一行「还没保存」的说明。两种原因都有时都列出，说明行按读过第三方文本写。
 */
function ProfileProposalBody({
  card,
  botName,
  untrustedDomains,
}: {
  card: Extract<ProposalCard, { tool: "save_profile_entry" | "retire_profile_entry" }>;
  botName: string;
  untrustedDomains: readonly string[] | null;
}) {
  const { t, i18n } = useLingui();
  const { tainted, taintSources, domains, inferred } = profileProposalReasons(
    { ...card, taintSources: taintSourcesWithSkills(card.taintSources, card.skillsInContext) },
    untrustedDomains,
  );
  const reasons: {
    readonly key: string;
    readonly title: string;
    readonly detail: ReactNode;
  }[] = [
    ...(tainted
      ? [
          {
            key: "tainted",
            title: t`Read third-party text`,
            detail: (
              <TaintSourcesDetail
                sources={taintSources}
                fallback={domains.length > 0 ? domains.join(" · ") : null}
                className="text-muted-foreground break-words"
              />
            ),
          },
        ]
      : []),
    ...(inferred
      ? [
          {
            key: "inferred",
            title: i18n._(msg({ message: `${ph({ botName })}’s guess` })),
            detail: (
              <span className="text-muted-foreground break-words">{t`You didn’t say this directly`}</span>
            ),
          },
        ]
      : []),
  ];
  const pending = card.status === "pending";
  return (
    <>
      {reasons.length > 0 && (
        <div
          className="bg-fill-3 rounded-control flex flex-col gap-1.5 px-2.5 py-2"
          data-testid="proposal-reason"
        >
          {reasons.map((reason) => (
            <span key={reason.key} className="text-label flex flex-col gap-0.5 leading-4">
              <span className="text-warning font-medium">{reason.title}</span>
              {reason.detail}
            </span>
          ))}
        </div>
      )}
      {card.skillsInContext.length > 0 && (
        <div className="bg-fill-3 rounded-control px-2.5 py-2">
          <SkillsInContextRow items={card.skillsInContext} />
        </div>
      )}
      {card.tool === "save_profile_entry" && card.before !== null ? (
        <p className="text-body-lg leading-6 break-words">
          <span className="text-text-3 line-through">{card.before}</span>
          <span className="text-text-3" aria-hidden="true">
            {" → "}
          </span>
          <span className="font-medium">{card.body}</span>
        </p>
      ) : (
        <p className="text-body-lg leading-6 font-medium break-words">{card.body}</p>
      )}
      {pending && reasons.length > 0 && (
        <span className="text-muted-foreground text-label leading-4">
          {tainted
            ? t`Not saved yet. This reply read a web page, so it needs your OK.`
            : t`Not saved yet. Bots ask before saving what they infer.`}
        </span>
      )}
    </>
  );
}

/** 升连接授予卡的正文：要开的是哪个连接、模型给的理由、开了之后怎么确认。 */
function ConnectionGrantBody({
  card,
  botName,
}: {
  card: ConnectionGrantProposalCard;
  botName: string;
}) {
  const { t, i18n } = useLingui();
  const { grant } = card;
  const target = `${grant.title} · ${grant.alias}`;
  return (
    <>
      <div className="flex items-start gap-3">
        <span className="bg-fill-2 rounded-container flex size-9 shrink-0 items-center justify-center">
          <KeyRound className="size-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className="text-body block leading-5 font-medium break-words"
            data-testid="proposal-connection-grant-title"
          >
            {grant.upgrade
              ? i18n._(msg({ message: `Let ${ph({ botName })} write to ${ph({ target })}?` }))
              : i18n._(
                  msg({
                    message: `Let ${ph({ botName })} write to ${ph({ target })} without asking?`,
                  }),
                )}
          </span>
          {grant.externalAccount !== null && (
            <span className="text-muted-foreground text-label block leading-4 break-all">
              {grant.externalAccount}
            </span>
          )}
        </span>
      </div>
      <p className="text-body leading-5 break-words" data-testid="proposal-connection-grant-reason">
        {grant.reason}
      </p>
      <span className="text-muted-foreground text-label leading-4">
        {grant.autoOwn
          ? t`Changes to your own space happen without asking. Anything sent to other people still needs your OK.`
          : t`Each change still needs your OK on a card.`}
      </span>
    </>
  );
}

/**
 * 「Allow writing / Decline」：连接缺写 scope 时「Allow writing」先在这台设备上补授权（web 在点击的同步段里开窗），回调成功自动批准；
 * 等待期间显示进行中，可取消（卡仍待确认）。
 */
function ConnectionGrantActions({
  card,
  session,
  botId,
  answering,
  onAnswer,
}: {
  card: ConnectionGrantProposalCard;
  session: BotOwnerSession;
  botId: string;
  answering: "approve" | "decline" | null;
  onAnswer: (approved: boolean) => void;
}) {
  const { t } = useLingui();
  const copy = useProposalCopy().of(card.tool);
  const port = shellAdapter().connectAuth;
  const approval = useConnectionGrantApproval(session, port, {
    demand: ACTIVE_MARKET_DATA_DEMAND,
    botId,
    grant: card.grant,
    approve: () => onAnswer(true),
  });
  if (approval.authorizing) {
    return (
      <div className="flex flex-wrap items-center gap-2" data-testid="proposal-authorizing">
        <span className="text-body text-muted-foreground flex items-center gap-2">
          <Spinner className="size-4" />
          {t`Waiting for permission…`}
        </span>
        {(approval.blocked || port.kind === "external") && (
          <Button size="small" variant="secondary" onClick={approval.reopen}>
            {t`Open sign-in`}
          </Button>
        )}
        <Button size="small" variant="ghost" onClick={approval.cancel}>
          {t`Cancel`}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="small"
          variant="primary"
          loading={answering === "approve"}
          disabled={answering === "decline"}
          onClick={approval.allow}
          data-testid="proposal-confirm"
        >
          {copy.confirm}
        </Button>
        <Button
          type="button"
          size="small"
          variant="ghost"
          loading={answering === "decline"}
          disabled={answering === "approve"}
          onClick={() => onAnswer(false)}
          data-testid="proposal-decline"
        >
          {copy.decline}
        </Button>
      </div>
      {approval.failed !== null && (
        <span className="text-label text-destructive" role="alert">
          {approval.failed === "denied"
            ? t`Write access wasn’t granted. This bot keeps its current access.`
            : t`Couldn’t turn on write access. Please try again.`}
        </span>
      )}
    </div>
  );
}
