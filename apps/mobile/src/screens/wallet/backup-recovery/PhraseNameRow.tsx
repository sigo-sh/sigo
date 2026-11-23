// 助记词详情的改名行（稿 `PhraseDetailScreen` 头部铅笔 → Rename）：就地输入，
// 失焦 / 回车即经 wallet 命令 `renameWallet` 落盘；空 / 未改 ⇒ 不提交。默认名「Recovery phrase N」按 locale 显示，编辑框里给本地化后的样子。
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, type TextInputInstance } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";
import { WALLET_NAME_MAX_LENGTH } from "@sigla/wallet/shell";

import { notify } from "../../../platform/feedback/feedback";
import { localWalletCommands } from "../../../platform/key-vault/localWallets";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, Input, SettingsGroup, SettingsRow } from "../../../ui";

export function PhraseNameRow({
  vaultId,
  displayName,
}: {
  readonly vaultId: Address;
  /** 当前显示名（默认名已本地化）。 */
  readonly displayName: string;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [draft, setDraft] = useState<string | undefined>(undefined);

  const commit = () => {
    if (draft === undefined) return;
    const next = draft.trim();
    setDraft(undefined);
    if (next === "" || next === displayName) return;
    localWalletCommands
      .renameWallet(vaultId, next)
      .then((result) => {
        if (!result.ok) notify(t`Couldn’t rename the recovery phrase. Try again.`, "error");
      })
      .catch(() => notify(t`Couldn’t rename the recovery phrase. Try again.`, "error"));
  };

  return (
    <SettingsGroup>
      <SettingsRow
        testID="phrase-detail-rename"
        label={t`Name`}
        control={
          draft === undefined ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t`Rename recovery phrase`}
              onPress={() => setDraft(displayName)}
              className="min-w-0 shrink flex-row items-center gap-1.5"
            >
              <Text
                testID="phrase-detail-name"
                numberOfLines={1}
                className="shrink text-body text-text-3"
              >
                {displayName}
              </Text>
              <Icon name="pencil" size={15} color={colors.text3} />
            </Pressable>
          ) : (
            <NameInput value={draft} onChangeText={setDraft} onCommit={commit} />
          )
        }
      />
    </SettingsGroup>
  );
}

/** 只在用户点了名字之后挂载，挂载即聚焦（用户刚表达了编辑意图）。 */
function NameInput({
  value,
  onChangeText,
  onCommit,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onCommit: () => void;
}) {
  const { t } = useLingui();
  const walletNameMaxLength = WALLET_NAME_MAX_LENGTH;
  const inputRef = useRef<TextInputInstance>(null);

  // 聚焦原生输入框 = 同步外部系统（键盘），挂载一次。
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <Input
      testID="phrase-detail-name-input"
      inputRef={inputRef}
      accessibilityLabel={t`Recovery phrase name`}
      value={value}
      onChangeText={onChangeText}
      maxLength={walletNameMaxLength}
      autoCorrect={false}
      returnKeyType="done"
      // 回车只收起键盘，提交统一走失焦——两处都提交会对同一份草稿发两次改名
      onSubmitEditing={() => inputRef.current?.blur()}
      onBlur={onCommit}
      className="w-[200px] rounded-md bg-fill-2 px-3 py-1.5 text-right text-body text-foreground"
    />
  );
}
