import { z } from "zod";

// Skill 库写入口的调用方入参（ADR-0319 §4：客户端输入严格）。由 TS 编译器从 domain 请求 schema 的 `z.input` 生成；字段规则
//（`validateSkillDraft`）、扫描、配额由 domain 与 DO 判。

/** 可见范围：全部 bot，或指定的几个。 */
export const skillScopeInputSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("all_bots") }),
  z.strictObject({ mode: z.literal("bots"), botIds: z.array(z.string()) }),
]);

export const skillCreateInputSchema = z.strictObject({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  body: z.string(),
  changeNote: z.string().optional(),
  references: z.array(z.strictObject({ path: z.string(), content: z.string() })).optional(),
  requiredConnections: z
    .array(
      z.strictObject({
        connector: z.string(),
        level: z.enum(["read", "write"]),
      }),
    )
    .optional(),
  passthrough: z
    .strictObject({
      license: z.string().nullable(),
      compatibility: z.string().nullable(),
      metadata: z.record(z.string(), z.string()),
    })
    .optional(),
});

/** 粘贴导入给 `text`，上传导入给 `file`（二选一由 domain 判）；`overwrite` = 覆盖一份已有 skill。 */
export const skillImportInputSchema = z.strictObject({
  text: z.string().optional(),
  file: z.strictObject({ name: z.string(), base64: z.string() }).optional(),
  name: z.string().optional(),
  overwrite: z.strictObject({ skillId: z.string(), baseVersion: z.number() }).optional(),
});

export const skillSettingsInputSchema = z.strictObject({
  botWritesEnabled: z.boolean(),
});

export const skillRestoreInputSchema = z.strictObject({
  version: z.number(),
  baseVersion: z.number(),
});

export const skillRevocationRootInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("skill"), skillId: z.string() }),
  z.strictObject({
    kind: z.literal("source"),
    source: z.strictObject({
      kind: z.enum([
        "connector",
        "skill",
        "web",
        "venue_text",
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

export const skillRevocationInputSchema = z.strictObject({
  root: skillRevocationRootInputSchema,
  expected: z.array(
    z.discriminatedUnion("action", [
      z.strictObject({
        skillId: z.string(),
        action: z.literal("revert"),
        fromVersion: z.number(),
        toVersion: z.number(),
        toTrust: z.enum(["trusted", "untrusted"]),
      }),
      z.strictObject({
        skillId: z.string(),
        action: z.literal("disable"),
        fromVersion: z.number(),
        root: z.boolean(),
      }),
    ]),
  ),
});

export const skillStateInputSchema = z.strictObject({
  enabled: z.boolean().optional(),
  scope: skillScopeInputSchema.optional(),
  invocation: z.enum(["model_and_owner", "owner_only"]).optional(),
  locked: z.boolean().optional(),
  catalogDescription: z.string().nullable().optional(),
});

/** 编辑：同新建的全部字段 + 基于哪一版（乐观锁，版本变了回 409 `SKILL_CHANGED`）。 */
export const skillUpdateInputSchema = skillCreateInputSchema.extend({ baseVersion: z.number() });

export const officialSkillCopyInputSchema = z.strictObject({
  title: z.string(),
});

export const officialSkillStateInputSchema = z.strictObject({
  enabled: z.boolean().optional(),
  scope: skillScopeInputSchema.optional(),
  invocation: z.enum(["model_and_owner", "owner_only"]).optional(),
});
