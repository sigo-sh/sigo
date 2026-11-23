// 策略列表的筛选与计数（SIGLA-1881 / SIGLA-1883，两壳共用）：Bot 筛选（全部 / 某个 Bot / 模板建的）× 运行筛选（全部 / Running /
// Not running）。Running = 有活跃部署（运行中或暂停中：暂停也还挂着仓位与离场单）。入参只认结构（列表条目的几个字段），不依赖
// 应用层的类型。

export type RunFilter = "all" | "running" | "idle";

/** 全部 / 模板建的 / 某个 Bot 的 id。 */
export type BotFilter =
  | { readonly kind: "all" }
  | { readonly kind: "template" }
  | { readonly kind: "bot"; readonly botId: string };

export const ALL_BOTS: BotFilter = { kind: "all" };

interface RunShape {
  readonly deployment: { readonly status: string; readonly pauseReason: string | null };
}

interface ListShape {
  readonly bot: { readonly botId: string } | null;
  readonly templateId: string | null;
}

export function isRunning(item: { readonly activeRuns: readonly unknown[] }): boolean {
  return item.activeRuns.length > 0;
}

export function matchesBot(item: ListShape, filter: BotFilter): boolean {
  switch (filter.kind) {
    case "all":
      return true;
    case "template":
      return item.templateId !== null;
    case "bot":
      return item.bot?.botId === filter.botId;
  }
}

export function matchesRun(
  item: { readonly activeRuns: readonly unknown[] },
  filter: RunFilter,
): boolean {
  return filter === "all" || (filter === "running") === isRunning(item);
}

export function sameBotFilter(a: BotFilter, b: BotFilter): boolean {
  return a.kind === b.kind && (a.kind !== "bot" || (b.kind === "bot" && a.botId === b.botId));
}

/** 稳定的键（菜单项 value、React key）。 */
export function botFilterKey(filter: BotFilter): string {
  return filter.kind === "bot" ? `bot:${filter.botId}` : filter.kind;
}

/** Bot 筛选的选项：全部 + 列表里出现过的 Bot（按首次出现的顺序）+ 有模板建的才列「From template」；各带条数。 */
export function botFilterOptions(
  items: readonly ListShape[],
): readonly { readonly filter: BotFilter; readonly count: number }[] {
  const botIds = [...new Set(items.flatMap((item) => (item.bot === null ? [] : [item.bot.botId])))];
  const filters: BotFilter[] = [
    ALL_BOTS,
    ...botIds.map((botId) => ({ kind: "bot" as const, botId })),
    ...(items.some((item) => item.templateId !== null) ? [{ kind: "template" as const }] : []),
  ];
  return filters.map((filter) => ({
    filter,
    count: items.filter((item) => matchesBot(item, filter)).length,
  }));
}

/** 当前 Bot 筛选还在选项里就沿用，不在了（它的策略都没了）回到全部。 */
export function effectiveBotFilter(items: readonly ListShape[], filter: BotFilter): BotFilter {
  return botFilterOptions(items).some((option) => sameBotFilter(option.filter, filter))
    ? filter
    : ALL_BOTS;
}

export function runFilterCounts(
  items: readonly { readonly activeRuns: readonly unknown[] }[],
): Readonly<Record<RunFilter, number>> {
  const running = items.filter(isRunning).length;
  return { all: items.length, running, idle: items.length - running };
}

/** 因所有者 30 天没打开 App 而暂停的部署数（横幅「Resume all」用；实盘不因此暂停）。 */
export function dormantPausedCount(
  items: readonly { readonly activeRuns: readonly RunShape[] }[],
): number {
  return items
    .flatMap((item) => item.activeRuns)
    .filter((run) => run.deployment.status === "paused" && run.deployment.pauseReason === "dormant")
    .length;
}
