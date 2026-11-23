// 策略页 ⋯ → Rename（2026-11-23 策略稿裁决 #5，稿 `mobile-strategy-sheet-rename`）：content 档 sheet，照同事 RenameConnectionForm——
// SheetHeader 标题 → 一句说明 → Name 字段 → 滚动区末尾 Save（名字不合规置灰）；保存失败行内 FieldError。滚动区按屏高 70% 封顶。
import { useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useRenameStrategy, type StrategyOwnerSession } from "@sigla/strategy";
import { isValidStrategyName, STRATEGY_NAME_MAX_LENGTH } from "@sigla/strategy/shell";

import {
  Button,
  Field,
  FieldError,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  type SubjectSheet,
} from "../../../ui";

export interface RenameStrategySubject {
  readonly scriptId: string;
  /** 打开时的名字：表单草稿的初值（sheet 每次呈现重挂 body，不跟着外面变）。 */
  readonly initialName: string;
}

export function RenameStrategySheet({
  sheet,
  session,
}: {
  readonly sheet: SubjectSheet<RenameStrategySubject, void>;
  readonly session: StrategyOwnerSession;
}) {
  return (
    <Sheet controller={sheet.controller} testID="strategy-rename-sheet">
      {sheet.subject !== null && (
        <RenameStrategyForm
          subject={sheet.subject}
          session={session}
          onDone={() => sheet.controller.confirm()}
        />
      )}
    </Sheet>
  );
}

function RenameStrategyForm({
  subject,
  session,
  onDone,
}: {
  readonly subject: RenameStrategySubject;
  readonly session: StrategyOwnerSession;
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const rename = useRenameStrategy(session);
  const [name, setName] = useState(subject.initialName);
  const valid = isValidStrategyName(name);

  const submit = () => {
    if (!valid || rename.isPending) return;
    rename.mutate({ scriptId: subject.scriptId, name: name.trim() }, { onSuccess: onDone });
  };

  return (
    <>
      <SheetHeader title={t`Rename strategy`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-3 px-gutter pb-[24px]"
      >
        <Text className="text-caption text-muted-foreground">
          {t`Only the name changes. Versions and deployments stay as they are.`}
        </Text>
        <Field
          testID="strategy-rename-name"
          label={t`Name`}
          mono={false}
          value={name}
          maxLength={STRATEGY_NAME_MAX_LENGTH}
          autoCorrect={false}
          onChangeText={setName}
        />
        {rename.isError ? (
          <FieldError>{t`Couldn’t rename the strategy. Please try again.`}</FieldError>
        ) : null}
        <View>
          <Button
            testID="strategy-rename-submit"
            disabled={!valid}
            loading={rename.isPending}
            onPress={submit}
          >
            {t`Save`}
          </Button>
        </View>
      </SheetScrollView>
    </>
  );
}
