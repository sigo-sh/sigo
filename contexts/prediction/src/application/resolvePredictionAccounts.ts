/**
 * resolvePredictionAccounts — 账户解析编排：signer EOA → 全部候选钱包 + 各自链上状态 → 账户集合。
 *
 * **prediction 的第一个 application 层**（此前不存在——ADR-0065 Addendum C：无写不变量则不建）。
 * 它承载的是**解析编排**（要链上读 ⇒ 不纯），不是聚合；**仍不建 `PredictionOrderSession`**，那属
 * Phase-2b。见 ADR-0066 决策 3。
 *
 * 🔴 **全程零签名**：只要 `signer.getAddress()`（findings §2.3 + §9 真钱实测）⇒ 落 ADR-0013 读身份侧，
 * 连上钱包即可解析，**绝不等 `TradingSigner` / Enable Trading**。
 *
 * React-free（application 层铁律）。
 */
import type { Address } from "@sigla/shared-kernel";

import {
  derivePolymarketWallets,
  projectPredictionAccountSet,
  type PredictionAccountSet,
} from "../domain/calculators/account/predictionAccounts";
import { PredictionAccount } from "../domain/entities/PredictionAccount";
import type { PolymarketChainReader } from "./PolymarketChainReader";

/**
 * 解析 `signer` 的 Polymarket 账户集合。
 *
 * 推导是纯的（脱网可算）；链上读只补两个事实（是否已部署 / pUSD 余额），**两个批量调用**——
 * 检测「用户在别处有没有钱」因此是便宜的，这正是选项 C（检测告知）成立的前提（07 票）。
 */
export async function resolvePredictionAccounts(
  reader: PolymarketChainReader,
  signer: Address,
): Promise<PredictionAccountSet> {
  const wallets = derivePolymarketWallets(signer);
  const addresses = wallets.map((wallet) => wallet.address);

  const [deployed, balances] = await Promise.all([
    reader.areDeployed(addresses),
    reader.readPusdBalances(addresses),
  ]);

  const accounts = wallets.map(
    (wallet, i) =>
      new PredictionAccount({
        wallet,
        deployed: deployed[i] ?? false,
        // 读不到按 0 兜底而非抛错：一个查不出的余额不该让整个账户面炸掉；
        // 而 0 是「不告知这里有钱」的保守侧——不会凭空造出一笔用户其实没有的钱。
        pusdUnits: (balances[i] ?? 0n).toString(),
      }),
  );

  return projectPredictionAccountSet(signer, accounts);
}
