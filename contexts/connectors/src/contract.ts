/** Migration namespace for the `@sigo/connectors` bounded context (ADR-0031). */
export const CONNECTORS_NAMESPACE = "connectors" as const;

/** Required SQLite table/index/trigger prefix for `@sigo/connectors` in `bots.sqlite`. */
export const CONNECTORS_TABLE_PREFIX = "conn_" as const;
