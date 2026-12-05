/** Migration namespace for the `@sigo/skills` bounded context (ADR-0031). */
export const SKILLS_NAMESPACE = "skills" as const;

/** Required SQLite table/index/trigger prefix for `@sigo/skills` in `bots.sqlite`. */
export const SKILLS_TABLE_PREFIX = "skill_" as const;
