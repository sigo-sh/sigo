/** Migration namespace for the `@sigo/bots` bounded context (ADR-0031). */
export const BOTS_NAMESPACE = "bots" as const;

/** Required SQLite table/index/trigger prefix for `@sigo/bots` in `bots.sqlite`. */
export const BOTS_TABLE_PREFIX = "bot_" as const;
