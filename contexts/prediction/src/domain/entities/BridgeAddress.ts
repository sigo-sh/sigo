/**
 * BridgeAddress — bridge 分配的**转账目标地址**（`POST /deposit` 的产物）。见 CONTEXT.md §Bridge Address。
 *
 * 🔴 **它不是账户地址，两者在类型层面不可互换。** 这个 branded 类型是本 effort 的头号安全设施：
 *
 * - **账户地址**（`PolymarketWallet`）语义 = 「**你的钱在这里**」——余额/持仓的查询主体；
 * - **bridge 地址**（本类型）语义 = 「**转账到这里**」——钱只从这儿过一道，查它的余额毫无意义。
 *
 * 两者在自然语言里**长得一模一样**（都是 42 字符 hex）。findings §7.5 的现场事故：设计者在实测出
 * 「传错地址 = 静默丢钱」并把它写进 PRD 的**同一天**，仍在汇报里把账户地址当成充值地址让人打钱过去。
 * **人类和 LLM 都无法靠记忆区分它们，只有类型能。** 故 brand 不是洁癖，是防资金损失的闸。
 *
 * ⚠️ **不是所有 bridge 地址都是 EVM 地址**：`svm` 是 base58、`btc` 是 bech32、`tron` 是 base58check
 * ⇒ 本类型 brand 的是 `string` 而非 `Address`（拿 `Address` 当底会逼出一堆假的 `0x` 断言）。
 *
 * React-free（domain 层铁律）。
 */

declare const bridgeAddressBrand: unique symbol;

/**
 * 一个 bridge 充值地址。**只能由 ACL 边界（`mapDepositAddresses`）铸造**——不导出构造器，
 * 下游拿不到「把随便一个 string 变成 BridgeAddress」的手段。
 */
export type BridgeAddress = string & { readonly [bridgeAddressBrand]: "BridgeAddress" };

/**
 * `POST /deposit` 只返回**四个**地址族，**不是每链一个**——**所有 EVM 链共用同一个 EVM 地址**
 * （findings §4.3 实测）。⇒「支持 13 条链」的实现成本 ≈ 0。
 *
 * ⚠️ **字段名是 `tron` 不是文档写的 `tvm`**（findings §7 偏差清单第 4 条）。
 */
export type BridgeChainFamily = "evm" | "svm" | "tron" | "btc";

/** 一个账户的全部 bridge 充值地址（**幂等**：同一账户重复调返回相同地址，实测坐实）。 */
export type DepositAddresses = Readonly<Record<BridgeChainFamily, BridgeAddress>>;
