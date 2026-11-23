// skill 相关测试共用的线上 JSON 形状（apps/bot 的 `/skills/*` 应答）：真 decoder 照常解码，测试只改关心的字段。

/** `GET /skills/:id` 的 `skill`（详情）。 */
export function wireSkillDetail(overrides: Record<string, unknown> = {}) {
  return {
    skillId: "s1",
    name: "morning-brief",
    title: null,
    description: "",
    enabled: true,
    locked: false,
    invocation: "model_and_owner",
    scope: { mode: "all_bots" },
    requiredConnections: [],
    trust: "trusted",
    origin: "owner_edit",
    catalogDescription: null,
    currentVersion: 3,
    lastLoadedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    body: "body",
    references: [],
    passthrough: { license: null, compatibility: null, metadata: {} },
    taintSources: [],
    derivedFrom: [],
    scan: { rulesetVersion: 1, verdict: "clean", findings: [] },
    ...overrides,
  };
}

/** `GET /skills` 的库快照外壳：列表之外的目录 / 用量 / 开关按线上形状补齐。 */
export function wireSkillLibrary(overrides: Record<string, unknown> = {}) {
  return {
    skills: [],
    official: [],
    officialCatalog: [],
    usage: { count: 0, countLimit: 50, contentChars: 0, contentCharsLimit: 200_000 },
    botWritesEnabled: true,
    ...overrides,
  };
}

/** `GET /skills/:id/versions/:version` 的 `version`（钉住版本的只读内容）。 */
export function wireSkillVersion(overrides: Record<string, unknown> = {}) {
  return {
    name: "morning-brief",
    title: null,
    version: 3,
    description: "",
    body: "body",
    references: [],
    ...overrides,
  };
}
