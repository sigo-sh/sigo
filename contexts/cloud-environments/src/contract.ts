/** Migration namespace for the `@sigo/cloud-environments` bounded context (ADR-0030, ADR-0031). */
export const CLOUD_ENVIRONMENTS_NAMESPACE = "cloud-environments" as const;

/** Required SQLite table/index/trigger prefix for `@sigo/cloud-environments` DO storage. */
export const CLOUD_ENVIRONMENTS_TABLE_PREFIX = "cloud_env_" as const;
