// 电脑改名（SIGLA-2261，对齐 web `RenameNodeDialog`；SIGLA-2258，规格 §2 / §10.1，ADR-0261 §4）：三端可改，所有者内唯一。
// 重名不报错——服务端按接入时同一套规则自动加序号，回实际生效的名字；sheet 收起后详情随新名刷新。
import { useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useRenameDesktopNode, type DesktopNodeView } from "@sigla/execution-target";
import { DESKTOP_NODE_NAME_MAX } from "@sigla/execution-target/shell";

import {
  Button,
  Field,
  FieldError,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
} from "../../../ui";

export function RenameDesktopNodeForm({
  session,
  node,
  onDone,
}: {
  session: BotOwnerSession | null | undefined;
  node: DesktopNodeView;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const rename = useRenameDesktopNode(session);
  const [name, setName] = useState(node.name);
  const trimmed = name.trim();
  const valid = trimmed.length > 0 && trimmed.length <= DESKTOP_NODE_NAME_MAX;

  const submit = () => {
    if (!valid || rename.isPending) return;
    rename.mutate({ nodeId: node.nodeId, name: trimmed }, { onSuccess: onDone });
  };

  return (
    <>
      <SheetHeader title={t`Rename this computer`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-3 px-gutter pb-[24px]"
      >
        <Text className="text-caption text-muted-foreground">
          {t`Your bots use this name to pick the computer, and every card shows it.`}
        </Text>
        <Field
          testID="bot-computer-rename-name"
          label={t`Name`}
          mono={false}
          value={name}
          maxLength={DESKTOP_NODE_NAME_MAX}
          onChangeText={setName}
        />
        {rename.isError && (
          <FieldError>{t`Couldn’t rename the computer. Please try again.`}</FieldError>
        )}
        <View>
          <Button
            testID="bot-computer-rename-submit"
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
