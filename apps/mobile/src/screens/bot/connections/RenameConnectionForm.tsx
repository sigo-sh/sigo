// 改连接别名（ADR-0295 §4，SIGLA-2393；对齐 web `RenameConnectionDialog`）：`[a-z0-9-]{1,32}`、同 connector 内唯一；改名会改系统提示，
// bot 从下一条消息起看到新名字。
import { useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useRenameConnection, type ConnectionView } from "@sigla/connectors";
import { CONNECTION_ALIAS_PATTERN, ConnectorsApiError } from "@sigla/connectors/shell";

import {
  Button,
  Field,
  FieldError,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
} from "../../../ui";

export function RenameConnectionForm({
  session,
  connection,
  onDone,
}: {
  session: BotOwnerSession | null | undefined;
  connection: ConnectionView;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const rename = useRenameConnection(session);
  const [alias, setAlias] = useState(connection.alias);
  const valid = CONNECTION_ALIAS_PATTERN.test(alias);
  const taken =
    rename.error instanceof ConnectorsApiError && rename.error.failure === "alias_taken";

  const submit = () => {
    if (!valid || rename.isPending) return;
    rename.mutate({ connectionId: connection.connectionId, alias }, { onSuccess: onDone });
  };

  return (
    <>
      <SheetHeader title={t`Rename this account`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-3 px-gutter pb-[24px]"
      >
        <Text className="text-caption text-muted-foreground">
          {t`Bots see the new name from their next message.`}
        </Text>
        <Field
          testID="bot-connection-rename-alias"
          label={t`Name`}
          mono={false}
          value={alias}
          maxLength={32}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setAlias}
        />
        {taken ? (
          <FieldError>{t`Another account already uses this name.`}</FieldError>
        ) : !valid ? (
          <FieldError>{t`Use 1–32 lowercase letters, numbers or dashes.`}</FieldError>
        ) : rename.isError ? (
          <FieldError>{t`Couldn’t rename the account. Please try again.`}</FieldError>
        ) : null}
        <View>
          <Button
            testID="bot-connection-rename-submit"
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
