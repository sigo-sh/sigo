// 重置钱包页的一行：状态图标 + 名字 + 可找回性说明 + 就地补救按钮（未备份的钱包「Back up」）。
import { Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, Icon, type IconName } from "../../../../ui";
import { useRecoveryPhraseName } from "../../../wallet/recoveryPhraseName";
import type { ResetItem, ResetItemKind, ResetItemState } from "./resetWalletItems";

export function ResetItemRow({ item, last }: { readonly item: ResetItem; readonly last: boolean }) {
  const { t } = useLingui();
  const phraseName = useRecoveryPhraseName();
  const router = useRouter();
  const colors = useThemeColors();

  const icon: { name: IconName; color: string } = {
    cloud: { name: "checkmark-circle" as const, color: colors.long },
    manual: { name: "checkmark-circle" as const, color: colors.long },
    risk: { name: "alert-circle" as const, color: colors.warning },
  }[item.state];

  const act = () => {
    if (item.vaultId === undefined) return;
    if (item.action === "backUp") {
      router.push({
        pathname: "/wallet/backup",
        params: { vaultId: item.vaultId, returnTo: "previous" },
      });
    }
  };

  return (
    <View
      testID={`reset-item-${item.id}`}
      className={`min-h-[56px] flex-row items-center gap-3 ${last ? "" : "border-hair border-b"}`}
    >
      <Icon name={icon.name} size={16} color={icon.color} />
      <View className="flex-1 py-2">
        <Text numberOfLines={1} className="text-body font-semibold text-foreground">
          {item.kind === "seedWallet" ? phraseName(item) : item.name}
        </Text>
        <Text
          className={`font-normal mt-0.5 text-label ${item.state === "risk" ? "text-warning" : "text-text-3"}`}
        >
          <ItemSub kind={item.kind} state={item.state} accountCount={item.accountCount} />
        </Text>
      </View>
      {item.action !== undefined && (
        <Button
          testID={`reset-item-action-${item.id}`}
          variant="secondary"
          size="regular"
          onPress={act}
          style={{ paddingHorizontal: 12 }}
        >
          {t`Back up`}
        </Button>
      )}
    </View>
  );
}

function ItemSub({
  kind,
  state,
  accountCount,
}: {
  readonly kind: ResetItemKind;
  readonly state: ResetItemState;
  readonly accountCount: number;
}) {
  const { t } = useLingui();
  if (kind === "seedWallet") {
    const status =
      state === "cloud"
        ? t`Backed up to the cloud`
        : state === "manual"
          ? t`Written down · no cloud backup`
          : t`Not backed up`;
    return (
      <>
        {status}
        {" · "}
        <Plural value={accountCount} _0="no accounts" one="# account" other="# accounts" />
      </>
    );
  }
  if (kind === "importedKey") {
    const status =
      state === "cloud"
        ? t`Backed up to the cloud`
        : state === "manual"
          ? t`Written down`
          : t`Not backed up`;
    return (
      <>
        {status}
        {" · "}
        {t`Private key`}
      </>
    );
  }
  return <>{t`Watch-only · add again anytime`}</>;
}
