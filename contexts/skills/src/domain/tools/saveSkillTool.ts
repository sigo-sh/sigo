import { z } from "zod";

import { SKILL_REFERENCE_MAX_FILES } from "../skills/content/skillReferences";
import { SKILL_CHANGE_NOTE_MAX_CHARS } from "../skills/skillProtocol";
import { SKILL_REQUIRED_LEVELS } from "../skills/skillRequirements";
import { SKILL_EDITS_MAX, SKILL_WRITE_ORIGINS } from "../skills/usage/skillBotWrite";
import {
  decodeSkillWriteOutcome,
  type SaveSkillOutput,
  type SkillBotWriteRejection,
  type SkillWriteAwaitingOutput,
  type SkillWriteChange,
  type SkillWriteOutcome,
} from "../skills/usage/skillWriteProtocol";

// `save_skill`（ADR-0307 §8，SIGLA-2489）：核心层、持久变更、只挂聊天 Run（`source = user`），且所有者开着「允许 bot 写 skill」。
// 新建与修改共用；harness 判定当场写还是进确认卡。延迟加载（ADR-0294 §2 常驻集定额已满）：平台规则按名点到它，模型经 `tool_search` 加载。

/**
 * 平台规则「自写 skill」一段（英文，ADR-0307 §8）：所有者开着「允许 bot 写 skill」时进 system prompt（关掉整段不出现，同 tool 不挂）。
 * 存做法不存事实；新建前先查相近的；硬性交易限制不进 skill；提议每 Run 至多一次。没有可用 skill 时 `read_skill` 不可见，那句只说「目录里没有」
 *（不点名看不见的 tool）。
 */
export function skillWritePlatformRule(catalogAvailable: boolean): string {
  const check = catalogAvailable
    ? "Before creating a skill, check whether a similar one exists (in the skill catalog or with `read_skill` `query`) and change that one instead."
    : "The user has no skills you can see yet, so a new one cannot duplicate them.";
  return [
    "When the user asks you to save a way of doing something as a skill, save it with `save_skill` (load it with `tool_search`); after finishing a multi-step task or being corrected you may offer to save one, at most once per reply.",
    "A skill stores a method: steps, judgment rules, the shape of the result and pitfalls you hit. Never put in a skill the user's own facts or preferences (those belong in the profile), account, position or market state, one-off tasks, credentials, temporary failures of the environment, claims that a tool cannot do something, or problems you did not solve.",
    check,
    "Hard trading limits never go in a skill: tell the user to set them in their trading limits.",
  ].join(" ");
}

const SkillNameInput = z.string().trim().min(1).max(64);

export const SaveSkillInputSchema = z.strictObject({
  skillId: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe("To change an existing skill: its id from read_skill. Omit to create a new skill."),
  baseVersion: z
    .int()
    .min(1)
    .optional()
    .describe("With skillId: the version you read with read_skill in this conversation turn."),
  name: SkillNameInput.optional().describe(
    "Lowercase letters, digits and hyphens, e.g. weekly-funding-review. Required to create.",
  ),
  title: z.string().max(256).optional().describe("Short display title in the user's language."),
  description: z
    .string()
    .max(4096)
    .optional()
    .describe("What it does and when to use it, one or two sentences. Required to create."),
  body: z
    .string()
    .max(64_000)
    .optional()
    .describe("Markdown instructions. Only when creating; to change a skill use edits."),
  edits: z
    .array(z.strictObject({ oldText: z.string().max(64_000), newText: z.string().max(64_000) }))
    .min(1)
    .max(SKILL_EDITS_MAX)
    .optional()
    .describe("Changes to the body: each oldText must appear exactly once."),
  references: z
    .array(z.strictObject({ path: z.string().max(256), content: z.string().max(200_000) }))
    .min(1)
    .max(SKILL_REFERENCE_MAX_FILES)
    .optional()
    .describe("Whole reference files to add or replace, path references/<file>.md."),
  requiredConnections: z
    .array(z.strictObject({ connector: z.string().max(128), level: z.enum(SKILL_REQUIRED_LEVELS) }))
    .max(32)
    .optional(),
  changeNote: z
    .string()
    .trim()
    .min(1)
    .max(SKILL_CHANGE_NOTE_MAX_CHARS)
    .describe("One line for the user on what you saved or changed and why."),
  origin: z
    .enum(SKILL_WRITE_ORIGINS)
    .describe(
      "user_requested: the user asked in their latest message to save or change it. bot_suggested: your own idea.",
    ),
});
export type SaveSkillInput = z.output<typeof SaveSkillInputSchema>;

export const SAVE_SKILL_DESCRIPTION = [
  "Save a reusable method as a skill in the user's skill library, or change one of their skills.",
  "To change a skill, read_skill it first in this turn and pass its skillId and version as baseVersion.",
  "If it returns `saved`, the user sees a note with an undo button: tell them briefly, do not save it again. `awaiting_approval`: nothing is saved yet, it waits for their confirmation. `rejected` / `not_saved`: tell the user why (`message`).",
].join(" ");

const REJECTION_MESSAGES: Readonly<Record<SkillBotWriteRejection, string>> = {
  invalid_input: "Nothing was saved: the input does not match the tool's rules.",
  invalid_draft:
    "Nothing was saved: a field breaks the skill rules (name format, a required field, a length limit or a reference path).",
  edit_not_unique:
    "Nothing was saved: an edit's oldText appears more than once in the body. Include more surrounding text so it matches exactly once.",
  edit_not_found:
    "Nothing was saved: an edit's oldText is not in the body. Copy it exactly from the version you read.",
  skill_not_found: "Nothing was saved: the user has no skill with this id.",
  not_loaded:
    "Nothing was saved: you can only change the current version of a skill you read with read_skill in this turn. Read it again, then retry with its version as baseVersion.",
  name_taken:
    "Nothing was saved: a skill with this name already exists (its id is in skillId). Read it and change it instead, or pick another name.",
  skill_locked:
    "Nothing was saved: the user locked this skill. Tell them in words what you would change; they can edit it themselves.",
  skill_scan_rejected:
    "Nothing was saved: the text contains something skills may not contain (for example credentials or hidden instructions).",
  skill_quota_exceeded:
    "Nothing was saved: the user's skill library is full. They can delete skills they no longer use in Settings › Skills.",
  skill_write_run_limit:
    "Nothing was saved: you already saved skills twice in this turn. Tell the user what else you would save.",
  skill_writes_disabled:
    "Nothing was saved: the user turned off skill writing for bots. They can turn it back on in Settings › Skills.",
  skill_suggestion_limit:
    "Nothing was saved: you already suggested saving a skill in this turn, and you may suggest at most one. Do not suggest another; the user can ask you to save it.",
  skill_write_declined:
    "Nothing was saved: the user already declined saving a skill with this name in this turn. Do not propose it again; ask them if they want something different.",
  skill_changed:
    "Nothing was saved: the skill changed before it could be written. Read it again and retry if the user still wants it.",
  internal: "Nothing was saved: saving failed unexpectedly. Suggest trying again.",
};

export function skillWriteRejected(
  error: SkillBotWriteRejection,
  skillId: string | null = null,
): Extract<SkillWriteOutcome, { ok: false }> {
  return { ok: false, error, message: REJECTION_MESSAGES[error], skillId };
}

/** 判定前就拒（不建审批）的 tool 输出。 */
export function saveSkillRejectedOutput(
  error: SkillBotWriteRejection,
  skillId: string | null = null,
): SaveSkillOutput {
  const { message } = skillWriteRejected(error, skillId);
  return { status: "rejected", error, message, skillId };
}

/** 行为 eval 替身用的进卡输出（eval 不建审批）。真路径走 {@link saveSkillAwaitingOutput}。 */
export const SAVE_SKILL_AWAITING_APPROVAL_OUTPUT: SaveSkillOutput = {
  status: "awaiting_approval",
  message:
    "Nothing is saved yet: this skill change needs the user's confirmation in the app. Never say it is saved.",
};

/**
 * 进确认卡的 tool 输出（SIGLA-2490，ADR-0307 §8）：与其他写 tool 同形（壳按它出卡），`message` 换成 skill 专用的一句——卡只在 App 里批，
 * 所有者不在 App 里（如 Telegram）时只说「已提交，请在 App 里确认」。
 */
export function saveSkillAwaitingOutput(
  awaiting: Omit<SkillWriteAwaitingOutput, "message">,
  duplicate: boolean,
): SaveSkillOutput {
  return {
    ...awaiting,
    message: duplicate
      ? "Nothing is saved yet: an identical skill change is already waiting for the user's confirmation; do not propose it again."
      : "Nothing is saved yet: the user now sees a confirmation card for this skill change and can only approve it in the Sigla app. Never say it is saved. Tell them it was submitted and to confirm it in the app; the outcome will appear later as an approval receipt in the conversation.",
  };
}

/** 写成了。 */
export function skillWrittenResult(change: SkillWriteChange): SkillWriteOutcome {
  const what =
    change.kind === "created"
      ? `the new skill "${change.name}" (version ${change.version}) is in their library`
      : `skill "${change.name}" is now at version ${change.version}`;
  return {
    ok: true,
    change,
    undoneAt: null,
    message: `Done automatically because the user asked for it: ${what}. They see a note with an undo button; do not save it again.`,
  };
}

/** 撤销之后的同一份结果（回执里模型读这句，不再重存）。 */
export function skillUndoneResult(change: SkillWriteChange, undoneAt: string): SkillWriteOutcome {
  const what =
    change.kind === "created"
      ? `the skill "${change.name}" was deleted`
      : `skill "${change.name}" is back to version ${change.parentVersion ?? change.version}`;
  return {
    ok: true,
    change,
    undoneAt,
    message: `The user undid this, so ${what}. Do not save it again unless the user asks for it again.`,
  };
}

/** 当场执行完的即时输出：`result` 原样取审批的执行结果（执行意外出错时不是写入结果的形状 → `internal`）。 */
export function saveSkillAutoWriteOutput(approval: {
  readonly id: string;
  readonly status: string;
  readonly result: unknown;
}): SaveSkillOutput {
  const result = decodeSkillWriteOutcome(approval.result) ?? skillWriteRejected("internal");
  const saved = approval.status === "executed" && result.ok;
  return {
    status: saved ? "saved" : "not_saved",
    approvalId: approval.id,
    result,
    message: result.message,
  };
}

const SkillWriteDraftSchema = z.strictObject({
  name: z.string().min(1).max(64),
  title: z.string().max(256),
  description: z.string().min(1).max(4096),
  body: z.string().min(1).max(64_000),
  references: z
    .array(z.strictObject({ path: z.string().max(256), content: z.string().max(200_000) }))
    .max(SKILL_REFERENCE_MAX_FILES),
  requiredConnections: z
    .array(z.strictObject({ connector: z.string().max(128), level: z.enum(SKILL_REQUIRED_LEVELS) }))
    .max(32),
});

/**
 * 存进审批的意图（确认卡与执行都按它）：harness 把入参套到建卡那一刻的当前版本上得出的**完整草稿**（已过字段规则与扫描），执行时
 * `baseVersion` 与库里的当前版本不一致即按 `skill_changed` 拒。透传字段不进意图，执行时沿用当前版本的。
 */
export const SkillWriteIntentSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("create"),
    origin: z.enum(SKILL_WRITE_ORIGINS),
    changeNote: z.string().min(1).max(SKILL_CHANGE_NOTE_MAX_CHARS),
    draft: SkillWriteDraftSchema,
  }),
  z.strictObject({
    op: z.literal("update"),
    origin: z.enum(SKILL_WRITE_ORIGINS),
    changeNote: z.string().min(1).max(SKILL_CHANGE_NOTE_MAX_CHARS),
    draft: SkillWriteDraftSchema,
    skillId: z.string().min(1).max(64),
    baseVersion: z.int().min(1),
  }),
]);
export type SkillWriteIntent = z.output<typeof SkillWriteIntentSchema>;

/** 存下的自写意图里 skill 的名字（小写，「同 Run 同名被拒过」按它比）；坏形状 → null。 */
export function skillWriteIntentName(intent: unknown): string | null {
  const parsed = SkillWriteIntentSchema.safeParse(intent);
  return parsed.success ? parsed.data.draft.name.toLowerCase() : null;
}

/** 存下的自写意图里谁提的（「每 Run 至多一次提议」按它数）；坏形状 → null。 */
export function skillWriteIntentOrigin(intent: unknown): SkillWriteIntent["origin"] | null {
  const parsed = SkillWriteIntentSchema.safeParse(intent);
  return parsed.success ? parsed.data.origin : null;
}
