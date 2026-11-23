/**
 * 账户来源（Account Source）—— 「本机凭什么进入这个账户」的二元判别联合 + 能力谓词（ADR-0177，ADR-0182 决策 1）。
 *
 * 与 `walletCapabilities.ts` 同一手法：**变化维度建模成判别式、读法建模成具名谓词**。调用点读意图
 * （`canSignMaster(source)`）不读判别值（`source.kind === "importedKey"`）；将来某个来源的能力变了，只改这里，
 * 调用点一行不动。能力位不开字段——它们与来源 100% 相关，开字段 = 造一个不存在的变化维度。
 *
 * 二元下两种来源都持有**本机密钥金库里这个账户的 key**（观察账户已在 SIGLA-2077 删除），各谓词恒真；
 * 谓词名保留的是调用点的意图，将来加来源时只改这里。
 *
 * 判别值上的**取数**（`source.kind === "localSeed"` 之后读 `index`）是数据收窄，不是能力判定，照常写。
 *
 * React-free、零 IO。
 */
import type { Address } from "@sigla/shared-kernel";

/**
 * 两种来源。只存引用与展示用名字，不存凭据：
 *
 * - `localSeed`：wallet 密钥金库里一粒助记词派生的第 `index` 个地址；同一粒 seed 的多个账户共享 `vaultId`
 *   （= 该 seed 的 index-0 地址，见 `@sigla/wallet`）。
 * - `importedKey`：wallet 密钥金库里的一把导入私钥（`vaultId` = 该私钥地址）。
 */
export type AccountSource =
  | { readonly kind: "localSeed"; readonly vaultId: Address; readonly index: number }
  | { readonly kind: "importedKey"; readonly vaultId: Address };

export type AccountSourceKind = AccountSource["kind"];

/** 来源全集（运行时清单：表驱动测试用）。 */
export const ACCOUNT_SOURCE_KINDS = [
  "localSeed",
  "importedKey",
] as const satisfies readonly AccountSourceKind[];

/** 谓词入参：只要求带 `kind` 的结构子集。 */
interface AccountSourceHolder {
  readonly kind: AccountSourceKind;
}

// 唯一的结构事实；`Record` 让 tsc 管穷尽：加一种来源，这里编译红。
const HOLDS_LOCAL_KEY: Record<AccountSourceKind, boolean> = {
  localSeed: true,
  importedKey: true,
};

function holdsLocalKey(source: AccountSourceHolder): boolean {
  return HOLDS_LOCAL_KEY[source.kind];
}

/**
 * 本机能不能发 master 签的 user-signed action（批准 agent / builder fee、提现、转账…）。
 * 只有为真的来源才有 master `SessionWallet`（见 `MasterSignerProvider`）。
 */
export function canSignMaster(source: AccountSourceHolder): boolean {
  return holdsLocalKey(source);
}

/** 能不能持本机 agent（被授权后代签交易 action）。 */
export function canHoldAgent(source: AccountSourceHolder): boolean {
  return holdsLocalKey(source);
}

/** 有没有本机秘密可备份（助记词 / 导入私钥），即是否受「未备份不展示收款地址」的资金入口硬门约束。 */
export function canBackup(source: AccountSourceHolder): boolean {
  return holdsLocalKey(source);
}

/** 露不露私钥导出入口（本地钱包走原生导出 view）。 */
export function canExportKey(source: AccountSourceHolder): boolean {
  return holdsLocalKey(source);
}
