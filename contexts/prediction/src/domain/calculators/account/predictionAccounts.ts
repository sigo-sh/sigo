/**
 * predictionAccounts — 账户**集合**的构造与裁决（纯投影，零 I/O）。
 *
 * 🔴 **这个模块的存在就是「账户是复数」这条不变量本身**（ADR-0066 决策 1 / findings §3.2）：
 * 实测一个真实 EOA **同时持有两个已激活、各自有钱的账户**（Gnosis Safe 10.00 pUSD + legacy UUPS
 * 1.91 pUSD，共 11.91）。而官方 `resolveRequestedWallet` 只会返回后者 ⇒ **若接口返回单值，用户的
 * 10 块会在 UI 里凭空消失，他会认为 Sigla 弄丢了他的钱。**
 *
 * ⇒ 对外产出 `PredictionAccountSet`：`active`（官方规则唯一确定，充值/下单都用它）+ `otherFunded`
 * （别处的钱，只告知不支持——选项 C，见 07 票）。**两者都要露出，不许只留 active。**
 *
 * React-free（domain 层铁律）。
 */
import type { Address } from "@sigla/shared-kernel";

import { PolymarketWallet } from "../../entities/PolymarketWallet";
import type { PredictionAccount } from "../../entities/PredictionAccount";
import {
  deriveBeaconDepositWallet,
  deriveProxyWallet,
  deriveSafeWallet,
  deriveUupsDepositWallet,
} from "./polymarketWallets";

/**
 * 一个 owner EOA 的**全部 4 类候选钱包**（含 EOA 自己 ⇒ 实为 5 个地址）。
 *
 * 纯推导、**零签名、零链上读**——只要 `signer.getAddress()`（findings §2.3 实证：官方解析同样只要
 * 地址，签名发生在之后的 `beginAuthentication`）⇒ 落 ADR-0013 **读身份侧**，连上钱包即有，
 * **绝不等 `TradingSigner` / Enable Trading**。
 *
 * ⚠️ EOA 自己也在集合里，因为它**能持有 pUSD**——而那正是要防的坑（官方：EOA 持有的 pUSD 不算
 * buying power）。它必须可被表达、可被检测，只是永远不会被选作 active（见 `selectActiveAccount`）。
 */
export function derivePolymarketWallets(signer: Address): readonly PolymarketWallet[] {
  return [
    new PolymarketWallet({ address: signer, kind: "eoa", owner: signer }),
    new PolymarketWallet({
      address: deriveBeaconDepositWallet(signer),
      kind: "deposit-wallet-beacon",
      owner: signer,
    }),
    new PolymarketWallet({
      address: deriveUupsDepositWallet(signer),
      kind: "deposit-wallet-uups",
      owner: signer,
    }),
    new PolymarketWallet({ address: deriveSafeWallet(signer), kind: "gnosis-safe", owner: signer }),
    new PolymarketWallet({ address: deriveProxyWallet(signer), kind: "poly-proxy", owner: signer }),
  ];
}

/**
 * 活跃账户 = 充值进哪里、（Phase-2b）下单花哪笔钱。**照官方 `resolveRequestedWallet` 顺序**
 * （findings §2.3）：**已部署的 legacy UUPS > BEACON**。
 *
 * ⚠️ 官方规则的第一档是「显式指定的 wallet」——**我们刻意不实现它**：本期不做账户切换器（07 票
 * 明列「刻意不做」），active 由官方规则唯一确定 ⇒ 没有调用方能传这个参数。等真有切换器再加。
 *
 * ⚠️ **永不返回 EOA / Safe / Proxy**，即使它们有钱：官方规则本就只在两种 deposit wallet 之间选，
 * 而我们连一套 type-3 签名都还没跑通（Phase-2b）⇒ 把有钱的 Safe 选作 active 只会让用户以为能下单。
 * 那些钱走 `otherFundedAccounts` 告知（选项 C）。
 *
 * ⚠️ 判据是 **UUPS 已部署**、不是「UUPS 有钱」：现行 factory 造不出新 UUPS ⇒ 未部署的 UUPS 是个
 * 永远到不了的地址；而已部署的 UUPS 即使余额为 0，官方也会选它 —— 我们必须与官方一致，否则我们
 * 算出的充值目标与用户在 polymarket.com 上下单花的钱**不是同一个账户**。
 */
export function selectActiveAccount(
  accounts: readonly PredictionAccount[],
): PredictionAccount | null {
  const uups = accounts.find((a) => a.wallet.kind === "deposit-wallet-uups");
  if (uups?.deployed === true) return uups;
  return accounts.find((a) => a.wallet.kind === "deposit-wallet-beacon") ?? null;
}

/**
 * active 之外**有钱**的账户（选项 C 的告知面，07 票）。
 *
 * 干净的新用户 → 空数组 ⇒ 不触发任何告知（不给新用户增加认知负担）。
 */
export function otherFundedAccounts(
  accounts: readonly PredictionAccount[],
  active: PredictionAccount | null,
): readonly PredictionAccount[] {
  return accounts.filter((a) => a.isFunded && (active === null || !a.wallet.equals(active.wallet)));
}

/**
 * 账户集合的对外形态。**`accounts` 是全集、`active` 是裁决、`otherFunded` 是告知面**——三者都露出。
 */
export interface PredictionAccountSet {
  /** 出签的 EOA（= signer / owner）。 */
  readonly owner: Address;
  /** 全部 5 个候选及其链上状态（含 EOA 自己）。 */
  readonly accounts: readonly PredictionAccount[];
  /** 官方规则选出的活跃账户；`null` = 候选集里没有 deposit wallet（构造正确时不会发生）。 */
  readonly active: PredictionAccount | null;
  /** active 之外仍有钱的账户——**本期不能用于下单，但必须告知用户钱在那儿**。 */
  readonly otherFunded: readonly PredictionAccount[];
}

/** 把「已读到链上状态的候选集」折成对外的账户集合。 */
export function projectPredictionAccountSet(
  owner: Address,
  accounts: readonly PredictionAccount[],
): PredictionAccountSet {
  const active = selectActiveAccount(accounts);
  return { owner, accounts, active, otherFunded: otherFundedAccounts(accounts, active) };
}
