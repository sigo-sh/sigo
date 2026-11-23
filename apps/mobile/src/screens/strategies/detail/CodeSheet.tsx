// 代码 sheet（SIGLA-1883，钉稿 `mobile-strategy-sheet-code` @1794276884-2826）：普通用户不读代码，策略页不展示代码，右上角 ⋯ →
// View code 拉起，由策略页持有（ADR-0233）。
// view：最新版本的源码只读（行号、横滑），顶栏下一行右侧「Edit」按钮。edit：改源码，Save = 存成新版本（版本不可改），✕ 放弃改动回到
// view。invalid：保存时静态校验不过——什么都没存，一次列出全部问题并标出所在行，可「Fix with AI」（回到创建它的 Bot 对话）或
//「Keep editing」。其它失败留在 sheet 里提示重试。2026-11-18 策略 UI 评审第 3 批：sheet 里不放 ⓘ——「存成新版本」写在编辑态顶部一行，
// 校验规则写成编辑框下一行小字。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import {
  useSaveStrategyVersion,
  type ScriptIssue,
  type StrategyOwnerSession,
  type StrategyVersionSummary,
} from "@sigla/strategy";
import { readStrategyError } from "@sigla/strategy/shell";

import {
  Button,
  Callout,
  Card,
  Input,
  Sheet,
  SheetHeader,
  SheetScrollView,
  type SubjectSheet,
} from "../../../ui";
import { CodeView } from "../DetailSections";

export interface CodeSheetSubject {
  readonly scriptId: string;
  /** 正在改的版本（最新版本）。 */
  readonly version: StrategyVersionSummary;
  readonly source: string;
  /** 规则策略（有结构化定义）：代码由规则生成、只读（2026-11-23 策略稿裁决 #2）。 */
  readonly rulesBased: boolean;
}

/** 结局：存成了新版本 / 校验不过、去找 AI 改。 */
export type CodeSheetExit = "saved" | "fix-with-ai";

export function CodeSheet({
  sheet,
  session,
}: {
  readonly sheet: SubjectSheet<CodeSheetSubject, CodeSheetExit>;
  readonly session: StrategyOwnerSession;
}) {
  return (
    <Sheet controller={sheet.controller} size="large" testID="code-native-sheet">
      {sheet.subject !== null && (
        <CodeSheetBody
          subject={sheet.subject}
          session={session}
          onExit={(exit) => sheet.controller.confirm(exit)}
        />
      )}
    </Sheet>
  );
}

function CodeSheetBody({
  subject,
  session,
  onExit,
}: {
  readonly subject: CodeSheetSubject;
  readonly session: StrategyOwnerSession;
  readonly onExit: (exit: CodeSheetExit) => void;
}) {
  const { t, i18n } = useLingui();
  const [editing, setEditing] = useState(false);
  if (editing && !subject.rulesBased) {
    return (
      <CodeEditForm
        subject={subject}
        session={session}
        onExit={onExit}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return (
    <View className="flex-1">
      <SheetHeader
        title={i18n._(msg({ message: `Code · v${ph({ number: subject.version.number })}` }))}
      />
      <SheetScrollView
        contentContainerClassName="gap-[10px] px-gutter pb-10 pt-[8px]"
        showsVerticalScrollIndicator={false}
      >
        {subject.rulesBased ? (
          // 规则策略改代码会悄悄降成纯代码版本（spec §14.10 要用户明确要求），这里只读；
          // TODO(SIG-212): mobile 规则编辑器上线后在这一行右侧接「Edit rules」
          <Text className="px-[4px] text-label text-text-3" testID="code-sheet-rules-note">
            {t`Generated from your rules`}
          </Text>
        ) : (
          <View className="flex-row justify-end px-[4px]">
            <Button
              variant="secondary"
              size="small"
              leftIcon="pencil"
              accessibilityLabel={t`Edit code`}
              onPress={() => setEditing(true)}
              testID="code-sheet-edit"
            >
              {t`Edit`}
            </Button>
          </View>
        )}
        <CodeView source={subject.source} />
      </SheetScrollView>
    </View>
  );
}

function CodeEditForm({
  subject,
  session,
  onExit,
  onCancel,
}: {
  readonly subject: CodeSheetSubject;
  readonly session: StrategyOwnerSession;
  readonly onExit: (exit: CodeSheetExit) => void;
  /** 放弃改动，回到只读。 */
  readonly onCancel: () => void;
}) {
  const { t, i18n } = useLingui();
  const save = useSaveStrategyVersion(session);
  const [draft, setDraft] = useState(subject.source);
  /** 保存时校验不过的问题；null = 在编辑。 */
  const [issues, setIssues] = useState<readonly ScriptIssue[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const unchanged = draft === subject.source || draft.trim() === "";

  const submit = () => {
    if (unchanged || issues !== null) return;
    setFailure(null);
    void save
      .mutateAsync({ scriptId: subject.scriptId, input: { source: draft } })
      .then(() => onExit("saved"))
      .catch((error: unknown) => {
        const { code, issues: found } = readStrategyError(error);
        if (code === "INVALID_SCRIPT" && found.length > 0) {
          setIssues(found);
        } else {
          setFailure(t`Couldn’t save. Please try again.`);
        }
      });
  };
  return (
    <View className="flex-1">
      <SheetHeader
        title={t`Edit code`}
        cancel={{ label: t`Cancel`, onPress: onCancel, testID: "code-edit-cancel" }}
        done={{ label: t`Save as a new version`, onPress: submit, testID: "code-edit-save" }}
        doneDisabled={unchanged || issues !== null || save.isPending}
      />
      <SheetScrollView
        contentContainerClassName="gap-[12px] px-gutter pb-10 pt-[8px]"
        showsVerticalScrollIndicator={false}
      >
        {issues === null ? (
          <>
            <Text className="px-[4px] text-label text-muted-foreground">
              {i18n._(
                msg({
                  message: `Editing v${ph({ number: subject.version.number })} · saves as v${ph({ next: subject.version.number + 1 })}`,
                }),
              )}
            </Text>
            {failure === null ? null : (
              <Callout tone="short" testID="code-edit-failure">
                {failure}
              </Callout>
            )}
            <Card pad="none" className="overflow-hidden">
              <Input
                accessibilityLabel={t`Strategy code`}
                value={draft}
                onChangeText={setDraft}
                editable={!save.isPending}
                multiline
                scrollEnabled={false}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                spellCheck={false}
                textAlignVertical="top"
                testID="code-edit-input"
                className="min-h-[420px] px-[14px] py-[12px] font-mono text-label text-foreground"
              />
            </Card>
            <Text className="px-[4px] text-label text-text-3">{t`No imports, network, Date or Math.random.`}</Text>
          </>
        ) : (
          <>
            <Callout
              tone="short"
              size="md"
              testID="code-edit-invalid"
              title={
                <Plural
                  value={issues.length}
                  one="Couldn’t save · # issue"
                  other="Couldn’t save · # issues"
                />
              }
            >
              {t`Nothing was saved. Fix the marked lines.`}
            </Callout>
            <View className="flex-row gap-[10px]">
              <View className="flex-1">
                <Button
                  variant="secondary"
                  size="regular"
                  full
                  leftIcon="sparkles-outline"
                  onPress={() => onExit("fix-with-ai")}
                  testID="code-edit-fix-with-ai"
                >
                  {t`Fix with AI`}
                </Button>
              </View>
              <View className="flex-1">
                <Button
                  variant="secondary"
                  size="regular"
                  full
                  leftIcon="pencil"
                  onPress={() => setIssues(null)}
                  testID="code-edit-keep-editing"
                >
                  {t`Keep editing`}
                </Button>
              </View>
            </View>
            <CodeView source={draft} issues={issues} testID="code-edit-issues" />
          </>
        )}
      </SheetScrollView>
    </View>
  );
}
