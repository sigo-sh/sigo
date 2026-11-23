/**
 * bridgePickerOptions — 把 `/supported-assets` 的分组结果铺成两个选择器的**展示清单**。
 * **充值弹窗与提现弹窗共用**（ADR-0082 决策 15：兄弟面禁互引 ⇒ 共享件上提到区块根）。
 *
 * 这里只做**布局决策**（列什么、怎么分组、怎么排），**不做领域判断**：「这条链收不收这个币」
 * 调 `@sigla/prediction` 的 `chainAcceptsSymbol`——同一个判据在壳里再手写一份，就是把不变量
 * 复制成两份（CONTEXT.md §Bridge Selection 的 _Avoid_ 首条）。
 */
import type { SupportedChain } from "@sigla/prediction";
import { chainAcceptsSymbol } from "@sigla/prediction/shell";
import { formatOfficialQuote } from "@sigla/shared-kernel";

import type { AssetComboboxOption } from "./AssetCombobox";

/** 链分组 key —— 见 ADR-0081 决策 6：链列表恒全量、分两组，**不按币收窄**。 */
export const CHAIN_GROUP_SUPPORTED = "supported";
export const CHAIN_GROUP_SWITCHES = "switches";

/**
 * 热门币**置顶顺序**（照官方充值弹窗那张图人工策展）——数组顺序即展示顺序。
 *
 * 🔴 这是**壳的布局决策**，不是领域规则：`/supported-assets` 不给任何「热门/排名」字段，
 * 官方那套「常见币在前」纯是客户端策展、从 API 推不出来。它与 ADR-0066「资产集合零硬编码」
 * **不冲突**——这里硬编码的是**顺序**不是**集合**：`tokenOptions` 只对实时响应里**真实存在**的
 * symbol 排序，缺席的热门币自然不出现、绝不注入空位（见下 `orderTokens`）。官方哪天调整热门币
 * 我们不会自动跟随，最坏情况只是「某个新晋热门暂时没置顶」——不炸、不丢币。
 */
const POPULAR_SYMBOLS: readonly string[] = ["USDC", "USDC.e", "USDT", "ARB", "BNB"];
const POPULAR_RANK: ReadonlyMap<string, number> = new Map(
  POPULAR_SYMBOLS.map((symbol, index) => [symbol, index]),
);

/**
 * 排序：热门币按 `POPULAR_SYMBOLS` 固定顺序排最前，其余按字母序（`localeCompare` +
 * `sensitivity: "base"` ⇒ 大小写不敏感，`cbBTC` 归 C、`1INCH` 排字母前）。
 */
function orderTokens(symbols: readonly string[]): readonly string[] {
  return [...symbols].sort((a, b) => {
    const ra = POPULAR_RANK.get(a);
    const rb = POPULAR_RANK.get(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.localeCompare(b, undefined, { sensitivity: "base" });
  });
}

/**
 * Tokens 列 = **全集的不重复 symbol**（实测 137 个），**热门置顶 + 其余字母序**（`orderTokens`）。
 * 刻意**不按当前链收窄**：选一个当前链不收的币，链会自动跳到收它的第一条——那正是
 * 「我手上有这个币，能不能打」这个真实问题的答案（PRD user story 7~9）。
 */
export function tokenOptions(chains: readonly SupportedChain[]): readonly AssetComboboxOption[] {
  const symbols = [...new Set(chains.flatMap((chain) => chain.assets.map((a) => a.symbol)))];
  return orderTokens(symbols).map((symbol) => ({ value: symbol, label: symbol, discKey: symbol }));
}

export interface ChainOptionsConfig {
  /**
   * 链档右侧是否显示最小额。
   *
   * 🔴 **提现侧必须传 false**：`minCheckoutUsd` 的语义是**充值**下限，把它印在提现的链档上
   * 是给用户一个我们没有任何凭据的数字（ADR-0082 决策 13）。默认 `true` 保持充值侧行为不变。
   */
  readonly showMinCheckout?: boolean;
}

/**
 * Chains 列 = **全量、分两组**（ADR-0081 决策 6）：收当前币的排前面，不收的归「Switches the token」
 * ——选中即由领域纯函数把币换掉。**收窄成只剩支持该币的链会让那条规则在 UI 上永远走不到。**
 *
 * `symbol` 为 `null`（还没选币，提现侧的初始态）⇒ **不分组**：此时每条链都是合法选择，
 * 硬分出一个空的「会换掉当前币」组只是噪音。
 */
export function chainOptions(
  chains: readonly SupportedChain[],
  symbol: string | null,
  config: ChainOptionsConfig = {},
): readonly AssetComboboxOption[] {
  const { showMinCheckout = true } = config;
  const toOption = (chain: SupportedChain, group: string | undefined): AssetComboboxOption => ({
    value: chain.chainId,
    label: chain.chainName,
    discKey: chain.chainName,
    ...(showMinCheckout ? { meta: `$${formatOfficialQuote(chain.minCheckoutUsd)}` } : {}),
    ...(group === undefined ? {} : { group }),
  });

  if (symbol === null) return chains.map((c) => toOption(c, undefined));

  return [
    ...chains
      .filter((c) => chainAcceptsSymbol(c, symbol))
      .map((c) => toOption(c, CHAIN_GROUP_SUPPORTED)),
    ...chains
      .filter((c) => !chainAcceptsSymbol(c, symbol))
      .map((c) => toOption(c, CHAIN_GROUP_SWITCHES)),
  ];
}
