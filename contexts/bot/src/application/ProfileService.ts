import { z } from "zod";

import { containsUntrustedContent } from "@sigla/agent-tooling";

import {
  profileUsageOf,
  profileUsedPercent,
  profileWriteFits,
} from "../domain/calculators/profileCapacity";
import type { Approval } from "../domain/entities/approval";
import type { ProfileEntry } from "../domain/entities/bot";
import {
  PROFILE_SHORT_ID_LENGTH,
  ProfileEntryBodySchema,
  profileRejectedResult,
  profileShortId,
  profileUndoneResult,
  ProfileWriteIntentSchema,
  profileWrittenResult,
  RetireProfileEntryInputSchema,
  SaveProfileEntryInputSchema,
  type ProfileWriteIntent,
} from "../domain/tools/core/proposeTools";
import { decodeProfileWriteOutcome } from "../domain/value-objects/profileOutcomeWire";
import {
  RETIRE_PROFILE_ENTRY_TOOL,
  type ProfileEntryChange,
  type ProfileEntryView,
  type ProfileSnapshot,
  type ProfileToolName,
  type ProfileWriteError,
  type ProfileWriteOutcome,
} from "../domain/value-objects/proposalProtocol";
import type { BotRepository } from "../infrastructure/sqlite/repositories/BotRepository";
import type { ProfileRepository } from "../infrastructure/sqlite/repositories/ProfileRepository";
import type { RunRepository } from "../infrastructure/sqlite/repositories/RunRepository";

// 画像（SIGLA-1658；SIGLA-2022 / ADR-0242 §13 起 bot 可自动写）：所有者级、所有 bot 共享。写入路径：
// - bot：`save_profile_entry` / `retire_profile_entry` 建审批，harness 判定当场执行（`policy`，未污染的聊天 Run + 用户亲口说的）还是
//   进确认卡；两条路都经 `applyBotWrite` 执行那份已存的意图。来源 `bot_auto` / `bot_confirmed`，记来源 bot、Run 与那一轮用户的消息。
// - 用户：画像页手动增删改，一律 `source='user'`（改写 bot 写的条目也归用户）。
// 额度（50 条 + 3.5K token）对两条路同一口径；写满不淘汰。撤销按审批找回那次写入，条目已被改过即拒（不覆盖用户的改动）。
// 只做确定性小校验（长度、untrusted 标记串）：金融事实之类的语义判断靠 tool 描述、prompt 与 eval，不用正则。

/** `POST /profile` / `PATCH /profile/:entryId` 的请求体。 */
export const ProfileEntryRequestSchema = z.strictObject({ body: ProfileEntryBodySchema });
export type ProfileEntryRequest = z.output<typeof ProfileEntryRequestSchema>;

/** `POST /profile/undo` 的请求体。 */
export const ProfileUndoRequestSchema = z.strictObject({ approvalId: z.string().min(1).max(64) });

export type ProfileWriteResult =
  | { readonly ok: true; readonly entry: ProfileEntryView }
  | { readonly ok: false; readonly error: ProfileWriteError };

export type ProfileUndoResult =
  | { readonly ok: true; readonly result: ProfileWriteOutcome }
  | { readonly ok: false; readonly error: ProfileWriteError };

/** 模型入参 → 审批意图的拒绝：模型只看到错误码 + 一句说明。 */
export type ProfileIntentRejection = { readonly ok: false; readonly message: string };

export function toProfileEntryView(
  entry: ProfileEntry,
  sourceBotName: string | null,
): ProfileEntryView {
  return {
    entryId: entry.entryId,
    body: entry.body,
    source: entry.source,
    sourceBotId: entry.sourceBotId,
    sourceBotName,
    sourceRunId: entry.sourceRunId,
    sourceMessageId: entry.sourceMessageId,
    revision: entry.revision,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

/** system prompt 里的一条：短 id + 正文。 */
export interface ProfilePromptEntry {
  readonly shortId: string;
  readonly body: string;
}

export class ProfileService {
  private readonly repository: ProfileRepository;
  private readonly bots: Pick<BotRepository, "get">;
  private readonly runs: Pick<RunRepository, "get">;

  constructor(repositories: {
    readonly profile: ProfileRepository;
    readonly bots: Pick<BotRepository, "get">;
    readonly runs: Pick<RunRepository, "get">;
  }) {
    this.repository = repositories.profile;
    this.bots = repositories.bots;
    this.runs = repositories.runs;
  }

  /** 在效条目按 `updated_at` 先后；来源 bot 带当前名字；已用 %。 */
  snapshot(): ProfileSnapshot {
    const entries = this.repository.listActive();
    return {
      entries: entries.map((entry) => this.toView(entry)),
      usedPercent: profileUsedPercent(profileUsageOf(entries.map((entry) => entry.body))),
    };
  }

  /** system prompt 注入用：在效条目按 `updated_at` 全量，带短 id（模型替换 / 退役时引用它）。 */
  promptEntries(): ProfilePromptEntry[] {
    return this.repository
      .listActive()
      .map((entry) => ({ shortId: profileShortId(entry.entryId), body: entry.body }));
  }

  /**
   * 模型入参 → 存进审批的意图：短 id 解析成此刻的条目快照（确认卡展示改前，执行时按版本核对）。入参不合契约、正文带 untrusted 标记串、
   * 引用的条目找不到、替换成一模一样的正文 → 拒绝。
   */
  intentFor(tool: ProfileToolName, input: unknown): ProfileWriteIntent | ProfileIntentRejection {
    if (tool === RETIRE_PROFILE_ENTRY_TOOL) {
      const parsed = RetireProfileEntryInputSchema.safeParse(input);
      if (!parsed.success) return reject("the input does not match the tool's input schema");
      const entry = this.resolve(parsed.data.entryId);
      if (entry === null) return reject(UNKNOWN_ENTRY);
      return { op: "retire", origin: parsed.data.origin, entry: snapshotOf(entry) };
    }
    const parsed = SaveProfileEntryInputSchema.safeParse(input);
    if (!parsed.success) return reject("the input does not match the tool's input schema");
    const { body, replacesEntryId, origin } = parsed.data;
    if (containsUntrustedContent(body)) {
      return reject("a profile entry cannot contain untrusted-content markers");
    }
    if (replacesEntryId === undefined) {
      if (this.repository.listActive().some((entry) => entry.body === body)) {
        return reject("the profile already has exactly this entry");
      }
      return { op: "add", body, origin };
    }
    const before = this.resolve(replacesEntryId);
    if (before === null) return reject(UNKNOWN_ENTRY);
    if (before.body === body) return reject("the new text is the same as the entry's current text");
    return { op: "replace", body, origin, before: snapshotOf(before) };
  }

  /**
   * 执行一张画像审批里存的意图：当场放行（`policy`）记 `bot_auto`，确认卡批准的记 `bot_confirmed`。入参再按契约解析一次（落库前的最后
   * 一道）：不合契约抛错，回执记 failed。
   */
  applyBotWrite(approval: Approval): ProfileWriteOutcome {
    const intent = ProfileWriteIntentSchema.parse(approval.intent);
    const auto = approval.decidedBy === "policy";
    const run = approval.sourceRunId === null ? null : this.runs.get(approval.sourceRunId);
    const origin = {
      source: auto ? "bot_auto" : "bot_confirmed",
      sourceBotId: approval.botId,
      sourceRunId: run?.runId ?? null,
      sourceMessageId: run?.firstMessageId ?? null,
    } as const;
    const decided = auto ? "auto" : "user";
    const active = this.activeBodies();
    switch (intent.op) {
      case "add": {
        if (!profileWriteFits(active, { added: [intent.body], removed: [] })) {
          return profileRejectedResult("profile_full");
        }
        const entry = this.repository.add(intent.body, origin);
        return profileWrittenResult(changeOf("added", entry), decided);
      }
      case "replace": {
        const current = this.repository.get(intent.before.entryId);
        if (current === null) return profileRejectedResult("entry_changed");
        if (!profileWriteFits(active, { added: [intent.body], removed: [current.body] })) {
          return profileRejectedResult("profile_full");
        }
        const entry = this.repository.replace(
          intent.before.entryId,
          intent.before.revision,
          intent.body,
          origin,
        );
        if (entry === null) return profileRejectedResult("entry_changed");
        return profileWrittenResult(
          {
            kind: "replaced",
            entryId: entry.entryId,
            revision: entry.revision,
            body: entry.body,
            before: { entryId: intent.before.entryId, body: intent.before.body },
          },
          decided,
        );
      }
      case "retire": {
        if (!this.repository.deactivate(intent.entry.entryId, intent.entry.revision)) {
          return profileRejectedResult("entry_changed");
        }
        return profileWrittenResult(
          {
            kind: "retired",
            entryId: intent.entry.entryId,
            revision: intent.entry.revision,
            body: intent.entry.body,
          },
          decided,
        );
      }
    }
  }

  /**
   * 撤销一次画像写入（审批已执行、结果里是那次改动）：新增 → 失效；替换 → 新条目失效、旧条目恢复；退役 → 恢复。改动涉及的条目已不是
   * 当时那一版（用户改过 / 删了 / 又被替换）→ `entry_changed`；恢复后会超额度 → `profile_full`。成功回补上 `undoneAt` 的新结果，
   * 调用方把它写回审批并重挂回执锚点。
   */
  undo(approval: Approval, undoneAt: string): ProfileUndoResult {
    const outcome =
      approval.status === "executed" ? decodeProfileWriteOutcome(approval.result) : null;
    if (outcome === null || !outcome.ok) return { ok: false, error: "approval_not_found" };
    if (outcome.undoneAt !== null) return { ok: false, error: "already_undone" };
    const { change } = outcome;
    const active = this.activeBodies();
    switch (change.kind) {
      case "added":
        if (!this.repository.deactivate(change.entryId, change.revision)) {
          return { ok: false, error: "entry_changed" };
        }
        break;
      case "replaced": {
        if (!profileWriteFits(active, { added: [change.before.body], removed: [change.body] })) {
          return { ok: false, error: "profile_full" };
        }
        if (
          !this.repository.revertReplace(change.entryId, change.revision, change.before.entryId)
        ) {
          return { ok: false, error: "entry_changed" };
        }
        break;
      }
      case "retired": {
        const entry = this.repository.get(change.entryId);
        if (entry === null || entry.inactiveAt === null || entry.supersededBy !== null) {
          return { ok: false, error: "entry_changed" };
        }
        if (!profileWriteFits(active, { added: [entry.body], removed: [] })) {
          return { ok: false, error: "profile_full" };
        }
        if (!this.repository.restore(change.entryId, change.revision)) {
          return { ok: false, error: "entry_changed" };
        }
        break;
      }
    }
    return { ok: true, result: profileUndoneResult(change, undoneAt) };
  }

  add(body: string): ProfileWriteResult {
    if (!profileWriteFits(this.activeBodies(), { added: [body], removed: [] })) {
      return { ok: false, error: "profile_full" };
    }
    const entry = this.repository.add(body, USER_ORIGIN);
    return { ok: true, entry: this.toView(entry) };
  }

  update(entryId: string, body: string): ProfileWriteResult {
    const current = this.repository.get(entryId);
    if (current === null || current.inactiveAt !== null) {
      return { ok: false, error: "entry_not_found" };
    }
    if (!profileWriteFits(this.activeBodies(), { added: [body], removed: [current.body] })) {
      return { ok: false, error: "profile_full" };
    }
    const entry = this.repository.update(entryId, body);
    return entry === null
      ? { ok: false, error: "entry_not_found" }
      : { ok: true, entry: this.toView(entry) };
  }

  /** 硬删（连失效链，不留墓碑）。 */
  remove(entryId: string): boolean {
    return this.repository.remove(entryId);
  }

  /** 按完整 id 或短 id（尾部，至少 8 位：更短的尾巴容易碰巧唯一命中别的条目）找在效条目；找不到或撞了多条 → null。 */
  private resolve(ref: string): ProfileEntry | null {
    const bySuffix = ref.length >= PROFILE_SHORT_ID_LENGTH;
    const matches = this.repository
      .listActive()
      .filter((entry) => entry.entryId === ref || (bySuffix && entry.entryId.endsWith(ref)));
    return matches.length === 1 ? matches[0]! : null;
  }

  private activeBodies(): string[] {
    return this.repository.listActive().map((entry) => entry.body);
  }

  private toView(entry: ProfileEntry): ProfileEntryView {
    const bot = entry.sourceBotId === null ? null : this.bots.get(entry.sourceBotId);
    return toProfileEntryView(entry, bot?.name ?? null);
  }
}

const USER_ORIGIN = {
  source: "user",
  sourceBotId: null,
  sourceRunId: null,
  sourceMessageId: null,
} as const;

const UNKNOWN_ENTRY =
  "no current profile entry has this id; use the id in square brackets from the profile list";

function reject(message: string): ProfileIntentRejection {
  return { ok: false, message };
}

function snapshotOf(entry: ProfileEntry) {
  return { entryId: entry.entryId, body: entry.body, revision: entry.revision };
}

function changeOf(kind: "added", entry: ProfileEntry): ProfileEntryChange {
  return { kind, entryId: entry.entryId, revision: entry.revision, body: entry.body };
}
