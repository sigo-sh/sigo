/**
 * fetchWithdrawalAddress — 为**一个特定目的地**申请提现中转地址（`POST bridge.polymarket.com/withdraw`）。
 *
 * 判官 = [trading/bridge/withdraw](https://docs.polymarket.com/trading/bridge/withdraw.md)。
 * body = `{ address, toChainId, toTokenAddress, recipientAddr }`；响应与 `/deposit` 同形（四个地址族），
 * **提现恒用 `evm` 那个**——用户的账户在 Polygon 上，钱从那里出发（文档原文：For withdrawals, only use
 * the `evm` address）。
 *
 * 🔴 **调用时机是硬约束，不是风格**：官方明令
 * > "Do not pre-generate withdrawal addresses. Only generate them when you are ready to execute."
 *
 * ⇒ 本函数**只能在提交动作里调**（点 CTA → 申请 → 立即转账），返回值不进任何 UI 状态。
 * 更强的理由是结构性的：地址与目的地一一绑定，它在状态里活一秒就有「用户改了链、钱按旧地址走」
 * 的漂移窗口。**与充值相反**——那边开窗即申请、地址幂等且要长期展示（见 `fetchDepositAddresses`）。
 *
 * 🔴 **出金账户只接受 `PolymarketWallet` VO，且拒 EOA**：与充值同一道类型闸，但理由是**反向**的
 * ——那边 EOA 是「收不到 buying power」，这边 EOA 是「我们根本没有它的 gasless 转账路径」
 * （relayer 只服务合约钱包），传进去只会在签名那一步炸得莫名其妙。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { PolymarketWallet } from "../../domain/entities/PolymarketWallet";
import type {
  WithdrawalAddress,
  WithdrawalDestination,
} from "../../domain/entities/WithdrawalAddress";
import { bridgeClient } from "./bridgeClient";
import type { BridgeWithdrawDto } from "./bridgeDto";
import { mapWithdrawalAddress } from "./mapWithdrawalAddress";

/** 出金账户是 EOA —— 没有 gasless 转账路径可走（relayer 只服务合约钱包）。 */
export class PredictionEoaWithdrawSourceError extends Error {
  override readonly name = "PredictionEoaWithdrawSourceError";
  readonly address: string;

  constructor(address: string) {
    super(
      `Refusing to withdraw from EOA ${address}: Polymarket's gasless relayer only executes for contract accounts.`,
    );
    this.address = address;
  }
}

/** bridge 没给出可用的 evm 提现地址——**绝不兜底**，见 `mapWithdrawalAddress`。 */
export class PredictionWithdrawalAddressError extends Error {
  override readonly name = "PredictionWithdrawalAddressError";
  constructor() {
    super("Bridge returned no usable withdrawal address.");
  }
}

export interface FetchWithdrawalAddressOptions {
  /** 出金账户（active）。**只接受已解析的钱包 VO**——不是 `string`，不是 `Address`。 */
  readonly wallet: PolymarketWallet;
  /** 钱要去哪（链 + 币 + 收款地址）。**地址就是绑定到这个三元组上的。** */
  readonly destination: WithdrawalDestination;
  readonly signal?: AbortSignal;
}

export async function fetchWithdrawalAddress(
  options: FetchWithdrawalAddressOptions,
): Promise<WithdrawalAddress> {
  const { wallet, destination, signal } = options;

  if (wallet.isEoa) throw new PredictionEoaWithdrawSourceError(wallet.address);

  const dto = await bridgeClient
    .post("withdraw", {
      json: {
        address: wallet.address,
        toChainId: destination.chainId,
        toTokenAddress: destination.tokenAddress,
        recipientAddr: destination.recipient,
      },
      ...(signal ? { signal } : {}),
    })
    .json<BridgeWithdrawDto>();

  const address = mapWithdrawalAddress(dto);
  if (address === null) throw new PredictionWithdrawalAddressError();
  return address;
}
