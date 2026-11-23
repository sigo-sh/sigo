import { z } from "zod";

import {
  SKILL_REFERENCE_NAME_MAX_CHARS,
  SKILL_REFERENCES_DIR,
} from "../skills/content/skillReferences";
import { estimateSkillTokens, SKILL_READ_MAX_TOKENS } from "../skills/skillRules";

// `read_skill`（ADR-0307 §4.2）：核心层、直出、只读。只在本 bot 至少有一个可见、启用的 skill 时出现；每 Run 至多 N 次（KV
// `quota.readSkillPerRun`，缺省 6），不占 12 次 tool 预算。入参三选一：`name`（当前版本正文）/ `name` + `path`（一个参考文件）/
// `query`（BM25 搜目录，回 name + 描述，不回正文）。

export const READ_SKILL_TOOL = "read_skill";

/** 每 Run 至多读几次 skill；读失败 / 缺键 / 形状不对用这个缺省值。 */
export const DEFAULT_READ_SKILL_PER_RUN = 6;

/** KV `quota` 里本 tool 读的那一键（整份配额文档的形状归核心 `QuotaConfigSchema`；skills 只认自己这一项，其余键不管）。 */
const ReadSkillQuotaSchema = z.looseObject({
  v: z.literal(1),
  readSkillPerRun: z.int().min(1).max(20).optional(),
});

export function readSkillPerRunOf(raw: unknown): number {
  const parsed = ReadSkillQuotaSchema.safeParse(raw);
  return parsed.success
    ? (parsed.data.readSkillPerRun ?? DEFAULT_READ_SKILL_PER_RUN)
    : DEFAULT_READ_SKILL_PER_RUN;
}

// 定义计入常驻集定额（ADR-0294 §2，ADR-0307 §4.2：< 300 token）：description 与入参只留必要的。
export const ReadSkillInputSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(64).optional(),
    path: z
      .string()
      .trim()
      .min(1)
      .max(SKILL_REFERENCES_DIR.length + SKILL_REFERENCE_NAME_MAX_CHARS)
      .optional()
      .describe("With name: one file listed in the skill's `references`."),
    query: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe("Instead of name: keywords to find skills not listed in the catalog."),
  })
  .refine(
    (input) =>
      input.query === undefined
        ? input.name !== undefined
        : input.name === undefined && input.path === undefined,
    { message: "give name (optionally with path) or query" },
  );
export type ReadSkillInput = z.output<typeof ReadSkillInputSchema>;

export const READ_SKILL_DESCRIPTION =
  "Read a skill from the skill catalog by its exact name: returns its instructions (`body`), `version` and reference file paths.";

export type ReadSkillErrorCode =
  | "skill_not_found"
  | "skill_reference_not_found"
  | "skill_read_budget_exhausted"
  | "skill_unavailable";

export interface ReadSkillErrorResult {
  readonly error: ReadSkillErrorCode;
  readonly message: string;
}

export function readSkillError(code: ReadSkillErrorCode, limit?: number): ReadSkillErrorResult {
  switch (code) {
    case "skill_not_found":
      return {
        error: code,
        message:
          "No skill with this name is in the skill catalog. Use a name exactly as listed (or found with query), or go on without a skill.",
      };
    case "skill_reference_not_found":
      return {
        error: code,
        message: "This skill has no reference file at this path. Use a path from its `references`.",
      };
    // 加载时扫描命中拒收档（ADR-0307 §5.5）：不把原因细节带进上下文
    case "skill_unavailable":
      return {
        error: code,
        message: "This skill can't be used right now. Go on without it.",
      };
    case "skill_read_budget_exhausted":
      return {
        error: code,
        message: `read_skill can be used at most ${String(limit ?? DEFAULT_READ_SKILL_PER_RUN)} times per reply and that limit is reached. Use the skills you already read.`,
      };
  }
}

/** `name`：当前版本正文 + 参考文件路径清单（模型据此用 `path` 读）。正文 ≤ 16,000 字符，本就在单次上限内。 */
export interface ReadSkillResult {
  readonly skillId: string;
  readonly name: string;
  readonly version: number;
  readonly description: string;
  readonly body: string;
  readonly references: readonly string[];
}

/** `name` + `path`：一个参考文件；超单次上限截断并标 `truncated`。 */
export interface ReadSkillReferenceResult {
  readonly skillId: string;
  readonly name: string;
  readonly version: number;
  readonly path: string;
  readonly content: string;
  readonly truncated?: string;
}

/** `query`：命中的 skill（只有 name 与目录描述）。 */
export interface ReadSkillQueryResult {
  readonly skills: readonly { readonly name: string; readonly description: string }[];
}

/** 截断提示：只会落在大参考文件上；编辑器同时提示所有者拆分（ADR-0307 §4.2）。 */
export const READ_SKILL_TRUNCATED_NOTE = `Only the beginning of this file fits in one read (about ${String(SKILL_READ_MAX_TOKENS)} tokens); the rest was cut. Tell the user this reference file should be split into smaller files.`;

// 给结果外壳（id / name / path / 截断提示）留的余量
const RESULT_OVERHEAD_TOKENS = 300;

/** 把参考文件内容截到单次上限内（按码点二分，估算同编辑器提示）；没超 → 原样。 */
export function fitReadSkillContent(content: string): { content: string; truncated: boolean } {
  const budget = SKILL_READ_MAX_TOKENS - RESULT_OVERHEAD_TOKENS;
  if (estimateSkillTokens(content) <= budget) return { content, truncated: false };
  const chars = [...content];
  let low = 0;
  let high = chars.length;
  while (low < high) {
    // 上取中点（码点下标，非金融值）
    const mid = (low + high + 1) >>> 1;
    if (estimateSkillTokens(chars.slice(0, mid).join("")) <= budget) low = mid;
    else high = mid - 1;
  }
  return { content: chars.slice(0, low).join(""), truncated: true };
}

/**
 * 清理水位的占位（ADR-0307 §4.3，ADR-0242 §9）：`read_skill` 的 `clearableOutput = true`，被清时 output 换成这句，part / input 保留。
 * 只换读到内容的结果（正文或参考文件）；错误与 `query` 结果原样（本就短、且不含正文）。
 */
export function clearedReadSkillOutput(output: unknown): unknown {
  if (typeof output !== "object" || output === null) return output;
  const record = output as Record<string, unknown>;
  if (typeof record["name"] !== "string" || typeof record["version"] !== "number") return output;
  if (typeof record["body"] !== "string" && typeof record["content"] !== "string") return output;
  return `[Skill "${record["name"]}" (version ${String(record["version"])}) was read here. Call read_skill again to use it.]`;
}
