// 断开一家服务商（稿 `mobile-bot-models-sheet-remove`）：说明断开的后果，确认才删。被槽引用时当场选替代，验活通过才一并换槽和删除；不留指向已删 key 的槽。
import { Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useCredentialDisconnect,
  useDeleteBotCredential,
  type BotCredential,
  type ModelSlots,
} from "@sigla/model-access";
import { credentialLabel } from "@sigla/model-access/shell";

import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  FieldError,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
} from "../../../ui";
import { useCredentialFailureMessage } from "./credentialCopy";
import { ModelChoiceGroups } from "./ModelChoiceGroups";

export function DisconnectProvider({
  session,
  credential,
  credentials,
  slots,
  byok,
  onRemoved,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly credential: BotCredential;
  readonly credentials: readonly BotCredential[];
  readonly slots: ModelSlots | null;
  /** 「Use your own API key」开关开着。 */
  readonly byok: boolean;
  readonly onRemoved: () => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const failureMessage = useCredentialFailureMessage();
  const remove = useDeleteBotCredential(session);
  const name = credentialLabel(credential);
  const flow = useCredentialDisconnect({ credential, credentials, slots, remove, onRemoved });
  const { removal, failure } = flow;

  const body = (): string => {
    switch (removal.kind) {
      case "last":
        // 开关关着时已经在用每日额度，不说「回到」
        return byok
          ? t`Bots go back to the daily usage limit. The key is deleted from Sigla, so you’d need to add it again.`
          : t`The key is deleted from Sigla, so you’d need to add it again.`;
      case "unused":
        return t`No model uses this key, so nothing changes for your bots. The key is deleted from Sigla.`;
      case "in_use":
        return removal.slots.length === 2
          ? t`Your chat and watch models use this key. Pick a replacement before you disconnect. The key is deleted from Sigla.`
          : removal.slots[0] === "chat"
            ? t`The chat model uses this key. Pick a replacement before you disconnect. The key is deleted from Sigla.`
            : t`The watch model uses this key. Pick a replacement before you disconnect. The key is deleted from Sigla.`;
    }
  };

  return (
    <View testID="bot-models-disconnect-sheet">
      <SheetHeader
        title={
          removal.kind === "last"
            ? t`Disconnect your last key?`
            : i18n._(msg({ message: `Disconnect ${ph({ name })}?` }))
        }
        close={!remove.isPending}
      />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[14px] px-gutter pb-[16px] pt-2"
      >
        <Text
          testID="bot-models-disconnect-body"
          className="px-gutter text-label text-muted-foreground"
        >
          {body()}
        </Text>
        {flow.needsReplacement && (
          <ModelChoiceGroups
            label={t`Replacement model`}
            groups={flow.groups}
            value={flow.replacement}
            disabled={remove.isPending}
            testIdPrefix="bot-models-replacement"
            onChoose={flow.pick}
          />
        )}
        {failure !== null && (
          <FieldError testID="bot-models-disconnect-error" className="px-gutter">
            {failureMessage(failure, flow.failureProvider)}
          </FieldError>
        )}
        <Button
          testID="bot-models-disconnect-confirm"
          variant="destructive"
          size="large"
          full
          loading={remove.isPending}
          disabled={!flow.canConfirm}
          onPress={() => void flow.disconnect()}
        >
          {t`Disconnect`}
        </Button>
      </SheetScrollView>
    </View>
  );
}
