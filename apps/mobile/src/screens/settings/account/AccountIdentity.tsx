// 账户详情的身份块（SIGLA-1439）：Blockie + 显示名 + 就地改本机昵称。
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View, type TextInputInstance } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { SavedAccount } from "@sigla/account";
import { SAVED_ACCOUNT_RULES } from "@sigla/account/shell";
import type { Address } from "@sigla/shared-kernel";

import { activeAccountStore } from "../../../platform/auth/activeAccountStore";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Blockie, Icon, Input } from "../../../ui";

/**
 * identity：Blockie + 显示名（昵称 → 默认名）。点名字就地改昵称（照稿：铅笔提示 + 原位输入框），
 * 失焦 / 回车即存进[已保存账户]元数据——切换 sheet 的列表与本屏头部读同一份，自然同步。
 * 清空 = 去掉昵称、回落默认名（框里留空，placeholder 即默认名）。条目缺席（瞬态）时只读。
 */
export function AccountIdentity({
  address,
  account,
  displayName,
  defaultName,
}: {
  readonly address: Address;
  readonly account: SavedAccount | undefined;
  /** 当前显示名（含昵称，`deriveWalletDisplayName` 单点派生）。 */
  readonly displayName: string;
  /** 不含昵称的默认显示名：编辑框 placeholder，即清空后回落的样子。 */
  readonly defaultName: string;
}) {
  const colors = useThemeColors();
  const { i18n, t } = useLingui();
  const [draft, setDraft] = useState<string | undefined>(undefined);

  const commit = () => {
    if (draft === undefined) return;
    if (account !== undefined) activeAccountStore.rename(account.address, draft);
    setDraft(undefined);
  };

  return (
    <View className="items-center pb-[22px] pt-3.5">
      <Blockie address={address} size={92} />
      <View className="mt-4 max-w-full flex-row items-center">
        {draft === undefined ? (
          <Pressable
            testID="account-detail-rename"
            accessibilityRole="button"
            accessibilityLabel={i18n._(
              msg({
                message: `Rename ${ph({ name: displayName })}`,
                comment:
                  "Screen reader label of the tappable account name on Account details; tapping edits the local nickname.",
              }),
            )}
            disabled={account === undefined}
            onPress={() => setDraft(account?.nickname ?? "")}
            className="min-w-0 flex-row items-center gap-2"
          >
            <Text
              numberOfLines={1}
              className="shrink text-headline font-extrabold tracking-tight text-foreground"
            >
              {displayName}
            </Text>
            {account !== undefined && (
              <Icon name="pencil" size={14} color={colors.mutedForeground} />
            )}
          </Pressable>
        ) : (
          <NicknameInput
            value={draft}
            placeholder={defaultName}
            onChangeText={setDraft}
            onCommit={commit}
          />
        )}
      </View>
    </View>
  );
}

/** 昵称输入框：只在用户点了名字之后挂载，挂载即聚焦（用户刚表达了编辑意图，不是进屏抢焦点）。 */
function NicknameInput({
  value,
  placeholder,
  onChangeText,
  onCommit,
}: {
  readonly value: string;
  readonly placeholder: string;
  readonly onChangeText: (text: string) => void;
  readonly onCommit: () => void;
}) {
  const { t } = useLingui();
  const { nicknameMaxLength } = SAVED_ACCOUNT_RULES;
  const inputRef = useRef<TextInputInstance>(null);

  // 聚焦原生输入框 = 同步外部系统（键盘），挂载一次。
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <Input
      testID="account-detail-nickname-input"
      inputRef={inputRef}
      accessibilityLabel={t({
        message: "Account nickname",
        comment:
          "Screen reader label of the nickname input on Account details. The nickname is stored only on this device.",
      })}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      maxLength={nicknameMaxLength}
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="done"
      onSubmitEditing={onCommit}
      onBlur={onCommit}
      className="w-[280px] max-w-full rounded-md bg-fill-2 px-3 py-1.5 text-center text-headline font-bold text-foreground"
    />
  );
}
