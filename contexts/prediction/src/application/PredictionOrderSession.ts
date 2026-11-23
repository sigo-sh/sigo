/**
 * PredictionOrderSession — prediction 的**唯一真聚合**（ADR-0009「每个交易 context 一个」）。
 *
 * **现在才建**（ADR-0065 Addendum C：无写不变量则不建）——Phase-2b 终于有写不变量可守：
 * 1. 🔴 **门未就绪不许提交**：只对 **type-3 deposit wallet** 下单（本期唯一支持的签名路径）。非 deposit
 *    wallet（EOA/Safe/Proxy）→ application 层**拒绝**，不是靠 UI 藏（UI 会有 bug，不变量不该只靠它）。
 * 2. 🔴 **BUY only**（Sell 需持仓 UI，Phase-2a 既有缺席项）。
 * 3. **signatureType 从钱包类型派生**（`PolymarketWallet.signatureType`），绝不独立选。
 *
 * authed 写端惰性建、跨提交复用（L2 creds 只 derive 一次、只内存）；失败重置 ⇒ 重试重建。
 *
 * React-free（application 层铁律）。集成测经注入 fake `createWriteClient` 端口可测，不打真链。
 */
import type { PolymarketWallet } from "../domain/entities/PolymarketWallet";
import type {
  ClobOrderResult,
  ClobWriteClient,
  ClobWriteConfig,
} from "../infrastructure/clob/clobWriteClient";
import type { PredictionOrderIntent } from "./PredictionOrderIntent";

/** 提交被 application 不变量拦下（非 SDK/网络错）——壳据 `reason` 出文案。 */
export class PredictionOrderRejected extends Error {
  readonly reason: "not-deposit-wallet" | "not-buy";
  constructor(reason: "not-deposit-wallet" | "not-buy") {
    super(`Prediction order rejected: ${reason}`);
    this.name = "PredictionOrderRejected";
    this.reason = reason;
  }
}

export interface PredictionOrderSessionDeps {
  /** active 账户（下单花的那笔钱；必须是 type-3 deposit wallet）。 */
  readonly active: PolymarketWallet;
  /** 写能力 getter（壳给的 owner EOA viem WalletClient）。 */
  readonly getWalletClient: ClobWriteConfig["getWalletClient"];
  /** builder 归因（bytes32）；缺失 = 无归因。 */
  readonly builderCode: string | undefined;
  /** authed 写端工厂（注入以便集成测脱链；生产 = `createClobWriteClient`）。 */
  readonly createWriteClient: (config: ClobWriteConfig) => Promise<ClobWriteClient>;
}

export class PredictionOrderSession {
  readonly #deps: PredictionOrderSessionDeps;
  #clientPromise: Promise<ClobWriteClient> | null = null;

  constructor(deps: PredictionOrderSessionDeps) {
    this.#deps = deps;
  }

  /** 提交一笔 BUY intent → CLOB。先守不变量，再经 authed 写端发单。 */
  async submit(intent: PredictionOrderIntent): Promise<ClobOrderResult> {
    // 不变量 1：只 type-3 deposit wallet（application 层拒绝，不靠 UI 藏）。
    if (!this.#deps.active.isDepositWallet) {
      throw new PredictionOrderRejected("not-deposit-wallet");
    }
    // 不变量 2：BUY only（intent 构造上恒 BUY，此处仍显式守——不变量不靠上游自觉）。
    if (intent.side !== "BUY") {
      throw new PredictionOrderRejected("not-buy");
    }
    const client = await this.#ensureClient();
    return client.postOrder(intent);
  }

  #ensureClient(): Promise<ClobWriteClient> {
    if (!this.#clientPromise) {
      this.#clientPromise = this.#deps
        .createWriteClient({
          getWalletClient: this.#deps.getWalletClient,
          funderAddress: this.#deps.active.address,
          signatureType: this.#deps.active.signatureType,
          builderCode: this.#deps.builderCode,
        })
        .catch((error: unknown) => {
          this.#clientPromise = null; // 失败不缓存 ⇒ 重试重建（creds 可重 derive）。
          throw error;
        });
    }
    return this.#clientPromise;
  }
}
