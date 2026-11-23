import { z } from "zod";

import { RUN_ENTRIES } from "@sigla/agent-tooling";

import {
  ALLOWANCE_BUCKET_KINDS,
  OWNER_STATUSES,
  PROFILE_ENTRY_SOURCES,
  TEMPLATE_KEYS,
} from "./enumValues";

// 术语表（contexts/bot/CONTEXT.md）里的封闭集合。DDL 的 CHECK 与这里逐一对应——
// 库里封闭、代码里也封闭，改一边必须改另一边（SIGLA-1648 §0「枚举」）。模型接入的词表（provider / 槽 / 方式 / 凭证状态）已迁到 `@sigla/agent-tooling` 的 `modelVocab`（SIG-141）。

/** 所有者状态：活跃 / 已停用（本人）/ 休眠（系统）。 */
export const OwnerStatusSchema = z.enum(OWNER_STATUSES);
export type OwnerStatus = z.infer<typeof OwnerStatusSchema>;

export const TemplateKeySchema = z.enum(TEMPLATE_KEYS);
export type TemplateKey = z.infer<typeof TemplateKeySchema>;

/** 画像条目来源：用户手写 / bot 提议经用户确认。 */
export const ProfileEntrySourceSchema = z.enum(PROFILE_ENTRY_SOURCES);
export type ProfileEntrySource = z.infer<typeof ProfileEntrySourceSchema>;

export const RunEntrySchema = z.enum(RUN_ENTRIES);

/** 额度桶种类（ADR-0239 §4）。 */
export const AllowanceBucketKindSchema = z.enum(ALLOWANCE_BUCKET_KINDS);
export type AllowanceBucketKind = z.infer<typeof AllowanceBucketKindSchema>;

/** 按所有者、UTC 自然日计的平台配额种类（SIGLA-1625）。 */
export const QuotaKindSchema = z.enum(["search", "push"]);
export type QuotaKind = z.infer<typeof QuotaKindSchema>;
