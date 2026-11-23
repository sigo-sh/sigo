// Skill 编辑器的文本字段（SIGLA-2495）：标题 / 名字 / 描述 / 正文 + 字数与软上限提示 + 字段级错误（与服务端同一份 `validateSkillDraft`）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { SkillDraftField } from "@sigla/skills";
import {
  SKILL_BODY_MAX_CHARS,
  SKILL_DESCRIPTION_MAX_CHARS,
  SKILL_TITLE_MAX_CHARS,
} from "@sigla/skills/shell";

import { Field, FieldError, TextareaField } from "../../../ui";
import { SKILL_ISSUE_COPY } from "./skillCopy";
import { useSkillCounter, type SkillEditorFormState } from "./skillEditorForm";

export function SkillEditorFields({ form }: { readonly form: SkillEditorFormState }) {
  const { t, i18n } = useLingui();
  const counter = useSkillCounter();
  const issueOf = (field: SkillDraftField) => {
    const issue = form.issues.find((item) => item.field === field);
    return issue === undefined ? null : i18n._(SKILL_ISSUE_COPY[issue.code]);
  };
  const titleIssue = issueOf("title");
  const nameIssue = issueOf("name");
  const descriptionIssue = issueOf("description");
  const bodyIssue = issueOf("body");
  return (
    <View className="gap-3" testID="bot-skill-editor">
      <Field
        testID="bot-skill-title"
        label={t`Title`}
        mono={false}
        value={form.draft.title}
        onChangeText={(value) => form.setField("title", value)}
      />
      <Text className="px-1 text-label text-text-3">
        {`${t`Optional. Shown in your library and in “Used skills”.`} ${counter(form.draft.title, SKILL_TITLE_MAX_CHARS)}`}
      </Text>
      {titleIssue !== null && <FieldError>{titleIssue}</FieldError>}
      <Field
        testID="bot-skill-name"
        label={t`Name`}
        mono={false}
        autoCapitalize="none"
        autoCorrect={false}
        value={form.draft.name}
        onChangeText={(value) => form.setField("name", value)}
      />
      <Text className="px-1 text-label text-text-3">
        {t`What your bots call it, like morning-brief.`}
      </Text>
      {nameIssue !== null && <FieldError>{nameIssue}</FieldError>}
      <TextareaField
        testID="bot-skill-description"
        label={t`Description`}
        placeholder={t`What it does and when to use it. Your bots decide from this whether to read the skill.`}
        value={form.draft.description}
        onChangeText={(value) => form.setField("description", value)}
      />
      <Text className="px-1 text-label text-text-3">
        {counter(form.draft.description, SKILL_DESCRIPTION_MAX_CHARS)}
      </Text>
      {descriptionIssue !== null && <FieldError>{descriptionIssue}</FieldError>}
      <TextareaField
        testID="bot-skill-body"
        label={t`Instructions`}
        placeholder={t`Markdown. The steps, rules and output format your bot should follow.`}
        value={form.draft.body}
        onChangeText={(value) => form.setField("body", value)}
      />
      <Text className="px-1 text-label text-text-3">
        {`${counter(form.draft.body, SKILL_BODY_MAX_CHARS)}${
          form.bodyOverSoftLimit
            ? ` · ${t`Long instructions cost more each time a bot reads them. Consider splitting.`}`
            : ""
        }`}
      </Text>
      {bodyIssue !== null && <FieldError>{bodyIssue}</FieldError>}
    </View>
  );
}
