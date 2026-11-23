/**
 * PerpsExchangeRepository — Perps context 的 `/exchange` 非下单写 ACL（杠杆 / 保证金 / 撤单 / 改单 / 终止 TWAP）。
 *
 * 下单（含 Close All 批量平仓、持仓 TP/SL）统一走 `OrderSubmitter` + `PerpsOrderSubmissionWriter`
 * （cloid 登记、结果三分、按 cloid 回读恢复都在那条链路）；本类不再持有 OrderSession。
 * nonce / 签名由 ExchangeClient 内部处理（wallet + nonceManager，见 D-005）。
 */
import type { ExchangeClient } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";

import { L1ActionError } from "@sigla/shared-kernel";

import type { Side, TimeInForce } from "../../domain/calculators/marketOrder";
import type { PerpMarket } from "../../domain/entities/PerpMarket";

export type { Side, TimeInForce };

type SdkModifyParameters = Parameters<ExchangeClient["modify"]>[0];

export interface PerpsExchangeRepositoryDeps {
  readonly client: ExchangeClient;
}

export class PerpsExchangeRepository {
  private readonly client: ExchangeClient;

  constructor(deps: PerpsExchangeRepositoryDeps) {
    this.client = deps.client;
  }

  /**
   * 更新某 coin 的杠杆 / 保证金模式（HL `updateLeverage`，agent 签名）。
   * isCross + leverage 由 HL 同一 action 一并写；marginMode 切换与杠杆调整在 UI 上是两个
   * 独立入口，但各自读对方维度后都收口到这里。校验（onlyIsolated / 有仓挂单禁切）由调用方
   * 经 `assessMarginModeSwitch` 前置；HL 兜底拒绝仍以异常上抛。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
   */
  async updateLeverage(
    market: PerpMarket,
    params: { readonly isCross: boolean; readonly leverage: number },
  ): Promise<void> {
    await this.client.updateLeverage({
      asset: market.assetIndex,
      isCross: params.isCross,
      leverage: params.leverage,
    });
  }

  /**
   * 逐仓加/减保证金（HL `updateIsolatedMargin`，agent 签名）。
   * `deltaUsdc` 有符号（加为正、减为负）→ `ntli` 有符号整数微 USDC（float×1e6）：
   * 取 abs 后 `ROUND_FLOOR` **向零取整**再回符号——保证「减」永不因取整误差多减触发清算风险。
   * `isBuy` 传真实仓位方向（HL hedge-mode 上线前无效，备将来）。减保证金真实拒绝边界
   * （= `max(维持保证金, 10% notional)`，HL testnet UI 实测）由 HL 兜底拒绝，调用方以 toast 呈现。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-isolated-margin
   */
  async updateIsolatedMargin(
    market: PerpMarket,
    params: { readonly deltaUsdc: string; readonly isLong: boolean },
  ): Promise<void> {
    const signed = new BigNumber(params.deltaUsdc);
    const magnitude = signed.abs().times(1e6).integerValue(BigNumber.ROUND_FLOOR);
    const ntli = (signed.isNegative() ? magnitude.negated() : magnitude).toNumber();
    if (ntli === 0 || !Number.isSafeInteger(ntli)) {
      // 本地校验失败：请求确定没发出 ⇒ preDispatch（编排层归 `notSent`）。
      throw new L1ActionError("preDispatch", "Invalid margin adjustment amount");
    }
    await this.client.updateIsolatedMargin({
      asset: market.assetIndex,
      isBuy: params.isLong,
      ntli,
    });
  }

  /** 撤单（按 oid）。 */
  async cancelOrder(market: PerpMarket, oid: number): Promise<void> {
    await this.client.cancel({ cancels: [{ a: market.assetIndex, o: oid }] });
  }

  /**
   * 改单（按 oid）。order 由 application 层按原订单语义准备好，本层只提交 SDK。
   *
   * 顶层 `a: true` = always_place：cancel 即便没成功也照常挂出改后单，对齐官方 testnet 前端
   * 实测抓包（图表拖线 / 表格 inline 两条路径统一在此唯一提交点带 always_place，见 ADR-0040）。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
   */
  async modifyOrder(
    market: PerpMarket,
    params: { readonly oid: number; readonly order: SdkModifyParameters["order"] },
  ): Promise<void> {
    if (params.order.a !== market.assetIndex) {
      throw new Error("Modify order market mismatch");
    }
    await this.client.modify({ oid: params.oid, order: params.order, a: true });
  }

  /**
   * 终止一笔运行中的 TWAP（HL `twapCancel`，agent 签名）。
   * 与 cancelOrder 同构——按 `twapId`（非 oid）定位；SDK 已排除 error 变体并抛 ApiRequestError。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-a-twap-order
   */
  async terminateTwap(market: PerpMarket, twapId: number): Promise<void> {
    await this.client.twapCancel({ a: market.assetIndex, t: twapId });
  }

  /** 批量撤单（HL `cancel` 接受数组 → 单次签名覆盖多笔）。空数组 no-op。 */
  async cancelOrders(specs: ReadonlyArray<{ market: PerpMarket; oid: number }>): Promise<void> {
    if (specs.length === 0) return;
    await this.client.cancel({
      cancels: specs.map((s) => ({ a: s.market.assetIndex, o: s.oid })),
    });
  }
}
