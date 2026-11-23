// Outcome Convert 抽屉（SIGLA-1561 / 1562）：Split / Merge Outcome + Merge Question / Negate Outcome。
// 功能自持原生 sheet（ADR-0233）：由 Outcome 交易面声明并持有控制器，body 在交易面子树里。
// 稿 outcome-ticket.jsx `OcConvertSheet`：tab → 说明 → 结果选择 → Amount + Max → from / into → CTA。
// Merge Question / Negate Outcome 只对 question 市场开放（`browseMarket.identity.kind === "question"`，与 Web 一致）；
// standalone 不显示这两 tab，questionId 只取 identity，不猜。
//
// 业务全在内核：可用量（Split = 报价币余额，Merge = Yes/No 配对较小者）、金额输入与裁决 `useOutcomeConvertAmount`、
// 可用上限 `useOutcomeConvertCapacity`、到手预估 `outcomeMergeProceedsOf`、成品写动作 `useSplitOutcomeAction` / `useMergeOutcomeAction`（门 × 金额合法性 ×
// in-flight）。壳只摆放、格式化、接反馈。
//
// 身份：抽屉读交易面当前的 active 市场与登录地址；`slug + address` 一变，持有方即收起抽屉（不跟到新市场 / 新账户），
// body 同时以它作 key 整棵重挂，离场动画里金额与反馈也不串用（换号另有 `accountSwitch.resetAccountSurfaces` 整栈收起）。
// 市场失效（universe 重载 / 已结算）⇒ 交易面换掉市场分支，本 sheet 随之卸载（按取消结算）。
// 🔴 结果不明（传输异常，HL 可能已受理）：锁死本次打开的抽屉、只引导核对余额，永不自动重发；关掉重开才能再提交
// （sheet 懒挂载 body：关掉即卸载，重开是新的一次）。
import { useState } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { unconfirmedWriteText } from "@sigla/account/shell";
import {
  useMergeOutcomeAction,
  useMergeQuestionAction,
  useNegateOutcomeAction,
  useOutcomeConvertAmount,
  useOutcomeConvertCapacity,
  useSplitOutcomeAction,
  type ActiveOutcomeMarket,
  type OutcomeBrowseMarket,
  type OutcomeConvertIssue,
  type OutcomeQuestion,
} from "@sigla/outcome";
import {
  buildOutcomeMarket,
  classifyOutcomeWriteFailure,
  outcomeMergeProceedsOf,
  outcomeSideLabels,
} from "@sigla/outcome/shell";
import { acceptsHlSizeInput, formatCapacityQuote, formatOfficialQuote } from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";
import { formatReject } from "@sigla/trading-kernel/headless";

import { useAuthedAddress } from "../../../platform/auth/AuthGate";
import { describeSigningPolicyRejection } from "../../../platform/auth/signingPolicyRejection";
import { SubmitFeedbackNotice } from "../../../platform/feedback/SubmitFeedbackNotice";
import { useSubmitFeedback } from "../../../platform/feedback/useSubmitFeedback";
import { maskBalance } from "../../../platform/format/maskPnl";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Button,
  Chip,
  Field,
  LineTabs,
  Row,
  Sheet,
  SheetHeader,
  type SheetController,
} from "../../../ui";
import { InputRejectionAnnouncer } from "../InputRejectionAnnouncer";
import { useCancelSheetOnIdentityChange } from "../useCancelSheetOnIdentityChange";
import { useSizeInputGate } from "../useSizeInputGate";

type ConvertTab = "split" | "merge" | "mergeQuestion" | "negate";

/** question 身份且 questionId 为整数才算适用；缺失不猜。 */
function questionOf(browseMarket: OutcomeBrowseMarket): OutcomeQuestion | null {
  if (browseMarket.identity.kind !== "question") return null;
  const candidate = browseMarket as OutcomeQuestion;
  // fallback 腿参与 Merge Question MAX，缺失即不可算，一并视为元数据缺失。
  return Number.isInteger(candidate.questionId) && Number.isInteger(candidate.fallbackOutcomeId)
    ? candidate
    : null;
}

export function OutcomeConvertSheet({
  controller,
  market,
}: {
  readonly controller: SheetController<void>;
  readonly market: ActiveOutcomeMarket;
}) {
  const address = useAuthedAddress();
  const identity = `${market.slug}:${address ?? ""}`;
  useCancelSheetOnIdentityChange(controller, identity);
  return (
    <Sheet controller={controller} testID="outcome-convert-native-sheet">
      <OutcomeConvertForm key={identity} market={market} />
    </Sheet>
  );
}

function OutcomeConvertForm({ market }: { readonly market: ActiveOutcomeMarket }) {
  const { i18n, t } = useLingui();
  const address = useAuthedAddress();
  const hideBalances = useHideBalances();
  const demand = useScreenDemand();
  const feedback = useSubmitFeedback();
  const [pickedTab, setTab] = useState<ConvertTab>("split");
  const [outcomeId, setOutcomeId] = useState(market.slot.outcomeId);
  // 结果不明后锁本次打开的抽屉（与 `useSubmitFeedback` 对用户自签写的锁同口径，这里判据是 agent 写的传输态）。
  const [unconfirmed, setUnconfirmed] = useState(false);

  const slots = market.browseMarket.slots;
  const slot = slots.find((candidate) => candidate.outcomeId === outcomeId) ?? market.slot;
  const slotName = slot.name;
  const om = buildOutcomeMarket(market.browseMarket, slot);
  const sideLabels = outcomeSideLabels(slot.sides);
  const yesLabel = sideLabels.yes ?? t`Yes`;
  const noLabel = sideLabels.no ?? t`No`;
  const quoteToken = om.quoteToken;

  // 适用性：只认 question 身份（standalone 无「同 question 其余 outcome」），元数据缺失则不构造可提交目标。
  const question = questionOf(market.browseMarket);
  const questionId = question?.questionId;
  const hasQuestion = question !== null;
  // 市场变得不适用（questionId 丢失等）时，question 专属 tab 回退 split，不留无选中项的表单。
  const tab: ConvertTab =
    !hasQuestion && (pickedTab === "mergeQuestion" || pickedTab === "negate") ? "split" : pickedTab;
  // question 级动作跨所有结果，不带选中 slot 的 Yes 名；通用 Yes。
  const genericYes = t`Yes`;

  const isSplit = tab === "split";
  const isNegate = tab === "negate";
  const sharesTab = tab !== "split";
  const capacity = useOutcomeConvertCapacity({
    market: om,
    question: question ?? undefined,
    address,
    demand,
  });
  const available =
    tab === "split"
      ? capacity.split
      : tab === "merge"
        ? capacity.merge
        : tab === "mergeQuestion"
          ? capacity.mergeQuestion
          : hasQuestion
            ? capacity.negate
            : new BigNumber(0);
  const {
    amount,
    setAmount,
    verdict: draft,
  } = useOutcomeConvertAmount({
    available,
    szDecimals: om.szDecimals,
  });
  const wireAmount = draft.ok ? draft.amount : "";
  const mergeProceeds = outcomeMergeProceedsOf(draft.ok ? draft.value : undefined);
  // 两个动作都得无条件调用（hooks 规则）；门 × 金额合法性 × in-flight 由成品动作判，tab 只选用哪个。
  // 每个动作只在自己的 tab 拿到金额，其余恒空串（isConvertAmountValid 判不可提交）。
  const amountFor = (target: ConvertTab): string => (tab === target ? wireAmount : "");
  const splitAction = useSplitOutcomeAction({ market: om, amount: amountFor("split") });
  const mergeAction = useMergeOutcomeAction({ market: om, amount: amountFor("merge") });
  const mergeQuestionAction = useMergeQuestionAction({
    market: om,
    questionId: questionId ?? -1,
    amount: hasQuestion ? amountFor("mergeQuestion") : "",
  });
  const negateAction = useNegateOutcomeAction({
    market: om,
    questionId: questionId ?? -1,
    amount: hasQuestion ? amountFor("negate") : "",
  });
  const action =
    tab === "split"
      ? splitAction
      : tab === "merge"
        ? mergeAction
        : tab === "mergeQuestion"
          ? mergeQuestionAction
          : negateAction;
  const gate = action.reason?.kind === "gate" ? action.reason.gate : null;
  const isGateCta = gate === "NotReady" || gate === "NeedsEnableTrading";
  const pending = feedback.isPending;

  const edit = (next: string): void => {
    setAmount(next);
    feedback.reset();
  };
  const gateInput = useSizeInputGate({
    value: amount,
    lotValidator: { acceptsSizeInput: (raw) => acceptsHlSizeInput(raw, om.szDecimals) },
    enabled: true,
    onAccept: edit,
  });

  const switchTab = (next: ConvertTab): void => {
    if (next === tab) return;
    setTab(next);
    edit("");
  };
  const pickOutcome = (next: number): void => {
    if (next === outcomeId) return;
    setOutcomeId(next);
    edit("");
  };

  const completedText = (): string =>
    tab === "split"
      ? t`Split completed`
      : tab === "negate"
        ? t`Negate completed`
        : t`Merge completed`;
  const pendingText = (): string =>
    tab === "split" ? t`Splitting…` : tab === "negate" ? t`Negating…` : t`Merging…`;

  const submit = async (): Promise<void> => {
    // 结果不明后的锁与 in-flight 由壳兜底（按钮 disabled 之外再挡一道，不靠 UI 态防重发）。
    if (unconfirmed || pending) return;
    // 门没开 / 动作侧被拦：run() 自己开门 UI 或带回 blocker，不起 loading。
    if (action.disabled || action.reason !== undefined) {
      void action.run();
      return;
    }
    const outcome = await feedback.submit({
      run: () => action.run(),
      resolve: (result) =>
        result.ran
          ? {
              tone: "success",
              message: completedText(),
            }
          : { tone: "error", message: t`Conversion couldn't be sent. Please try again.` },
      resolveError: (error) => {
        if (classifyOutcomeWriteFailure(error) === "unknown") return unconfirmedWriteText(i18n);
        const policy = describeSigningPolicyRejection(i18n, error);
        if (policy !== null) return policy;
        const raw = error instanceof Error ? error.message : "";
        return raw === "" ? t`Conversion failed. Please try again.` : formatReject(raw, i18n);
      },
      pendingMessage: pendingText(),
    });
    if (outcome.status === "success") setAmount("");
    if (outcome.status === "failure" && classifyOutcomeWriteFailure(outcome.cause) === "unknown") {
      setUnconfirmed(true);
    }
  };

  const fillMax = (): void => {
    if (available.isGreaterThan(0)) edit(om.formatSizeForDisplay(available));
  };

  const availableText = capacity.isLoading
    ? "—"
    : maskBalance(
        isSplit
          ? `${formatCapacityQuote(available)} ${quoteToken}`
          : tab === "merge"
            ? `${om.formatSizeForDisplay(available)} ${yesLabel} / ${noLabel}`
            : `${om.formatSizeForDisplay(available)} ${tab === "negate" ? noLabel : genericYes}`,
        hideBalances,
      );
  // 空输入且有可用量不报错（还没开始填）；其余问题在填了东西之后才亮。
  const issueMessage = (issue: OutcomeConvertIssue): string | null => {
    if (issue === "empty") return null;
    if (issue === "noAvailable") {
      if (tab === "split") return t`No balance to split`;
      if (tab === "merge") return t`No matched Yes and No shares to merge`;
      if (tab === "mergeQuestion") return t`No Yes shares of every outcome to merge`;
      return t`No shares to negate`;
    }
    if (issue === "invalid") return t`Enter a valid amount`;
    if (issue === "belowLot") return t`Amount is too small`;
    if (isSplit) return t`Exceeds available balance`;
    return tab === "merge" ? t`Exceeds matched shares` : t`Exceeds available shares`;
  };
  const issueText = capacity.isLoading || draft.ok ? null : issueMessage(draft.issue);
  const maxDisabled = pending || unconfirmed || !available.isGreaterThan(0);

  const sizeText = draft.ok ? om.formatSizeForDisplay(draft.value) : "";
  const pairText = `${sizeText} ${yesLabel} + ${sizeText} ${noLabel}`;
  const fromText = !draft.ok
    ? "—"
    : tab === "split"
      ? `${sizeText} ${quoteToken}`
      : tab === "merge"
        ? pairText
        : tab === "mergeQuestion"
          ? `${sizeText} ${t`Yes × each outcome`}`
          : `${sizeText} ${noLabel}`;
  // Merge Outcome / Merge Question 实测都扣 0.07%（FINDINGS）；Negate / Split 份额对份额，无扣费。
  const intoText = !draft.ok
    ? "—"
    : tab === "split"
      ? pairText
      : tab === "merge" || tab === "mergeQuestion"
        ? `${mergeProceeds === undefined ? "—" : formatOfficialQuote(mergeProceeds)} ${quoteToken}`
        : `${sizeText} ${t`Yes × each other outcome`}`;

  const ctaLabel = isGateCta
    ? gate === "NotReady"
      ? t`Sign in to trade`
      : t`Enable trading`
    : tab === "split"
      ? t`Split Outcome`
      : tab === "merge"
        ? t`Merge Outcome`
        : tab === "mergeQuestion"
          ? t`Merge Question`
          : t`Negate Outcome`;

  return (
    <View testID="outcome-convert-sheet">
      <SheetHeader title={<Trans>Convert Outcomes</Trans>} titleTestID="outcome-convert-title" />
      <View className="gap-3 px-5 pb-2">
        {/*
          四 tab 用短标签 + 不横滑：手机 sheet 宽装不下「Merge Outcome / Negate Outcome」全文，
          横滑会把首屏 Negate 截成「Negate Out…」、Split 滑出屏外（SIGLA-1569）。
          CTA 仍用完整动作名；说明句在 tab 下方。
        */}
        <LineTabs
          size="sm"
          options={[
            { value: "split", label: t`Split` },
            { value: "merge", label: t`Merge` },
            ...(hasQuestion
              ? [
                  { value: "mergeQuestion" as const, label: t`Question` },
                  { value: "negate" as const, label: t`Negate` },
                ]
              : []),
          ]}
          value={tab}
          onChange={switchTab}
          showBorder={false}
          testID="outcome-convert-tabs"
        />
        <Text className="font-normal text-body leading-relaxed text-muted-foreground">
          {tab === "split" && slots.length > 1 ? (
            <Trans>
              Convert 1 {quoteToken} into 1 {yesLabel} share and 1 {noLabel} share of {slotName}.
            </Trans>
          ) : tab === "split" ? (
            <Trans>
              Convert 1 {quoteToken} into 1 {yesLabel} share and 1 {noLabel} share.
            </Trans>
          ) : tab === "merge" && slots.length > 1 ? (
            <Trans>
              Convert 1 {yesLabel} share and 1 {noLabel} share of {slotName} into 1 {quoteToken}.
            </Trans>
          ) : tab === "merge" ? (
            <Trans>
              Convert 1 {yesLabel} share and 1 {noLabel} share into 1 {quoteToken}.
            </Trans>
          ) : tab === "mergeQuestion" ? (
            <Trans>
              Convert 1 {genericYes} share of every outcome in this question into 1 {quoteToken}.
            </Trans>
          ) : (
            <Trans>
              Convert 1 {noLabel} share of this outcome into 1 {genericYes} share of every other
              outcome in this question.
            </Trans>
          )}
        </Text>
        <Text testID="outcome-convert-market" className="text-body font-semibold text-foreground">
          {market.browseMarket.name}
        </Text>
        {slots.length > 1 && tab !== "mergeQuestion" && (
          <View testID="outcome-convert-outcomes" className="flex-row flex-wrap gap-2">
            {slots.map((candidate) => (
              <Chip
                key={candidate.outcomeId}
                testID={`outcome-convert-outcome-${candidate.outcomeId}`}
                on={candidate.outcomeId === slot.outcomeId}
                disabled={pending || unconfirmed}
                onPress={() => pickOutcome(candidate.outcomeId)}
              >
                {candidate.name}
              </Chip>
            ))}
          </View>
        )}
        <Field
          testID="outcome-convert-amount"
          label={isSplit ? t`Amount` : t`Shares`}
          value={amount}
          editable={!pending && !unconfirmed}
          inputMode="decimal"
          keyboardType="decimal-pad"
          onChangeText={gateInput.onChangeText}
          {...(gateInput.maxLength === undefined ? {} : { maxLength: gateInput.maxLength })}
          right={
            <View className="flex-row items-center gap-2">
              <Text className="text-body font-bold text-foreground">
                {sharesTab ? t`Shares` : quoteToken}
              </Text>
              <Button
                testID="outcome-convert-max"
                variant="link"
                size="regular"
                disabled={maxDisabled}
                onPress={fillMax}
              >
                {t`MAX`}
              </Button>
            </View>
          }
        />
        <InputRejectionAnnouncer seq={gateInput.rejectionSeq} />
        <View className="-mt-1 flex-row justify-between gap-3 px-0.5">
          <Text
            testID="outcome-convert-issue"
            accessibilityRole={issueText === null ? undefined : "alert"}
            className={`shrink font-normal text-label ${issueText === null ? "text-muted-foreground" : "text-short"}`}
          >
            {issueText ?? t`Available`}
          </Text>
          <Text
            testID="outcome-convert-available"
            className="font-mono text-label text-muted-foreground"
          >
            {availableText}
          </Text>
        </View>
        <View className="px-0.5">
          <Row size="sm" label={t`Convert from`} value={fromText} testID="outcome-convert-from" />
          <Row
            size="sm"
            label={tab === "split" || isNegate ? t`Convert into` : t`Receive (est.)`}
            value={intoText}
            testID="outcome-convert-into"
          />
        </View>
        <SubmitFeedbackNotice state={feedback.state} testID="outcome-convert-feedback" />
        <Button
          testID={isGateCta ? "outcome-convert-gate-action" : "outcome-convert-submit"}
          variant="primary"
          size="large"
          full
          disabled={isGateCta ? false : action.disabled || pending || unconfirmed}
          onPress={() => void submit()}
        >
          {ctaLabel}
        </Button>
      </View>
    </View>
  );
}
