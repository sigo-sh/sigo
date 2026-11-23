// 账户 sheet 的账户行（SIGLA-1527 / SIGLA-1546）：头像 + 名字（+ 来源标签）+ 短地址 + 当前勾；不显示余额（ADR-0181 不做）。
// 平铺列表（ADR-0182 决策 3）：每行一张卡，名字后标来源——导入私钥「Private key」，助记词派生不标。
// 点行切换（调用方裁决），行尾 ⋮ 进该账户的详情屏。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { SavedAccount } from "@sigla/account";
import { shortenAddress } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Blockie,
  Card,
  Icon,
  IconButton,
  Spinner,
  Tag,
  useLongPressCopyAddress,
} from "../../../ui";

export function AccountRow({
  account,
  displayName,
  isActive,
  isPending,
  isDisabled,
  onPress,
  onOpenDetails,
}: {
  readonly account: SavedAccount;
  readonly displayName: string;
  readonly isActive: boolean;
  readonly isPending: boolean;
  readonly isDisabled: boolean;
  readonly onPress: () => void;
  readonly onOpenDetails: () => void;
}) {
  const colors = useThemeColors();
  const { i18n, t } = useLingui();
  const longPressCopy = useLongPressCopyAddress(account.address);
  const sourceTag =
    account.source.kind === "importedKey"
      ? t({
          message: "Private key",
          comment: "Tag on an Accounts row: account added by importing a private key.",
        })
      : undefined;

  return (
    <Card
      testID={`accounts-row-${account.address}`}
      radius="xl"
      accessibilityLabel={i18n._(
        msg({
          message: `Switch to ${ph({ name: displayName })}`,
          comment: "Screen reader label of an account row on the Accounts screen.",
        }),
      )}
      accessibilityState={{ selected: isActive }}
      accessibilityHint={longPressCopy.accessibilityHint}
      disabled={isDisabled && !isPending}
      loading={isPending}
      onPress={onPress}
      onLongPress={longPressCopy.onLongPress}
      selected={isActive}
      pad="row"
      className="min-h-16 flex-row items-center gap-3"
    >
      <Blockie address={account.address} size={36} />
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center gap-1.5">
          <Text numberOfLines={1} className="shrink text-title font-bold text-foreground">
            {displayName}
          </Text>
          {sourceTag !== undefined && <Tag>{sourceTag}</Tag>}
          {isPending ? (
            <Spinner />
          ) : isActive ? (
            <Icon name="checkmark" size={15} color={colors.foreground} />
          ) : null}
        </View>
        <Text numberOfLines={1} className="mt-0.5 font-mono text-label text-text-3">
          {shortenAddress(account.address)}
        </Text>
      </View>
      <IconButton
        testID={`accounts-details-${account.address}`}
        name="ellipsis-vertical"
        size={32}
        tone="muted"
        accessibilityLabel={i18n._(
          msg({
            message: `Account details for ${ph({ name: displayName })}`,
            comment: "Screen reader label of the kebab button on an account row.",
          }),
        )}
        onPress={onOpenDetails}
      />
    </Card>
  );
}
