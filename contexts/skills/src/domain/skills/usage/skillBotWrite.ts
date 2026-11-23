import { diffSkillVersions, type SkillDiffSide } from "../content/skillDiff";
import type { SkillReference } from "../content/skillReferences";
import type { SkillRunFacts } from "../skillHostPorts";
import type { SkillRequiredConnection } from "../skillRequirements";
import type { SkillDraft } from "../skillRules";
import type { SkillFieldChangeView } from "./skillWriteProtocol";

// bot 自写 skill（ADR-0307 §8，SIGLA-2489）的纯函数：`save_skill` 入参 → 版本草稿（正文只走 `edits` 唯一匹配替换，其余字段整字段替换）、
// harness 判定当场写还是进确认卡、回执上的字段 diff 摘要。判定在代码不在模型；零运行时依赖。

/** 每 Run 至多几次成功的 `save_skill`（自动写 + 出卡合计，§8 频率）。 */
export const SKILL_BOT_WRITES_PER_RUN = 2;
/** 每所有者滚动 24 h 至多几次自动写；超了转确认卡（不是拒绝，§8 频率）。 */
export const SKILL_AUTO_WRITES_PER_DAY = 10;
export const SKILL_AUTO_WRITE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** 每 Run 至多几次 bot 自己提议（`bot_suggested`，§8）：出过卡即算，不论批没批。 */
export const SKILL_BOT_SUGGESTIONS_PER_RUN = 1;
/** 一次调用至多几处 `edits`。 */
export const SKILL_EDITS_MAX = 20;

/** 谁提的（§8 触发）：所有者在聊天里要求（含消息菜单「Save as skill」预填后亲手发出）/ bot 自己提议。 */
export const SKILL_WRITE_ORIGINS = ["user_requested", "bot_suggested"] as const;
export type SkillWriteOrigin = (typeof SKILL_WRITE_ORIGINS)[number];

/** 正文的一处替换：`oldText` 必须在正文里恰好出现一次。 */
export interface SkillBodyEdit {
  readonly oldText: string;
  readonly newText: string;
}

/** 模型给的改动（已过 zod 形状）：新建给全量字段；修改只给要换的字段。 */
export interface SkillBotWriteChanges {
  readonly name?: string | undefined;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  /** 只在新建时收：修改正文走 `edits`，不收整篇重写。 */
  readonly body?: string | undefined;
  readonly edits?: readonly SkillBodyEdit[] | undefined;
  /** 逐个参考文件整份替换（同 path 换、新 path 加）；不收删除。 */
  readonly references?: readonly SkillReference[] | undefined;
  /** 需要的连接整字段替换（只会收窄目录，§6.1）。 */
  readonly requiredConnections?: readonly SkillRequiredConnection[] | undefined;
}

export type SkillBotDraftRejection =
  /** 修改时某处 `oldText` 在正文里出现不止一次：带第几处（0 起）。 */
  | { readonly error: "edit_not_unique"; readonly edit: number }
  /** 修改时某处 `oldText` 在正文里找不到。 */
  | { readonly error: "edit_not_found"; readonly edit: number }
  /** 入参组合不对：新建缺 name / description / body，或带了 `edits`；修改带了整篇 `body`，或什么都没改。 */
  | { readonly error: "invalid_input"; readonly message: string };

/**
 * 依次套用 `edits`（每处在**当前**正文里唯一匹配，前一处换完再找下一处）。空 `oldText` 视作找不到。
 */
export function applySkillBodyEdits(
  body: string,
  edits: readonly SkillBodyEdit[],
): { readonly ok: true; readonly body: string } | SkillBotDraftRejection {
  let text = body;
  for (const [index, edit] of edits.entries()) {
    const at = edit.oldText === "" ? -1 : text.indexOf(edit.oldText);
    if (at === -1) return { error: "edit_not_found", edit: index };
    if (text.indexOf(edit.oldText, at + 1) !== -1) return { error: "edit_not_unique", edit: index };
    text = text.slice(0, at) + edit.newText + text.slice(at + edit.oldText.length);
  }
  return { ok: true, body: text };
}

/**
 * `save_skill` 入参 → 要写的草稿（尚未过 `validateSkillDraft`）。新建：name / description / body 必填、不收 `edits`；修改：从当前版本出发，
 * 正文只经 `edits`，name / title / description / 需要的连接整字段替换，参考文件逐个整份替换。透传字段沿用当前版本。
 */
export function skillBotWriteDraft(
  current: SkillDraft | null,
  changes: SkillBotWriteChanges,
): { readonly ok: true; readonly draft: SkillDraft } | SkillBotDraftRejection {
  if (current === null) {
    if (changes.edits !== undefined) {
      return invalid("edits only change an existing skill; to create one give body");
    }
    if (
      changes.name === undefined ||
      changes.description === undefined ||
      changes.body === undefined
    ) {
      return invalid("a new skill needs name, description and body");
    }
    return {
      ok: true,
      draft: {
        name: changes.name,
        title: changes.title ?? "",
        description: changes.description,
        body: changes.body,
        references: changes.references ?? [],
        requiredConnections: changes.requiredConnections ?? [],
      },
    };
  }
  if (changes.body !== undefined) {
    return invalid("to change an existing skill's body use edits, never the whole body");
  }
  const touched =
    changes.name !== undefined ||
    changes.title !== undefined ||
    changes.description !== undefined ||
    (changes.edits?.length ?? 0) > 0 ||
    (changes.references?.length ?? 0) > 0 ||
    changes.requiredConnections !== undefined;
  if (!touched) return invalid("nothing to change: give at least one field or edit");
  const edited = applySkillBodyEdits(current.body, changes.edits ?? []);
  if (!("ok" in edited)) return edited;
  const references = new Map(current.references.map((ref) => [ref.path, ref.content]));
  for (const ref of changes.references ?? []) references.set(ref.path, ref.content);
  return {
    ok: true,
    draft: {
      name: changes.name ?? current.name,
      title: changes.title ?? current.title,
      description: changes.description ?? current.description,
      body: edited.body,
      references: [...references].map(([path, content]) => ({ path, content })),
      requiredConnections: changes.requiredConnections ?? current.requiredConnections,
      ...(current.passthrough === undefined ? {} : { passthrough: current.passthrough }),
    },
  };
}

function invalid(message: string): SkillBotDraftRejection {
  return { error: "invalid_input", message };
}

/** 进确认卡的理由码（核心的 `ApprovalReasonCode` 的子集；确认卡把它们原样落在审批上）。 */
export type SkillWriteReasonCode =
  | "persistent_change"
  | "tainted_context"
  | "custom_endpoint"
  | "model_inferred"
  | "skill_auto_write_daily_cap";

export type SkillWriteDecision =
  | { readonly mode: "auto" }
  | { readonly mode: "approval"; readonly reasonCodes: readonly SkillWriteReasonCode[] };

/**
 * harness 判定（§8 表）：聊天 Run（`source = user`）、持久污染位为假、不在自定义端点上下文里、所有者要求的、24 h 自动写未满 ⇒ 当场写；
 * 否则进确认卡。照画像（ADR-0242 §13）每处取更严一侧：端点 Run 算污染 Run（ADR-0241 §5）。Routine 等其他来源根本不挂 tool。
 */
export function skillWriteDecision(input: {
  /** 补不出 Run（驱逐重跑等）→ null，按 fail-closed 进卡。 */
  readonly run: Pick<SkillRunFacts, "source" | "customContext"> | null;
  readonly tainted: boolean;
  readonly origin: SkillWriteOrigin;
  /** 本所有者滚动 24 h 内已有的 bot 自写版本数。 */
  readonly autoWritesInWindow: number;
}): SkillWriteDecision {
  const { run, tainted, origin, autoWritesInWindow } = input;
  const customEndpoint = run?.customContext ?? true;
  const userRequested = origin === "user_requested";
  const capped = autoWritesInWindow >= SKILL_AUTO_WRITES_PER_DAY;
  if (run?.source === "user" && !tainted && !customEndpoint && userRequested && !capped) {
    return { mode: "auto" };
  }
  return {
    mode: "approval",
    reasonCodes: [
      "persistent_change",
      ...(tainted ? (["tainted_context"] as const) : []),
      ...(customEndpoint ? (["custom_endpoint"] as const) : []),
      ...(userRequested ? [] : (["model_inferred"] as const)),
      ...(capped ? (["skill_auto_write_daily_cap"] as const) : []),
    ],
  };
}

/** 本 Run 已出过的一张 skill 写卡（审批状态 + 意图里的提出方与名字，坏形状为 null）。 */
export interface SkillWriteCardRecord {
  readonly status: string;
  readonly origin: SkillWriteOrigin | null;
  readonly name: string | null;
}

/**
 * 要进确认卡的这次写在出卡前就拒的原因（§8，harness 强制）：所有者在本 Run 已拒过同名的卡 → `skill_write_declined`（SIGLA-2490）；bot 提议且本 Run
 * 已提议过 {@link SKILL_BOT_SUGGESTIONS_PER_RUN} 次 → `skill_suggestion_limit`。所有者要求的不受提议上限。`name` 已小写。
 */
export function skillWriteCardRejection(
  intent: { readonly origin: SkillWriteOrigin; readonly name: string },
  priorCards: readonly SkillWriteCardRecord[],
): "skill_write_declined" | "skill_suggestion_limit" | null {
  if (priorCards.some((card) => card.status === "denied" && card.name === intent.name)) {
    return "skill_write_declined";
  }
  const suggestions = priorCards.filter((card) => card.origin === "bot_suggested").length;
  if (intent.origin === "bot_suggested" && suggestions >= SKILL_BOT_SUGGESTIONS_PER_RUN) {
    return "skill_suggestion_limit";
  }
  return null;
}

export type SkillFieldChange = SkillFieldChangeView;

/** 修改前后按字段的摘要：只列变了的，次序固定（name → title → description → body → 参考文件 → 需要的连接）。 */
export function skillFieldChanges(
  before: SkillDiffSide & {
    readonly name: string;
    readonly requiredConnections: readonly SkillRequiredConnection[];
  },
  after: SkillDiffSide & {
    readonly name: string;
    readonly requiredConnections: readonly SkillRequiredConnection[];
  },
): SkillFieldChange[] {
  const changes: SkillFieldChange[] = [];
  if (before.name !== after.name) {
    changes.push({ field: "name", path: null, added: 0, removed: 0 });
  }
  for (const diff of diffSkillVersions(before, after)) {
    const lines = diff.hunks.flatMap((hunk) => hunk.lines);
    changes.push({
      field: diff.field,
      path: diff.path,
      added: lines.filter((line) => line.kind === "added").length,
      removed: lines.filter((line) => line.kind === "removed").length,
    });
  }
  if (JSON.stringify(before.requiredConnections) !== JSON.stringify(after.requiredConnections)) {
    changes.push({ field: "requiredConnections", path: null, added: 0, removed: 0 });
  }
  return changes;
}
