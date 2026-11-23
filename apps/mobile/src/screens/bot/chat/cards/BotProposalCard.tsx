// 确认卡（SIGLA-1658 / SIGLA-1831）：bot 的提案按意图快照渲染——标题按 tool、字段按意图结构（不是模型复述），确认 / 拒绝
// 两键。卡的状态取线程里该审批的回执（`proposalModel`），断线 / 驱逐后重连自然恢复「待确认」。
// 答复走 HTTP（会话鉴权），批准即服务端执行、不续跑模型，回执经 WS 推进线程；本组件只发答复、显示在途。结算后另有一行回执
// （`BotApprovalReceipt`）追加在线程里。Routine 提案（SIGLA-1661）复用本卡：触发器按结构
// 渲染（时间表一句 / 条件逐条 + 检查间隔说明），不读模型复述。
// Routine 卡照稿 `mobile-bot-chat`（SIGLA-1681）：闹钟 + 名字 + 「频率 · 首次检查 / 运行时间」+ 任务说明，「Not now」/「Set up」两键；
// 首次时间用与服务端排程同一条式子（`nextTriggerAt`）按卡出现的时刻预告。
// 提出它的模型上下文读过第三方文本（闸理由码 `tainted_context`，SIGLA-1834）或本 Run 读过网页（`readUntrusted`）时，卡上标
// 「读过第三方文本」+ 来源域名（有的话）。改 Routine 卡（SIGLA-2018）列改前改后全文（`ProposedRoutineUpdateBody`）。
// 升连接授予卡（SIGLA-2396，ADR-0295 §9，对齐 web 同名卡）：「Allow writing」在连接缺写 scope 时先开系统认证会话补授权，回调成功再批准。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type { ProposalStatus } from "@sigla/agent-tooling";
import type { BotOwnerSession } from "@sigla/bot";
import { PROFILE_MAX_ENTRIES, profileProposalReasons } from "@sigla/bot/shell";
import { useConnectionGrantApproval, type ConnectionGrantProposalCard } from "@sigla/connectors";
import type { ProposedRoutine, Trigger } from "@sigla/routines";
import { nextTriggerAt } from "@sigla/routines/shell";
import { ACTIVE_MARKET_DATA_DEMAND, formatChartDate, formatClockTime } from "@sigla/shared-kernel";

import { MOBILE_CONNECT_AUTH_PORT } from "../../../../platform/bot/connectAuthSession";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, Spinner, type IconName } from "../../../../ui";
import { useConditionNotes, useConditionSummary } from "../../conditionCopy";
import {
  useCheckIntervalLabel,
  useRoutineWriteErrorMessage,
  useTriggerSummary,
} from "../../triggerCopy";
import type { ApprovalReceiptCard, ProposalCard, ProposeToolName } from "../proposalCards";
import { useSourcesLine } from "./ApprovalSourceBlock";
import { ProposedRoutineUpdateBody } from "./routine/ProposedRoutineUpdateBody";
import { SkillsInContextRow, TaintSourcesLine } from "./SkillsInContext";
import { useTaintSourcesText } from "./taintSourcesCopy";

interface ToolCopy {
  readonly title: string;
  readonly decline: string;
  readonly confirm: string;
  readonly saved: string;
  /** 回执行：这张提案是什么。 */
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

/** Routine 提案：闹钟 + 名字 + 频率与首次时间 + 任务；条件逐条、检查说明与模型槽按结构附在后面。 */
function ProposedRoutineBody({
  testID,
  routine,
  ownerId,
  pending,
}: {
  testID: string;
  routine: ProposedRoutine;
  ownerId: string;
  /** 还在等答复：才预告首次时间（答过的卡留在历史里，「从现在算」的时间不再是真的）。 */
  pending: boolean;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const cadenceLine = useRoutineCadenceLine();
  const conditionSummary = useConditionSummary();
  const conditionNotes = useConditionNotes();
  // 首次时间按卡出现的时刻预告（挂载时取一次；服务端按确认时刻排程，停留跨过一拍会偏早一拍）
  const [shownAt] = useState(Date.now);
  const { trigger } = routine;
  return (
    <>
      <View testID={`${testID}-routine`} className="flex-row items-center gap-[12px]">
        <View
          // radius-exempt: 提议卡图标块 40 / 圆角 12，稿 `mobile-bot-chat`
          className="h-[40px] w-[40px] items-center justify-center rounded-[12px] bg-fill-2"
        >
          <Icon name="alarm-outline" size={20} color={colors.foreground} />
        </View>
        <View className="min-w-0 flex-1 gap-[2px]">
          <Text
            selectable
            testID={`${testID}-name`}
            className="text-title font-bold text-foreground"
          >
            {routine.name}
          </Text>
          {pending && (
            <Text testID={`${testID}-cadence`} className="text-body text-muted-foreground">
              {cadenceLine(trigger, ownerId, shownAt)}
            </Text>
          )}
        </View>
      </View>
      <Text selectable testID={`${testID}-task`} className="text-body text-foreground">
        {routine.task}
      </Text>
      <View className="gap-0.5">
        {trigger.type === "condition" && (
          <>
            <Text className="text-caption text-muted-foreground">
              {t`Alerts when any of these is true`}
            </Text>
            {trigger.conditions.map((condition, index) => (
              <Text
                key={`${String(index)}-${condition.kind}`}
                testID={`${testID}-condition-${String(index)}`}
                className="text-caption text-foreground"
              >
                {`· ${conditionSummary(condition)}`}
              </Text>
            ))}
            {conditionNotes(trigger).map((note) => (
              <Text key={note} className="text-caption text-muted-foreground">
                {note}
              </Text>
            ))}
          </>
        )}
        <Text className="text-caption text-muted-foreground">
          {routine.modelSlot === "check" ? t`Uses your watch model` : t`Uses your chat model`}
        </Text>
        {/* webhook Routine（ADR-0305 §10）：批准后不签发令牌，地址只能在 Routine 设置里另外生成 */}
        {trigger.type === "webhook" && (
          <Text
            testID={`${testID}-webhook-address-note`}
            className="text-caption text-muted-foreground"
          >
            {t`It has no webhook address yet. After you confirm, generate one in the routine’s settings.`}
          </Text>
        )}
      </View>
      {routine.desktopNodeName !== null && (
        <View
          testID={`${testID}-desktop-node`}
          className="flex-row items-start gap-[10px] rounded-md border border-border p-2.5"
        >
          <View
            // radius-exempt: 电脑图标块 28 / 圆角 8，稿 `mobile-bot-chat`（routine-computer=bound）
            className="h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[8px] bg-fill-2"
          >
            <Icon name="laptop-outline" size={16} color={colors.foreground} />
          </View>
          <View className="min-w-0 flex-1 gap-[2px]">
            <Text className="text-body font-medium text-foreground">
              <Trans>Can use your computer · {routine.desktopNodeName}</Trans>
            </Text>
            <Text className="text-label text-muted-foreground">
              {routine.desktopNodeTrusted ? (
                <Trans>{routine.desktopNodeName} is trusted, so steps run without asking.</Trans>
              ) : (
                <Trans>
                  {routine.desktopNodeName} isn’t trusted, so each step waits for your approval on
                  your phone. If it’s offline, that step fails.
                </Trans>
              )}
            </Text>
          </View>
        </View>
      )}
    </>
  );
}

const STATUS_ICON: Record<Exclude<ProposalStatus, "pending">, IconName> = {
  saved: "checkmark-circle",
  full: "alert-circle-outline",
  rejected: "alert-circle-outline",
  declined: "close-circle-outline",
  expired: "time-outline",
  failed: "alert-circle-outline",
};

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
  testID,
  status,
  text,
}: {
  testID: string;
  status: Exclude<ProposalStatus, "pending">;
  text: string;
}) {
  const colors = useThemeColors();
  return (
    <View testID={testID} className="flex-row items-center gap-1.5">
      <Icon
        name={STATUS_ICON[status]}
        size={14}
        color={status === "saved" ? colors.long : colors.text3}
      />
      <Text className="flex-1 text-caption text-muted-foreground">{text}</Text>
    </View>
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
  /** 「去生成地址」（ADR-0305 §10）：打开该 Routine 的设置。 */
  onOpenRoutine: (routineId: string) => void;
}) {
  const { t } = useLingui();
  const copy = useProposalCopy();
  const statusText = useStatusText();
  const testID = `bot-approval-receipt-${card.approvalId}`;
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
    <View testID={testID} className="gap-1 rounded-md bg-fill-3 px-2.5 py-2">
      <Text className="text-caption text-foreground">
        <Text className="font-semibold">{copy.of(card.tool).receipt}</Text>
        {` · ${subject}`}
      </Text>
      <StatusLine testID={`${testID}-status`} status={card.status} text={statusText(card)} />
      {addressRoutineId !== null && (
        <Button
          testID={`${testID}-generate-address`}
          variant="secondary"
          size="small"
          className="mt-1 self-start"
          onPress={() => onOpenRoutine(addressRoutineId)}
        >
          {t`Generate address`}
        </Button>
      )}
    </View>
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
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { sources: taintSources, line: sourcesLine } = useSourcesLine(
    card.taintSources,
    card.skillsInContext,
    untrustedDomains,
  );
  const toolCopy = useProposalCopy().of(card.tool);
  const statusText = useStatusText();
  const testID = `bot-proposal-${card.toolCallId}`;
  const isProfile = card.tool === "save_profile_entry" || card.tool === "retire_profile_entry";

  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      {/* 稿 `mobile-bot-chat`：标题一律是眉标（画像卡 SIGLA-2024 起同 Routine 卡） */}
      <Text className="text-label text-text-3">{toolCopy.title}</Text>
      {isProfile ? (
        <ProfileProposalBody
          testID={testID}
          card={card}
          botName={botName}
          untrustedDomains={untrustedDomains}
        />
      ) : (
        <>
          <SkillsInContextRow items={card.skillsInContext} testID={testID} />
          {(card.readThirdPartyText || taintSources.length > 0 || untrustedDomains !== null) && (
            <View
              testID={`${testID}-untrusted`}
              className="flex-row items-start gap-1.5 rounded-md bg-fill-3 px-2.5 py-2"
            >
              <Icon name="globe-outline" size={14} color={colors.warning} />
              <View className="flex-1 gap-0.5">
                <Text className="text-caption font-semibold text-foreground">
                  {t`Read third-party text`}
                </Text>
                {sourcesLine !== null && (
                  <TaintSourcesLine sources={taintSources} line={sourcesLine} />
                )}
              </View>
            </View>
          )}
          {card.tool === "propose_routine" ? (
            <ProposedRoutineBody
              testID={testID}
              routine={card.routine}
              ownerId={ownerId}
              pending={card.status === "pending"}
            />
          ) : card.tool === "propose_routine_update" ? (
            <ProposedRoutineUpdateBody testID={testID} update={card.update} />
          ) : (
            <ConnectionGrantBody testID={testID} card={card} botName={botName} />
          )}
        </>
      )}
      {card.status === "pending" &&
      card.tool === "propose_connection_grant" &&
      session != null &&
      botId !== undefined ? (
        <ConnectionGrantActions
          testID={testID}
          card={card}
          session={session}
          botId={botId}
          answering={answering}
          onAnswer={onAnswer}
        />
      ) : card.status === "pending" ? (
        <View className="gap-[8px]">
          <View className="flex-row gap-[8px]">
            <Button
              testID={`${testID}-decline`}
              variant="secondary"
              size="regular"
              className="flex-1"
              loading={answering === "decline"}
              disabled={answering === "approve"}
              onPress={() => onAnswer(false)}
            >
              {toolCopy.decline}
            </Button>
            <Button
              testID={`${testID}-confirm`}
              variant="primary"
              size="regular"
              className="flex-1"
              loading={answering === "approve"}
              disabled={answering === "decline"}
              onPress={() => onAnswer(true)}
            >
              {toolCopy.confirm}
            </Button>
          </View>
        </View>
      ) : (
        <StatusLine testID={`${testID}-status`} status={card.status} text={statusText(card)} />
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

/**
 * 画像卡（SIGLA-2024，稿 `mobile-bot-chat` memory=mixed / edge）：为什么要确认——读过第三方文本（来源域名）/ 是 bot 的推断（「你没直接说」）
 * ——一块；要写的那条（替换带旧正文划线）；再一行「还没保存」的说明。两种原因都有时都列出，说明行按读过第三方文本写。
 */
function ProfileProposalBody({
  testID,
  card,
  botName,
  untrustedDomains,
}: {
  testID: string;
  card: Extract<ProposalCard, { tool: "save_profile_entry" | "retire_profile_entry" }>;
  botName: string;
  untrustedDomains: readonly string[] | null;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const taintSourcesText = useTaintSourcesText();
  const { tainted, taintSources, domains, inferred } = profileProposalReasons(
    card,
    untrustedDomains,
  );
  const reasons: {
    readonly key: string;
    readonly title: string;
    readonly detail: string | null;
  }[] = [
    ...(tainted
      ? [
          {
            key: "tainted",
            title: t`Read third-party text`,
            detail:
              taintSourcesText(taintSources) ?? (domains.length > 0 ? domains.join(" · ") : null),
          },
        ]
      : []),
    ...(inferred
      ? [
          {
            key: "inferred",
            title: i18n._(msg({ message: `${ph({ botName })}’s guess` })),
            detail: t`You didn’t say this directly`,
          },
        ]
      : []),
  ];
  const before = card.tool === "save_profile_entry" ? card.before : null;
  return (
    <>
      {reasons.length > 0 && (
        <View
          testID={`${testID}-reason`}
          className="flex-row items-start gap-1.5 rounded-md bg-fill-3 px-2.5 py-2"
        >
          <Icon name="alert-circle-outline" size={14} color={colors.warning} />
          <View className="flex-1 gap-1.5">
            {reasons.map((reason) => (
              <View key={reason.key} className="gap-0.5">
                <Text className="text-label font-semibold text-foreground">{reason.title}</Text>
                {reason.detail !== null && (
                  <Text className="text-label text-muted-foreground">{reason.detail}</Text>
                )}
              </View>
            ))}
          </View>
        </View>
      )}
      <View className="gap-[2px]">
        {before !== null && (
          <Text
            selectable
            testID={`${testID}-before`}
            className="text-body text-text-3 line-through"
          >
            {before}
          </Text>
        )}
        <Text selectable testID={`${testID}-body`} className="text-title font-bold text-foreground">
          {card.body}
        </Text>
      </View>
      {card.status === "pending" && reasons.length > 0 && (
        <Text testID={`${testID}-why`} className="text-label text-muted-foreground">
          {tainted
            ? t`Not saved yet. This reply read a web page, so it needs your OK.`
            : t`Not saved yet. Bots ask before saving what they infer.`}
        </Text>
      )}
    </>
  );
}

/** 升连接授予卡的正文：要开的是哪个连接、模型给的理由、开了之后怎么确认。 */
function ConnectionGrantBody({
  testID,
  card,
  botName,
}: {
  testID: string;
  card: ConnectionGrantProposalCard;
  botName: string;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const { grant } = card;
  const target = `${grant.title} · ${grant.alias}`;
  return (
    <>
      <View className="flex-row items-center gap-[10px]">
        <View className="size-9 items-center justify-center rounded-md bg-fill-3">
          <Icon name="key-outline" size={18} color={colors.foreground} />
        </View>
        <View className="flex-1 gap-[2px]">
          <Text testID={`${testID}-grant-title`} className="text-body font-bold text-foreground">
            {grant.upgrade
              ? i18n._(msg({ message: `Let ${ph({ botName })} write to ${ph({ target })}?` }))
              : i18n._(
                  msg({
                    message: `Let ${ph({ botName })} write to ${ph({ target })} without asking?`,
                  }),
                )}
          </Text>
          {grant.externalAccount !== null && (
            <Text className="text-caption text-muted-foreground">{grant.externalAccount}</Text>
          )}
        </View>
      </View>
      <Text testID={`${testID}-grant-reason`} className="text-body text-foreground">
        {grant.reason}
      </Text>
      <Text className="text-caption text-muted-foreground">
        {grant.autoOwn
          ? t`Changes to your own space happen without asking. Anything sent to other people still needs your OK.`
          : t`Each change still needs your OK on a card.`}
      </Text>
    </>
  );
}

/**
 * 「Decline / Allow writing」：连接缺写 scope 时「Allow writing」先开系统认证会话补授权，回调成功自动批准；等待期间显示进行中，可取消
 *（卡仍待确认）。
 */
function ConnectionGrantActions({
  testID,
  card,
  session,
  botId,
  answering,
  onAnswer,
}: {
  testID: string;
  card: ConnectionGrantProposalCard;
  session: BotOwnerSession;
  botId: string;
  answering: "approve" | "decline" | null;
  onAnswer: (approved: boolean) => void;
}) {
  const { t } = useLingui();
  const copy = useProposalCopy().of(card.tool);
  const approval = useConnectionGrantApproval(session, MOBILE_CONNECT_AUTH_PORT, {
    demand: ACTIVE_MARKET_DATA_DEMAND,
    botId,
    grant: card.grant,
    approve: () => onAnswer(true),
  });
  if (approval.authorizing) {
    return (
      <View testID={`${testID}-authorizing`} className="flex-row items-center gap-[8px]">
        <Spinner />
        <Text className="flex-1 text-body text-muted-foreground">{t`Waiting for permission…`}</Text>
        <Button size="small" variant="ghost" onPress={approval.cancel}>
          {t`Cancel`}
        </Button>
      </View>
    );
  }
  return (
    <View className="gap-[6px]">
      <View className="flex-row gap-[8px]">
        <Button
          testID={`${testID}-decline`}
          variant="secondary"
          size="regular"
          className="flex-1"
          loading={answering === "decline"}
          disabled={answering === "approve"}
          onPress={() => onAnswer(false)}
        >
          {copy.decline}
        </Button>
        <Button
          testID={`${testID}-confirm`}
          variant="primary"
          size="regular"
          className="flex-1"
          loading={answering === "approve"}
          disabled={answering === "decline"}
          onPress={approval.allow}
        >
          {copy.confirm}
        </Button>
      </View>
      {approval.failed !== null && (
        <FieldError>
          {approval.failed === "denied"
            ? t`Write access wasn’t granted. This bot keeps its current access.`
            : t`Couldn’t turn on write access. Please try again.`}
        </FieldError>
      )}
    </View>
  );
}
