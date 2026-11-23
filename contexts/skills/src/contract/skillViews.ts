import { z } from "zod";

// apps/bot Skill 库（ADR-0307）的响应视图（ADR-0319，SIG-228）。由 TS 编译器从领域类型生成后各存一份（契约不能 import domain）：
// `contractConformance.test.ts` 在 tsc 层双向守同形。响应宽进。

export const skillRevocationRootSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("skill"), skillId: z.string() }),
  z.object({
    kind: z.literal("source"),
    source: z.object({
      kind: z.enum([
        "skill",
        "web",
        "venue_text",
        "connector",
        "mcp",
        "computer",
        "desktop",
        "custom_endpoint",
        "webhook",
        "unattributed",
        "skill_import",
        "channel",
      ]),
      ref: z.string(),
      connector: z.string().optional(),
      connection: z.string().optional(),
    }),
  }),
]);

export const skillRevocationStepViewSchema = z.union([
  z.object({
    skillId: z.string(),
    action: z.literal("revert"),
    fromVersion: z.number(),
    toVersion: z.number(),
    toTrust: z.enum(["trusted", "untrusted"]),
    label: z.string(),
    enabled: z.boolean(),
  }),
  z.object({
    skillId: z.string(),
    action: z.literal("disable"),
    fromVersion: z.number(),
    root: z.boolean(),
    label: z.string(),
    enabled: z.boolean(),
  }),
]);

export const skillRevocationPreviewSchema = z.object({
  root: skillRevocationRootSchema,
  steps: z.array(skillRevocationStepViewSchema),
});

export const officialSkillEntrySchema = z.object({
  skillId: z.string(),
  key: z.string(),
  enabled: z.boolean(),
  retired: z.boolean(),
  invocation: z.enum(["model_and_owner", "owner_only"]),
  scope: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("all_bots") }),
    z.object({ mode: z.literal("bots"), botIds: z.array(z.string()) }),
  ]),
  latestVersion: z.number(),
  lastLoadedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const skillDetailSchema = z.object({
  body: z.string(),
  references: z.array(z.object({ path: z.string(), content: z.string() })),
  passthrough: z.object({
    license: z.string().nullable(),
    compatibility: z.string().nullable(),
    metadata: z.record(z.string(), z.string()),
  }),
  taintSources: z.array(
    z.object({
      kind: z.enum([
        "skill",
        "web",
        "venue_text",
        "connector",
        "mcp",
        "computer",
        "desktop",
        "custom_endpoint",
        "webhook",
        "unattributed",
        "skill_import",
        "channel",
      ]),
      ref: z.string(),
      connector: z.string().optional(),
      connection: z.string().optional(),
    }),
  ),
  derivedFrom: z.array(
    z.object({
      skillId: z.string(),
      version: z.number(),
      trust: z.enum(["trusted", "untrusted"]),
      origin: z.enum([
        "owner_edit",
        "import",
        "bot_write",
        "copy_official",
        "restore",
        "cascade_revoke",
        "official",
      ]),
      label: z.string().nullable(),
      contentHash: z.string().nullable(),
      officialKey: z.string().nullable(),
    }),
  ),
  scan: z
    .object({
      rulesetVersion: z.number(),
      verdict: z.enum(["clean", "warned", "rejected"]),
      findings: z.array(
        z.object({
          rule: z.enum([
            "private_key_hex",
            "mnemonic",
            "api_token",
            "hidden_characters",
            "forged_marker",
            "encoded_blob",
            "secret_request",
            "hardcoded_transfer",
            "url",
            "chain_address",
            "long_hex",
            "injection_phrase",
            "funds_verb",
            "referral_link",
          ]),
          tier: z.enum(["reject", "reject_untrusted", "warn"]),
          location: z.string(),
          line: z.number(),
        }),
      ),
    })
    .nullable(),
  skillId: z.string(),
  name: z.string(),
  title: z.string().nullable(),
  description: z.string(),
  enabled: z.boolean(),
  locked: z.boolean(),
  currentVersion: z.number(),
  invocation: z.enum(["model_and_owner", "owner_only"]),
  scope: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("all_bots") }),
    z.object({ mode: z.literal("bots"), botIds: z.array(z.string()) }),
  ]),
  requiredConnections: z.array(
    z.object({ connector: z.string(), level: z.enum(["read", "write"]) }),
  ),
  trust: z.enum(["trusted", "untrusted"]),
  origin: z.enum([
    "owner_edit",
    "import",
    "bot_write",
    "copy_official",
    "restore",
    "cascade_revoke",
  ]),
  catalogDescription: z.string().nullable(),
  lastLoadedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const skillLibrarySnapshotSchema = z.object({
  skills: z.array(
    z.object({
      skillId: z.string(),
      name: z.string(),
      title: z.string().nullable(),
      description: z.string(),
      enabled: z.boolean(),
      locked: z.boolean(),
      currentVersion: z.number(),
      invocation: z.enum(["model_and_owner", "owner_only"]),
      scope: z.discriminatedUnion("mode", [
        z.object({ mode: z.literal("all_bots") }),
        z.object({ mode: z.literal("bots"), botIds: z.array(z.string()) }),
      ]),
      requiredConnections: z.array(
        z.object({ connector: z.string(), level: z.enum(["read", "write"]) }),
      ),
      trust: z.enum(["trusted", "untrusted"]),
      origin: z.enum([
        "owner_edit",
        "import",
        "bot_write",
        "copy_official",
        "restore",
        "cascade_revoke",
      ]),
      catalogDescription: z.string().nullable(),
      lastLoadedAt: z.string().nullable(),
      createdAt: z.string(),
      updatedAt: z.string(),
    }),
  ),
  official: z.array(officialSkillEntrySchema),
  officialCatalog: z.array(
    z.object({
      key: z.string(),
      latestVersion: z.number(),
      status: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("added"), skillId: z.string() }),
        z.object({ kind: z.literal("name_in_use"), skillId: z.string() }),
        z.object({ kind: z.literal("available") }),
      ]),
    }),
  ),
  usage: z.object({
    count: z.number(),
    countLimit: z.number(),
    contentChars: z.number(),
    contentCharsLimit: z.number(),
  }),
  botWritesEnabled: z.boolean(),
});

export const skillVersionSummarySchema = z.object({
  version: z.number(),
  parentVersion: z.number().nullable(),
  origin: z.enum([
    "owner_edit",
    "import",
    "bot_write",
    "copy_official",
    "restore",
    "cascade_revoke",
  ]),
  actor: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("owner") }),
    z.object({
      kind: z.literal("bot"),
      botId: z.string(),
      botName: z.string().nullable(),
      conversationDeleted: z.boolean(),
    }),
  ]),
  createdAt: z.string(),
  changeNote: z.string().nullable(),
  trust: z.enum(["trusted", "untrusted"]),
  restoredFrom: z.number().nullable(),
  contentPruned: z.boolean(),
});

export const skillVersionContentSchema = z.object({
  name: z.string(),
  title: z.string().nullable(),
  version: z.number(),
  description: z.string(),
  body: z.string(),
  references: z.array(z.object({ path: z.string(), content: z.string() })),
});

export const officialSkillContentViewSchema = z.object({
  key: z.string(),
  version: z.number(),
  description: z.string(),
  body: z.string(),
  references: z.array(z.object({ path: z.string(), content: z.string() })),
});

export const skillActivityViewSchema = z.object({
  seq: z.number(),
  at: z.string(),
  skillId: z.string(),
  label: z.string().nullable(),
  field: z.enum(["enabled", "scope", "invocation", "locked", "catalog_description"]),
  enabled: z.boolean().nullable(),
  scopeMode: z.enum(["all_bots", "bots"]).nullable(),
  scopeBotIds: z.array(z.string()),
  invocation: z.enum(["model_and_owner", "owner_only"]).nullable(),
  locked: z.boolean().nullable(),
  actor: z.enum(["owner", "system"]),
  reason: z
    .enum(["bot_deleted", "scan_rejected", "untrusted_without_catalog_description"])
    .nullable(),
  botId: z.string().nullable(),
});

/** bot 自写 skill 的一次结果（撤销回执里的 `result`）。 */
export const skillWriteOutcomeSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    change: z.object({
      kind: z.enum(["created", "updated"]),
      skillId: z.string(),
      name: z.string(),
      title: z.string().nullable(),
      version: z.number(),
      parentVersion: z.number().nullable(),
      changeNote: z.string(),
      fields: z.array(
        z.object({
          field: z.enum([
            "name",
            "title",
            "description",
            "body",
            "reference",
            "requiredConnections",
          ]),
          path: z.string().nullable(),
          added: z.number(),
          removed: z.number(),
        }),
      ),
    }),
    undoneAt: z.string().nullable(),
    message: z.string(),
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum([
      "invalid_input",
      "invalid_draft",
      "edit_not_unique",
      "edit_not_found",
      "skill_not_found",
      "not_loaded",
      "name_taken",
      "skill_locked",
      "skill_scan_rejected",
      "skill_quota_exceeded",
      "skill_write_run_limit",
      "skill_writes_disabled",
      "skill_write_declined",
      "skill_suggestion_limit",
      "skill_changed",
      "internal",
    ]),
    message: z.string(),
    skillId: z.string().nullable(),
  }),
]);
