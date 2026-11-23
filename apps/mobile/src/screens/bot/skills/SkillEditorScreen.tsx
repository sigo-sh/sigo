// Skill 全屏编辑（SIGLA-2495，ADR-0307 §11）——push 屏 `/bot-skill-edit`（无 `skill` 参数 = 新建；有 = 编辑，带 baseVersion 保存出新版本）。能改标题 / 名字 /
// 描述 / 正文 / 需要的连接 / Change note；**参考资料在 mobile 只读 + 删除**（新增 / 改名 / 改内容在 web 与桌面端；删除只改草稿，随保存出新版本）。
// 字段规则与服务端同一份 `validateSkillDraft`（即时校验，服务端复验为准）；保存冲突（别处已出新版本）显示字段 diff、丢掉草稿在新版本上重做；
// 离开未保存先确认（系统破坏性确认，`useSkillEditorLeaveGuard`）。正文只在内存里，不存草稿（§3.1）。保存键在导航栏右侧
// （`Header` 的 `rightLabel`，同群频道 / 群资料编辑屏）：正文是多行输入、回车只换行收不了键盘，吸底栏会被键盘盖住（SIGLA-2479 M1 实测）。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBotSkill, useSkillEditorForm, type SkillDetail } from "@sigla/skills";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { FormScrollView, Header, LoadingPanel, Screen, StatePanel } from "../../../ui";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { SkillEditorFields } from "./SkillEditorFields";
import {
  SkillChangeNoteField,
  SkillEditorOutcome,
  SkillReferencesGroup,
  SkillRequiredConnectionsGroup,
} from "./SkillEditorSections";
import { StateScroll } from "./SkillStateSections";
import { useSkillConnectorOptions } from "./useSkillConnectorOptions";
import { useSkillEditorLeaveGuard } from "./useSkillEditorLeaveGuard";

export function SkillEditorScreen() {
  const { skill: skillId } = useLocalSearchParams<{ skill?: string }>();
  const session = useBotOwnerSession();
  return (
    <Screen surface="grouped" testID="bot-skill-editor-screen">
      {skillId === undefined ? (
        <SkillEditor session={session} initialSkill={null} />
      ) : (
        <ExistingSkillEditor session={session} skillId={skillId} />
      )}
    </Screen>
  );
}

function ExistingSkillEditor({
  session,
  skillId,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skillId: string;
}) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const skill = useBotSkill(session, skillId, demand);
  // 冲突后丢掉草稿、以服务端当前版本重开编辑器：换 key 重挂
  const [generation, setGeneration] = useState(0);
  if (skill.data !== undefined) {
    return (
      <SkillEditor
        key={`${skill.data.skillId}#${String(generation)}`}
        session={session}
        initialSkill={skill.data}
        onRebase={() => setGeneration((current) => current + 1)}
      />
    );
  }
  return (
    <>
      <EditorHeader isNew={false} />
      <StateScroll>
        {skill.isError ? (
          <StatePanel
            testID="bot-skill-editor-error"
            message={t`Couldn’t load this skill. Check your connection and try again.`}
            onRetry={() => void skill.refetch()}
          />
        ) : (
          <LoadingPanel testID="bot-skill-editor-loading" />
        )}
      </StateScroll>
    </>
  );
}

function SkillEditor({
  session,
  initialSkill,
  onRebase,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  /** 编辑基线（初值与 baseVersion），只在挂载时取；null = 新建。 */
  readonly initialSkill: SkillDetail | null;
  readonly onRebase?: () => void;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  // 基线只取挂载那一刻：重拉到别处写的新版本时 baseVersion 不能悄悄前移，否则会覆盖别人的修改
  const [skill] = useState(initialSkill);
  const [saved, setSaved] = useState(false);
  const connectorOptions = useSkillConnectorOptions(session, demand);
  const form = useSkillEditorForm({
    session,
    skill,
    onSaved: () => {
      setSaved(true);
      router.back();
    },
  });
  useSkillEditorLeaveGuard(form.dirty && !saved);

  return (
    <>
      <EditorHeader
        isNew={skill === null}
        onSave={form.submit}
        saveLabel={skill === null ? t`Create` : t`Save`}
      />
      <FormScrollView
        className="flex-1"
        contentContainerClassName="gap-[20px] px-gutter pb-10 pt-[12px]"
      >
        <SkillEditorFields form={form} />
        <SkillReferencesGroup form={form} />
        <SkillRequiredConnectionsGroup form={form} options={connectorOptions} />
        <SkillChangeNoteField form={form} />
        <SkillEditorOutcome form={form} skill={skill} onRebase={onRebase} />
      </FormScrollView>
    </>
  );
}

/** 编辑屏导航栏：加载 / 出错时只有标题，编辑器就绪后右侧挂保存键。 */
function EditorHeader({
  isNew,
  onSave,
  saveLabel,
}: {
  readonly isNew: boolean;
  readonly onSave?: () => void;
  readonly saveLabel?: string;
}) {
  const { t } = useLingui();
  return (
    <Header
      title={isNew ? t`New skill` : t`Edit skill`}
      border={false}
      rightLabel={saveLabel}
      onRightLabelPress={onSave}
    />
  );
}
