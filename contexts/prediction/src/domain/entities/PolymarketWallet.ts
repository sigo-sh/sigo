/**
 * PolymarketWallet — 一个已推导的 Polymarket 钱包（VO：地址 + 类型判别 + owner）。见 CONTEXT.md §PolymarketWallet。
 *
 * 🔴 **这个类型存在的唯一理由是防资金错投**（ADR-0066 决策 4 / findings §7.5）：
 * 「账户地址」与「bridge 充值地址」在自然语言里**长得一模一样**（都是 42 字符 hex），设计者本人在
 * 实测出「传错地址 = 静默丢钱」并写进 PRD 的**同一天**，仍在汇报里把两者搞混。**人类和 LLM 都无法
 * 靠记忆区分它们，只有类型能。** 故：
 * - 钱包**永不以裸 `string` 流通**——凡收款/查询主体处一律收本类型；
 * - bridge 地址是**另一个**类型（`BridgeAddress`），两者在类型层面不可互换。
 *
 * ⚠️ `signer` ≠ `wallet`：`signer`（= `owner`）是出签的 EOA，`wallet` 是资金/持仓/执行的归属账户。
 * 下单的 maker/signer/signatureType 与充值的收款地址**全部**从这一对派生（findings §2.2）。
 *
 * React-free（domain 层铁律）。
 */
import type { Address } from "@sigla/shared-kernel";

import { isSameAddress } from "../calculators/account/polymarketWallets";

/**
 * 钱包类别。**比官方 `WalletType` 多一档**：官方把 BEACON / UUPS 都叫 `DEPOSIT_WALLET`（签名类型确实
 * 同为 3），但两者**是不同地址、不同部署年代**，且官方解析规则要按这个区别排序 ⇒ 我们在类型层拆开，
 * 到 `signatureType` 再合回去。
 */
export type PolymarketWalletKind =
  "eoa" | "poly-proxy" | "gnosis-safe" | "deposit-wallet-uups" | "deposit-wallet-beacon";

/** 官方 `SignatureType` 枚举（下单时随 order struct 提交；充值不需要它，Phase-2b 才用）。 */
export type PolymarketSignatureType = 0 | 1 | 2 | 3;

const SIGNATURE_TYPE_BY_KIND: Record<PolymarketWalletKind, PolymarketSignatureType> = {
  eoa: 0,
  "poly-proxy": 1,
  "gnosis-safe": 2,
  "deposit-wallet-uups": 3,
  "deposit-wallet-beacon": 3,
};

export interface PolymarketWalletFields {
  readonly address: Address;
  readonly kind: PolymarketWalletKind;
  /** 出签的 EOA（= signer）。EOA 档下 `owner === address`。 */
  readonly owner: Address;
}

export class PolymarketWallet {
  readonly address: Address;
  readonly kind: PolymarketWalletKind;
  readonly owner: Address;

  constructor(fields: PolymarketWalletFields) {
    this.address = fields.address;
    this.kind = fields.kind;
    this.owner = fields.owner;
  }

  /** 下单用（Phase-2b）；充值路径**不读它**——bridge 不关心签名类型。 */
  get signatureType(): PolymarketSignatureType {
    return SIGNATURE_TYPE_BY_KIND[this.kind];
  }

  /** 是否 deposit wallet（type 3 / POLY_1271）——**本期唯一支持下单的那一族**。 */
  get isDepositWallet(): boolean {
    return this.kind === "deposit-wallet-uups" || this.kind === "deposit-wallet-beacon";
  }

  /**
   * 🔴 EOA 档 = **绝不能当充值收款目标**：官方明写「pUSD held by the EOA does not count as CLOB
   * buying power for deposit wallet orders」（trading/deposit-wallets）⇒ 打过去 = 钱到账、余额可见、
   * 永远不能下单、全程零报错。见 ADR-0066 决策 4。
   */
  get isEoa(): boolean {
    return this.kind === "eoa";
  }

  equals(other: PolymarketWallet): boolean {
    return isSameAddress(this.address, other.address);
  }
}
