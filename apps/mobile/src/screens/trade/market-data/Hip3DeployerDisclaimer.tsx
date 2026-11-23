// HIP-3 Deployer Disclaimer（SIGLA-1233）：perp 市场带 dex 前缀且本机尚未确认过时，盖住交易面的阻断式弹窗。
// 与 web 同一裁决（SIGLA-978）：无 X、系统返回键 / 点空白都关不掉，出口只有勾选后 Confirm，或「返回」主 DEX
// 默认市场。记忆全局一次（不按 dex），存 `expo-sqlite/kv-store`。
// 用 RN 原生 `Modal` 而非 bottom sheet：阻断式弹窗要求遮罩 / 下滑 / 返回键都关不掉，sheet 的下拉关闭是其本职交互。
import { useState } from "react";
import { Linking, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useHip3DisclaimerAcknowledgement, type PerpMarket } from "@sigla/perps";
import {
  DEFAULT_PERP_COIN,
  deployerDocsUrlOf,
  HL_TERMS_OF_USE_URL,
  selectPerpMarket,
} from "@sigla/perps/shell";

import { kvStore } from "../../../platform/storage/kvStore";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Card, Checkbox } from "../../../ui";

export function Hip3DeployerDisclaimer({ market }: { readonly market: PerpMarket }) {
  const isHip3 = !market.isMainDex && market.perpDex !== null;
  const { acknowledged, isReady, acknowledge } = useHip3DisclaimerAcknowledgement(isHip3, kvStore);
  if (!isHip3 || market.perpDex === null || !isReady || acknowledged) return null;
  return <DisclaimerModal dex={market.perpDex} onConfirm={acknowledge} />;
}

function DisclaimerModal({
  dex,
  onConfirm,
}: {
  readonly dex: string;
  readonly onConfirm: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [accepted, setAccepted] = useState(false);
  const deployerDocsUrl = deployerDocsUrlOf(dex);

  return (
    <Modal
      transparent
      animationType="fade"
      // 系统返回键不关：与 web 的 Esc 同口径。
      onRequestClose={() => undefined}
    >
      <View
        testID="hip3-deployer-disclaimer"
        accessibilityViewIsModal
        className="flex-1 justify-center px-6"
        style={{ backgroundColor: colors.scrim }}
      >
        <Card pad="xl" radius="sheet" style={{ maxHeight: "85%" }}>
          <Text className="text-title font-bold text-foreground">
            <Trans>HIP-3 Deployer Disclaimer</Trans>
          </Text>
          <ScrollView className="mt-3" contentContainerClassName="gap-3">
            <Text className="font-normal text-body leading-5 text-muted-foreground">
              <Trans>
                You are viewing markets deployed independently and permissionlessly by a third-party
                on Hyperliquid. These markets are surfaced based on onchain activity and are not
                reviewed, verified, or approved.
              </Trans>
            </Text>
            <Text className="font-normal text-body leading-5 text-muted-foreground">
              <Trans>
                Trading in these markets may involve elevated risk, including low liquidity, high
                volatility, incomplete documentation, and increased liquidation risk. You should
                carefully assess the risks and understand how each market works before proceeding.
                Refer to the deployer’s{" "}
                <Text
                  accessibilityRole="link"
                  className="text-foreground underline"
                  onPress={() => {
                    if (deployerDocsUrl !== undefined) void Linking.openURL(deployerDocsUrl);
                  }}
                >
                  documentation
                </Text>{" "}
                and the{" "}
                <Text
                  accessibilityRole="link"
                  className="text-foreground underline"
                  onPress={() => {
                    void Linking.openURL(HL_TERMS_OF_USE_URL);
                  }}
                >
                  Terms of Use
                </Text>{" "}
                for more information.
              </Trans>
            </Text>
            <Pressable
              testID="hip3-disclaimer-accept"
              accessibilityRole="checkbox"
              accessibilityState={{ checked: accepted }}
              onPress={() => setAccepted(!accepted)}
              className="flex-row items-start gap-2"
            >
              <View className="pt-0.5">
                <Checkbox checked={accepted} />
              </View>
              <Text className="font-normal min-w-0 flex-1 text-body leading-5 text-muted-foreground">
                <Trans>
                  You acknowledge that you have read and understood the above disclaimer and accept
                  the risks of interacting with permissionless markets deployed by this deployer.
                </Trans>
              </Text>
            </Pressable>
          </ScrollView>
          <View className="mt-5 flex-row gap-2.5">
            <Button
              testID="hip3-disclaimer-back"
              variant="secondary"
              size="large"
              full
              style={{ flex: 1 }}
              onPress={() => selectPerpMarket(DEFAULT_PERP_COIN)}
            >
              {t({ message: "Back", context: "deployer-disclaimer" })}
            </Button>
            <Button
              testID="hip3-disclaimer-confirm"
              variant="primary"
              size="large"
              full
              style={{ flex: 1 }}
              disabled={!accepted}
              onPress={onConfirm}
            >
              {t`Confirm`}
            </Button>
          </View>
        </Card>
      </View>
    </Modal>
  );
}
