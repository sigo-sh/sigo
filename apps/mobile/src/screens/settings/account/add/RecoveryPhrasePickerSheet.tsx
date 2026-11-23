// 新建账户页的「归属助记词」选择 sheet（SIGLA-1546，稿 `CreateAccountPage` 的 Recovery phrase sheet）：每粒助记词一行
// （助记词名 + 账户数，含隐藏），当前选中打勾。新建账户页持有控制器（ADR-0233）：选中 = confirmed(vaultId)，
// 关掉 = cancelled（原值不变）。
// 账户数要复数化，`ChoiceSheet` 的说明句只收字符串，故单列一件。
import { Text, useWindowDimensions, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";
import type { SeedWallet } from "@sigla/wallet";
import { localWalletViewsOf } from "@sigla/wallet/shell";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import {
  Card,
  Icon,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  type SheetController,
} from "../../../../ui";
import { useRecoveryPhraseName } from "../../../wallet/recoveryPhraseName";

export function RecoveryPhrasePickerSheet({
  controller,
  phrases,
  selected,
}: {
  readonly controller: SheetController<Address>;
  readonly phrases: readonly SeedWallet[];
  readonly selected: Address | undefined;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const phraseName = useRecoveryPhraseName();
  const views = localWalletViewsOf(phrases) ?? [];
  const colors = useThemeColors();

  return (
    <Sheet controller={controller} testID="new-account-phrase-picker">
      <View testID="new-account-phrase-sheet" accessibilityRole="radiogroup">
        <SheetHeader title={t`Recovery phrase`} />
        <SheetScrollView
          underHeader
          style={{ maxHeight: sheetBodyListMaxHeight(height) }}
          contentContainerClassName="gap-2 px-gutter pb-2 pt-1.5"
        >
          {views.map(({ wallet: phrase, defaultNumber }) => {
            const isSelected = phrase.vaultId === selected;
            const name = phraseName({ name: phrase.name, defaultNumber });
            return (
              <Card
                key={phrase.vaultId}
                testID={`new-account-phrase-${phrase.vaultId}`}
                accessibilityRole="radio"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={name}
                onPress={() => controller.confirm(phrase.vaultId)}
                selected={isSelected}
                pad="row"
                className="min-h-16 flex-row items-center gap-3"
              >
                <View className="min-w-0 flex-1">
                  <Text numberOfLines={1} className="text-title font-bold text-foreground">
                    {name}
                  </Text>
                  <Text className="font-normal mt-0.5 text-body text-text-3">
                    <Plural value={phrase.accounts.length} one="# account" other="# accounts" />
                  </Text>
                </View>
                {isSelected && <Icon name="checkmark" size={18} color={colors.foreground} />}
              </Card>
            );
          })}
        </SheetScrollView>
      </View>
    </Sheet>
  );
}
