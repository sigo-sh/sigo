import BigNumber from "bignumber.js";

import { settleTradingWrite } from "@sigla/account/server";
import { floorHlSizeToLot } from "@sigla/shared-kernel";

import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";
import type {
  OutcomeExchangeRepository,
  PlaceOutcomeOrderResult,
} from "../../infrastructure/OutcomeExchangeRepository";
import {
  assessOutcomeOrderDraft,
  type OutcomeLimitOrderVars,
  type OutcomeOrderBlocker,
} from "./OutcomeOrderAssessment";
import { classifyOutcomeCloseReceipt, type OutcomeCloseReceipt } from "./outcomeOrderFeedback";
import {
  outcomePositionWriteTarget,
  trackUnresolvedCloseLeg,
  type OutcomeCloseUnresolvedTracking,
  type OutcomeSigningWriter,
} from "./outcomeUnresolvedAttempt";

/**
 * 对话框需在输入框下方提示的问题码；其余 blocker（空价 / size 取整为 0 / 缺 mid）只驱动提交
 * disabled——size 恒取 availableSize、不是用户输入，空价不该在用户还没输入时报错。
 */
export type OutcomeCloseLimitIssue = Extract<
  OutcomeOrderBlocker,
  "invalidPrice" | "insufficientBalance" | "belowMinNotional"
>;

/**
 * 行内 Limit 平仓草稿裁决的窄投影：下单 assessment 全形不出 `.` 门（ADR-0107 ticket/draft
 * 公开面只准收窄），壳只拿「可提交的冻结 vars」+「首个可提示问题」。
 */
export interface OutcomeCloseLimitDraft {
  /** 裁决通过的 Gtc 限价卖单；有任一 blocker → null。 */
  readonly vars: OutcomeLimitOrderVars | null;
  /** 首个需提示的问题（按下单门裁决顺序）；无 → null。 */
  readonly issue: OutcomeCloseLimitIssue | null;
}

const CLOSE_LIMIT_ISSUES: ReadonlySet<OutcomeOrderBlocker> = new Set<OutcomeCloseLimitIssue>([
  "invalidPrice",
  "insufficientBalance",
  "belowMinNotional",
]);

function isCloseLimitIssue(blocker: OutcomeOrderBlocker): blocker is OutcomeCloseLimitIssue {
  return CLOSE_LIMIT_ISSUES.has(blocker);
}

/**
 * 行内 Limit 平仓草稿评估（SIGLA-1454）：卖出 availableSize（lot 内取整，不可编辑），价=用户输入；
 * 复用下单面同一条价格量化/校验门（ADR-0134）而非另起一套规则，故非法 / 越界价格的拦截口径与
 * 下单表单一致。tif 恒 `Gtc`——挂单等待成交（AC：提交后出现在 Open Orders），非市价 IOC。
 */
export function assessOutcomeCloseLimitDraft(
  market: OutcomeMarket,
  outcomeSide: OutcomeSide,
  availableSize: BigNumber,
  priceInput: string,
): OutcomeCloseLimitDraft {
  const sellableSize = floorHlSizeToLot(availableSize, market.szDecimals);
  const assessment = assessOutcomeOrderDraft(
    {
      side: "sell",
      outcomeSide,
      orderType: "limit",
      orderBasis: "size",
      sizeInput: sellableSize.gt(0) ? market.formatSize(sellableSize) : "",
      valueInput: "",
      price: priceInput,
      tif: "Gtc",
    },
    // availableQuote 只供买入校验，卖出平仓用不到（恒 0 占位）。
    { market, availableQuote: new BigNumber(0), availableShares: availableSize },
  );
  return {
    vars: assessment.vars?.kind === "limit" ? assessment.vars : null,
    issue: assessment.blockers.find(isCloseLimitIssue) ?? null,
  };
}

interface OutcomeOrderSubmitter
  extends OutcomeSigningWriter, Pick<OutcomeExchangeRepository, "resolveOrderAuthority"> {
  readonly submitOrder: (
    market: OutcomeMarket,
    params: {
      readonly side: "sell";
      readonly outcomeSide: OutcomeSide;
      readonly size: string;
      readonly price: string;
      readonly tif: "Gtc";
    },
  ) => Promise<PlaceOutcomeOrderResult>;
}

export interface CloseOutcomePositionAtLimitInput {
  /** 写口未装配（无签名者）即缺省 ⇒ `notSent`，不发请求。 */
  readonly submitter: OutcomeOrderSubmitter | undefined;
  /** 设备侧在线判据（ADR-0187 决策 5）：离线不调写口。 */
  readonly isOnline: () => boolean;
  /** 未决写尝试（ADR-0204）：结果不明按持仓登记、后台回读解除；缺省 = 不登记。 */
  readonly unresolved?: OutcomeCloseUnresolvedTracking;
}

/**
 * 提交行内 Limit 平仓单——vars 已由 {@link assessOutcomeCloseLimitDraft} 校验 + 规整
 * （冻结草稿，镜像下单表单提交前的裁决/提交分工），这里不重复校验；结果是平仓回执（ADR-0187）。
 */
export async function closeOutcomePositionAtLimit(
  input: CloseOutcomePositionAtLimitInput,
  vars: OutcomeLimitOrderVars,
): Promise<OutcomeCloseReceipt> {
  const { submitter } = input;
  if (!input.isOnline()) return classifyOutcomeCloseReceipt("limit", { kind: "offline" });
  if (!submitter) return classifyOutcomeCloseReceipt("limit", { kind: "unavailable" });
  const leg = await settleTradingWrite(submitter, () =>
    submitter.submitOrder(vars.market, {
      side: "sell",
      outcomeSide: vars.outcomeSide,
      size: vars.size,
      price: vars.price,
      tif: "Gtc",
    }),
  );
  if (input.unresolved !== undefined) {
    trackUnresolvedCloseLeg(
      input.unresolved,
      submitter,
      outcomePositionWriteTarget(vars.market, vars.outcomeSide),
      leg,
    );
  }
  return classifyOutcomeCloseReceipt("limit", { kind: "legs", legs: [leg] });
}
