// 匿名地址交易员页右上「更多」：本票只有 Copy trader link（Watch / Ask Bot 留给后续票）。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { ActionMenu, Icon } from "../../../ui";
import { useTraderSharing } from "./useTraderSharing";

export function TraderMenu({ address }: { readonly address: Address }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const sharing = useTraderSharing(address);
  return (
    <ActionMenu
      title={t`More`}
      testID="trader-more"
      accessibilityLabel={t`More`}
      actions={[{ key: "copy", label: t`Copy trader link`, systemImage: "doc.on.doc" }]}
      onAction={(key) => {
        if (key === "copy") void sharing.copy();
      }}
    >
      <View className="h-9 w-9 items-center justify-center">
        <Icon name="ellipsis-horizontal" size={20} color={colors.foreground} />
      </View>
    </ActionMenu>
  );
}
