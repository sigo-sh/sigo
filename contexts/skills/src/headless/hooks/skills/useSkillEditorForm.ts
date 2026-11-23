// Skill 编辑器的表单状态（SIGLA-2480，ADR-0307 §11）：字段规则与服务端同一份 `validateSkillDraft`（即时校验，服务端复验为准）；
// 新建走 `POST /skills`，编辑带 `baseVersion` 走 `PUT`（过期回 `skill_changed`，不自动合并）。正文只在内存里，不存草稿（§3.1）。
// 参考资料（SIGLA-2481，§2）：新建 / 上传 / 改名改内容 / 删除都只改草稿，随保存出新版本。
// Change note（SIGLA-2484，§7.1）：可选、≤ 280，不算版本内容；保存冲突时带回服务端当前版本（`conflict`），页面出字段 diff、在新版本上重做。
import { useState } from "react";

import {
  skillReferencePath,
  type SkillReference,
} from "../../../domain/skills/content/skillReferences";
import {
  SKILL_CHANGE_NOTE_MAX_CHARS,
  type SkillDetail,
} from "../../../domain/skills/skillProtocol";
import type { SkillRequiredConnection } from "../../../domain/skills/skillRequirements";
import {
  skillTextLength,
  validateSkillDraft,
  type SkillDraft,
  type SkillDraftIssue,
} from "../../../domain/skills/skillRules";
import { BotSkillError } from "../../../infrastructure/client/skills/botSkillApi";
import type { OwnerSessionRef } from "../../../infrastructure/client/skillsRuntime";
import { useCreateBotSkill, useUpdateBotSkill } from "./useBotSkills";

const EMPTY: SkillDraft = {
  name: "",
  title: "",
  description: "",
  body: "",
  references: [],
  requiredConnections: [],
};

type TextField = Exclude<keyof SkillDraft, "references" | "requiredConnections">;

/** 不撞已有文件名（不分大小写）的名字：`notes.md` → `notes-2.md` …。 */
function freeFileName(wanted: string, taken: readonly SkillReference[]): string {
  const names = new Set(taken.map((reference) => reference.path.toLowerCase()));
  const dot = wanted.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [wanted.slice(0, dot), wanted.slice(dot)] : [wanted, ""];
  let candidate = wanted;
  for (let index = 2; names.has(skillReferencePath(candidate).toLowerCase()); index += 1) {
    candidate = `${stem}-${String(index)}${extension}`;
  }
  return candidate;
}

function draftOf(skill: SkillDetail | null): SkillDraft {
  return skill === null
    ? EMPTY
    : {
        name: skill.name,
        title: skill.title ?? "",
        description: skill.description,
        body: skill.body,
        references: skill.references,
        requiredConnections: skill.requiredConnections,
      };
}

export function useSkillEditorForm({
  session,
  skill,
  onSaved,
}: {
  readonly session: OwnerSessionRef | null | undefined;
  /** null = 新建。 */
  readonly skill: SkillDetail | null;
  readonly onSaved: (saved: SkillDetail) => void;
}) {
  const initial = draftOf(skill);
  const [draft, setDraft] = useState<SkillDraft>(initial);
  const [attempted, setAttempted] = useState(false);
  const [changeNote, setChangeNote] = useState("");
  const create = useCreateBotSkill(session);
  const update = useUpdateBotSkill(session);
  const mutation = skill === null ? create : update;

  const validation = validateSkillDraft(draft);
  const serverError = mutation.error instanceof BotSkillError ? mutation.error : null;
  const serverIssues: readonly SkillDraftIssue[] = serverError?.issues ?? [];
  const issues: readonly SkillDraftIssue[] = attempted
    ? validation.ok
      ? serverIssues
      : validation.issues
    : [];
  const dirty =
    changeNote !== "" ||
    (["name", "title", "description", "body"] as const).some(
      (field) => initial[field] !== draft[field],
    ) ||
    JSON.stringify(initial.references) !== JSON.stringify(draft.references) ||
    JSON.stringify(initial.requiredConnections) !== JSON.stringify(draft.requiredConnections);

  const setField = (field: TextField, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };

  /** 需要的连接（§6.1）：只改草稿，随保存出新版本。 */
  const setRequiredConnections = (next: SkillRequiredConnection[]) => {
    setDraft((current) => ({ ...current, requiredConnections: next }));
  };

  const setReferences = (update: (current: readonly SkillReference[]) => SkillReference[]) => {
    setDraft((current) => ({ ...current, references: update(current.references) }));
  };

  const references = {
    /** 新建空白 Markdown 文件。 */
    add: () =>
      setReferences((current) => [
        ...current,
        { path: skillReferencePath(freeFileName("notes.md", current)), content: "" },
      ]),
    /** 加入本地读好的文本文件（壳负责读）：同名的自动加后缀；不合规的（扩展名 / 过大）由校验逐个标出。 */
    upload: (read: readonly { readonly name: string; readonly content: string }[]) => {
      setReferences((current) =>
        read.reduce<SkillReference[]>(
          (next, file) => [
            ...next,
            { path: skillReferencePath(freeFileName(file.name, next)), content: file.content },
          ],
          [...current],
        ),
      );
    },
    rename: (index: number, fileName: string) =>
      setReferences((current) =>
        current.map((reference, at) =>
          at === index ? { ...reference, path: skillReferencePath(fileName) } : reference,
        ),
      ),
    edit: (index: number, content: string) =>
      setReferences((current) =>
        current.map((reference, at) => (at === index ? { ...reference, content } : reference)),
      ),
    remove: (index: number) => setReferences((current) => current.filter((_, at) => at !== index)),
  };

  const changeNoteTooLong = skillTextLength(changeNote) > SKILL_CHANGE_NOTE_MAX_CHARS;

  const submit = () => {
    setAttempted(true);
    if (!validation.ok || mutation.isPending || changeNoteTooLong) return;
    if (skill === null) {
      create.mutate({ draft: validation.draft, changeNote }, { onSuccess: onSaved });
    } else {
      update.mutate(
        {
          skillId: skill.skillId,
          draft: validation.draft,
          baseVersion: skill.currentVersion,
          changeNote,
        },
        { onSuccess: onSaved },
      );
    }
  };

  return {
    draft,
    setField,
    setRequiredConnections,
    issues,
    references,
    bodyOverSoftLimit: validation.ok && validation.bodyOverSoftLimit,
    oversizedReferences: validation.ok ? validation.oversizedReferences : [],
    changeNote,
    setChangeNote,
    changeNoteTooLong,
    dirty,
    saving: mutation.isPending,
    failure: serverError?.failure ?? (mutation.error === null ? null : "unknown"),
    /** 写入失败（含配额四项）的完整错误；null = 没失败 / 非 BotSkillError。 */
    error: serverError,
    /** `baseVersion` 过期时服务端的当前版本（字段 diff 用）；null = 没冲突。 */
    conflict: serverError?.failure === "skill_changed" ? serverError.current : null,
    submit,
  };
}
