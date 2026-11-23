// 匿名地址交易员页顶栏（稿 mobile-profile viewer=anonymous）：分享 + 更多；
// 本票更多只有 Copy trader link（Watch / Ask Bot 留给后续票）。本人形态标题同 `/users/<id>` 本人模式「My Profile」。
import { Pressable, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Header, Icon } from "../../../ui";
import { TraderMenu } from "./TraderMenu";
import { useTraderSharing } from "./useTraderSharing";

export function TraderHeader({
  address,
  isSelf,
}: {
  readonly address: Address;
  readonly isSelf: boolean;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const sharing = useTraderSharing(address);
  return (
    <Header
      title={isSelf ? t`My Profile` : t`Trader`}
      border={false}
      right={
        <View className="flex-row items-center">
          <Pressable
            testID="trader-share"
            accessibilityRole="button"
            accessibilityLabel={t`Share trader`}
            disabled={sharing.pending}
            onPress={() => {
              void sharing.share();
            }}
            className="h-9 w-9 items-center justify-center"
          >
            <Icon name="share-outline" size={20} color={colors.foreground} />
          </Pressable>
          <TraderMenu address={address} />
        </View>
      }
    />
  );
}
