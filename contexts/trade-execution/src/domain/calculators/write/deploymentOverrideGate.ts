import BigNumber from "bignumber.js";

import type { LiveWriteRequest } from "@sigla/strategy/server";

/** 部署覆盖层的输入（strategy 随每笔写带来，spec §12 第 3 条）：本部署的币、运行配置的杠杆、单笔名义上限（= 部署权益 × 杠杆）。 */
export type DeploymentOverride = LiveWriteRequest["override"];

/** 部署覆盖层的拒因（策略单不建审批卡，越过即拒）。 */
export type DeploymentOverrideDenial =
  | "deployment_coin_mismatch"
  | "deployment_order_notional"
  | "deployment_leverage"
  | "deployment_margin_mode";

/**
 * 一笔策略部署来源的写在覆盖层里要看的事实（各写管线从意图 / 报价里给）。只减仓的写（reduce-only 下单、撤单、仓位止盈止损 / 追踪
 * 止损）只看币；会加风险的写（开仓、调杠杆）还看名义、杠杆与保证金模式。
 */
export type DeploymentWriteFacts =
  | {
      /** 这笔写的币（HL wire 名）。 */
      readonly coin: string;
      readonly riskReducing: true;
    }
  | {
      readonly coin: string;
      readonly riskReducing: false;
      /** 开仓单的名义（USD）；调杠杆不产生名义，为 null。 */
      readonly notionalUsd: string | null;
      /** 开仓 = 该币此刻的杠杆、调杠杆 = 目标杠杆；读不到为 null（拒）。 */
      readonly leverage: number | null;
      /** 是不是逐仓（调杠杆恒为逐仓）；读不到为 null（拒）。 */
      readonly isolated: boolean | null;
    };

/**
 * 部署覆盖层（SIGLA-2042，spec §11.2、§12 第 3 / 11 条）：所有者那层闸照常跑，这一层只会多拒，所以只能比所有者更严。币每种写都查（不
 * 是本部署的币一律拒）；名义、杠杆、逐仓只查会加风险的写——只减仓的写亏损后名义必然超过「权益 × 杠杆」，查了就平不掉仓。这层用来
 * 兜住引擎 bug：读不到（杠杆、保证金模式）或名义不合法一律按越界拒。
 */
export function deploymentOverrideDenials(
  override: DeploymentOverride,
  write: DeploymentWriteFacts,
): DeploymentOverrideDenial[] {
  const denials: DeploymentOverrideDenial[] = [];
  if (write.coin.toUpperCase() !== override.coin.toUpperCase())
    denials.push("deployment_coin_mismatch");
  if (write.riskReducing) return denials;
  // 不用 safeBN：它把非法值当 0，在这里会放过越界；非法十进制 lte 恒为 false，按越界拒
  if (
    write.notionalUsd !== null &&
    !new BigNumber(write.notionalUsd).lte(override.maxOrderNotionalUsd)
  )
    denials.push("deployment_order_notional");
  if (write.leverage === null || write.leverage > override.leverage)
    denials.push("deployment_leverage");
  if (write.isolated !== true) denials.push("deployment_margin_mode");
  return denials;
}
