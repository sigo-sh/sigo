import { z } from "zod";

import { isNullableString, isRecord } from "@sigla/shared-kernel/server";

import { skillDetailSchema } from "../../../contract/skillViews";
import type { SkillScanFinding } from "../../../domain/skills/content/skillScan";
import type {
  SkillAutoDisabled,
  SkillDetail,
  SkillQuotaExceeded,
  SkillVersionContent,
} from "../../../domain/skills/skillProtocol";
import type { SkillDraftIssue } from "../../../domain/skills/skillRules";

// Skill 库错误体里的附加字段（SIGLA-2480 / 2486 / 2487）：成功体的形状已由 `@sigla/bot/contract` 派生（SIG-228），错误体只约定
// `{ error }`，附加字段在这里按契约的视图 schema 宽松解析——坏形状当没有（退回只提示错误码）。

/** 一个版本的全部内容（聊天里点名 chip 点开，SIGLA-2483；History 的 View / Compare，SIGLA-2484）。 */
export type SkillPinnedVersionView = SkillVersionContent;

const findingsSchema = skillDetailSchema.shape.scan.unwrap().shape.findings;

const quotaSchema = z.object({
  kind: z.enum(["count", "content_chars", "storage_bytes"]),
  limit: z.number(),
  used: z.number(),
  needed: z.number(),
});

/** 扫描命中（`SKILL_SCAN_REJECTED` 的 `findings`）；坏形状 → 空。 */
export function decodeFindings(value: unknown): SkillScanFinding[] {
  const parsed = findingsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** `INVALID_DRAFT` 的 `issues`（字段规则与两壳同一份 `validateSkillDraft`）；坏项丢掉。 */
export function decodeIssues(value: unknown): readonly SkillDraftIssue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): SkillDraftIssue[] =>
    isRecord(item) && typeof item["field"] === "string" && typeof item["code"] === "string"
      ? [
          {
            field: item["field"],
            code: item["code"],
            ...(typeof item["path"] === "string" ? { path: item["path"] } : {}),
            ...(typeof item["connector"] === "string" ? { connector: item["connector"] } : {}),
          } as SkillDraftIssue,
        ]
      : [],
  );
}

/** `SKILL_QUOTA_EXCEEDED` 的 `quota`；坏形状 → null。 */
export function decodeQuota(value: unknown): SkillQuotaExceeded | null {
  const parsed = quotaSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** `SKILL_CHANGED` 冲突体里的当前版本：坏形状当没有（退回只提示「已被修改」）。 */
export function decodeCurrent(value: unknown): SkillDetail | null {
  const parsed = skillDetailSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** `DELETE /bots/:botId` 回执里的 `disabledSkills`：缺省 / 坏形状当没有（老服务端回 204）。 */
export function decodeAutoDisabledSkills(body: unknown): readonly SkillAutoDisabled[] {
  if (!isRecord(body) || !Array.isArray(body["disabledSkills"])) return [];
  return body["disabledSkills"].flatMap((item): SkillAutoDisabled[] =>
    isRecord(item) &&
    typeof item["skillId"] === "string" &&
    typeof item["name"] === "string" &&
    isNullableString(item["title"])
      ? [{ skillId: item["skillId"], name: item["name"], title: item["title"] }]
      : [],
  );
}
