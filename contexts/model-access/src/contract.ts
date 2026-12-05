/** Migration namespace for the `@sigo/model-access` bounded context (ADR-0031). */
export const MODEL_ACCESS_NAMESPACE = "model-access" as const;

/** Required SQLite table/index/trigger prefix for `@sigo/model-access` in `bots.sqlite`. */
export const MODEL_ACCESS_TABLE_PREFIX = "model_" as const;
