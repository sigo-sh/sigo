import type { PortfolioAssetContract } from "../domain/PortfolioAssetContract";
import type { PortfolioBalanceActivityRow } from "./PortfolioActivityData";

/**
 * 余额行身份跨轮稳定（SIGLA-1075，同 ADR-0151 决策 1 的思路）：本轮投影出的行与上一轮同 id 行
 * 逐字段相等 ⇒ 交回上一轮的行对象；整表只在成员、顺序或任一行变化时换新引用，否则与上一轮 `===`。
 *
 * 投影本身很便宜（余额只有个位数到十几行，每行几个 BigNumber），贵的是壳里整表重渲——行身份稳了，
 * React Compiler 才能跳过没变的行。故这里投影后比成品字段，不走 `@sigla/market-selector` 的
 * `createIncrementalRows`（那是为上千行市场表「投影前比 wire 原值」设计的，且属市场选择器包）。
 * 缓存实例由调用方持有（每个 hook 实例一份），不设单例。
 */
export interface PortfolioBalanceRowCache {
  reconcile(
    rows: ReadonlyArray<PortfolioBalanceActivityRow>,
  ): ReadonlyArray<PortfolioBalanceActivityRow>;
}

function sameContract(left: PortfolioAssetContract, right: PortfolioAssetContract): boolean {
  if (left.kind !== right.kind) return false;
  return left.kind !== "token" || right.kind !== "token" || left.tokenId === right.tokenId;
}

/** 按值比的标量字段；`id` 是对齐键，`contract` 单独比结构。 */
const SCALAR_KEYS = [
  "coin",
  "tokenIndex",
  "fullName",
  "total",
  "available",
  "value",
  "pnl",
  "pnlTone",
] as const satisfies ReadonlyArray<keyof PortfolioBalanceActivityRow>;

// 🔒 完备性：行新增字段而这里漏比，会把变了的行当成没变沿用——编译期拦下。
type UncomparedRowKey = Exclude<
  keyof PortfolioBalanceActivityRow,
  (typeof SCALAR_KEYS)[number] | "id" | "contract"
>;
const ROW_KEYS_COMPLETE: [UncomparedRowKey] extends [never] ? true : never = true;
void ROW_KEYS_COMPLETE;

function sameRow(left: PortfolioBalanceActivityRow, right: PortfolioBalanceActivityRow): boolean {
  return (
    SCALAR_KEYS.every((key) => left[key] === right[key]) &&
    sameContract(left.contract, right.contract)
  );
}

export function createPortfolioBalanceRowCache(): PortfolioBalanceRowCache {
  let output: ReadonlyArray<PortfolioBalanceActivityRow> = [];

  return {
    reconcile(rows) {
      const previousById = new Map(output.map((row) => [row.id, row]));
      let changed = rows.length !== output.length;
      const next = rows.map((row, index) => {
        const previous = previousById.get(row.id);
        const kept = previous !== undefined && sameRow(previous, row) ? previous : row;
        if (output[index] !== kept) changed = true;
        return kept;
      });
      if (changed) output = next;
      return output;
    },
  };
}
