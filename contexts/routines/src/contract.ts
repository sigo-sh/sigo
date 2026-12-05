/** Migration namespace for the `@sigo/routines` bounded context (ADR-0031). */
export const ROUTINES_NAMESPACE = "routines" as const;

/** Required SQLite table/index/trigger prefix for `@sigo/routines` in `bots.sqlite`. */
export const ROUTINES_TABLE_PREFIX = "routine_" as const;
