/**
 * useMasterAddress — 读账户身份（Read Account Identity，见 CONTEXT.md）。
 *
 * 返回当前账户（master）地址，**连上即有、不依赖 Enable Trading / agent / signer**：有 master 签名器取它的地址，
 * 没有签名器的来源（关联桌面账户，SIGLA-1487）取会话状态里的账户地址。
 * 交易 context 的只读账户查询（持仓 / 余额 / 挂单 / 成交）key 在本身份，绝不等 `TradingSigner`。
 * 与写能力（`useTradingSigner`）解耦，见 ADR-0013。
 */
import type { Address } from "@sigla/shared-kernel";

import { sessionAccountAddress } from "../../domain/onboarding";
import { useAccountContext } from "../providers/accountContext";

export function useMasterAddress(): Address | undefined {
  const { masterWallet, state } = useAccountContext();
  return masterWallet?.address ?? sessionAccountAddress(state) ?? undefined;
}
