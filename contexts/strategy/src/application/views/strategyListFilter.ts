/**
 * 策略列表的筛选视图（SIGLA-1881 / SIGLA-1883，两壳共用，经 `/shell`）：壳给列表条目与当前选择，拿回生效的 Bot 筛选、带键的选项、
 * 两级筛选后的条目与计数。筛选 / 计数公式留在 `domain/calculators/strategyListFilters`（ADR-0009）。
 */
import {
  botFilterKey,
  botFilterOptions,
  effectiveBotFilter,
  matchesBot,
  matchesRun,
  runFilterCounts,
  type BotFilter,
  type RunFilter,
} from "../../domain/calculators/strategyListFilters";

interface ListShape {
  readonly bot: { readonly botId: string } | null;
  readonly templateId: string | null;
  readonly activeRuns: readonly unknown[];
}

/** Bot 筛选的一个选项：筛选值、条数与稳定键（菜单项 value、React key）。 */
export interface BotFilterOption {
  readonly filter: BotFilter;
  readonly count: number;
  readonly key: string;
}

export interface StrategyListFilterView<T> {
  /** 生效的 Bot 筛选：选中的 Bot 已不在列表里（它的策略都没了）回到全部。 */
  readonly bot: BotFilter;
  readonly botKey: string;
  /** 全部 + 列表里出现过的 Bot（按首次出现的顺序）+ 有模板建的才列「From template」。 */
  readonly botOptions: readonly BotFilterOption[];
  /** 只按 Bot 筛过的条目。 */
  readonly ofBot: readonly T[];
  /** 再按运行状态筛过的条目。 */
  readonly visible: readonly T[];
  /** 只按 Bot 筛过之后各运行筛选的条数。 */
  readonly runCounts: Readonly<Record<RunFilter, number>>;
}

/** 列表两级筛选（Bot × 运行状态）。 */
export function strategyListFilterView<T extends ListShape>(
  items: readonly T[],
  botChoice: BotFilter,
  runFilter: RunFilter,
): StrategyListFilterView<T> {
  const bot = effectiveBotFilter(items, botChoice);
  const ofBot = items.filter((item) => matchesBot(item, bot));
  return {
    bot,
    botKey: botFilterKey(bot),
    botOptions: botFilterOptions(items).map((option) => ({
      ...option,
      key: botFilterKey(option.filter),
    })),
    ofBot,
    visible: ofBot.filter((item) => matchesRun(item, runFilter)),
    runCounts: runFilterCounts(ofBot),
  };
}
