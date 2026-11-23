// HIP-4 Deployer Disclaimer（SIGLA-978 的原生对偶）：当前 outcome 带 Venue（第三方 permissionless 部署）
// 且本机尚未确认过该 deployer 时，盖住交易面的阻断式弹窗。协议自发、无 venue 的 Recurring 不弹；
// 记忆按 deployer 各一次（SIGLA-2167：设计规格 §5），存 `expo-sqlite/kv-store`。
// 出口只有勾选后 Confirm，或「返回」主 DEX 默认市场。
// 外壳同 `Hip3DeployerDisclaimer`：RN 原生 `Modal`，无 X、系统返回键关不掉。
import { useState } from "react";
import { Linking, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { DEFAULT_PERP_COIN, HL_TERMS_OF_USE_URL } from "@sigla/perps/shell";

import { useTradeTargetSelection } from "../../../platform/market-picker/tradeTarget";
import { kvStore } from "../../../platform/storage/kvStore";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Card, Checkbox } from "../../../ui";

const HIP4_DISCLAIMER_STORAGE_KEY = "sigla.outcome.hip4-disclaimer-acknowledged.v1";

/**
 * 确认按 deployer 各记一次（SIGLA-2167）：键 = 基础键 + venue。
 * 旧版是全局一次（无 `:venue` 后缀），**不迁移**——本票要求「每个 deployer 首次进入弹一次」，
 * 旧的全局确认不能代表用户看过这个 deployer 的条款；每个 deployer 各重弹一次是预期行为。
 */
function acknowledgementStorageKey(venue: string): string {
  return `${HIP4_DISCLAIMER_STORAGE_KEY}:${venue}`;
}

/** 确认只是一项本机便利偏好；读失败按「未确认」，写失败仍保留 QueryClient 生命周期内的会话记忆。 */
function useHip4DisclaimerAcknowledgement(venue: string | undefined) {
  const queryClient = useQueryClient();
  const queryKey = ["outcome", "hip4-disclaimer-acknowledged", venue ?? ""] as const;
  const query = useQuery({
    queryKey,
    enabled: venue !== undefined,
    queryFn: async () => {
      if (venue === undefined) return false;
      try {
        return (await kvStore.getItem(acknowledgementStorageKey(venue))) === "true";
      } catch {
        return false;
      }
    },
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const acknowledge = (): void => {
    // 先取消在途读：冷启动慢读不能把用户刚确认的弹窗重新打开。
    void queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, true);
    if (venue !== undefined) {
      void kvStore.setItem(acknowledgementStorageKey(venue), "true").catch(() => undefined);
    }
  };
  return { acknowledged: query.data === true, isReady: query.data !== undefined, acknowledge };
}

export function Hip4DeployerDisclaimer({
  venue,
  onDecline,
}: {
  readonly venue: string | undefined;
  /** 「返回主 DEX」的离开动作；缺省 = 只切回默认永续市场（交易面内就地生效）。 */
  readonly onDecline?: () => void;
}) {
  const { acknowledged, isReady, acknowledge } = useHip4DisclaimerAcknowledgement(venue);
  if (venue === undefined || !isReady || acknowledged) return null;
  // 按 venue 重挂：换到另一个 deployer 时「已放弃」状态不沿用。
  return <DisclaimerModal key={venue} onConfirm={acknowledge} onDecline={onDecline} />;
}

function DisclaimerModal({
  onConfirm,
  onDecline,
}: {
  readonly onConfirm: () => void;
  readonly onDecline?: (() => void) | undefined;
}) {
  const tradeTarget = useTradeTargetSelection();
  const { t } = useLingui();
  const colors = useThemeColors();
  const [accepted, setAccepted] = useState(false);
  const [declined, setDeclined] = useState(false);
  // 「返回主 DEX」先收起弹窗再交给宿主导航：宿主要么就地换市场、要么离场，等它卸载才收会闪一下。
  if (declined) return null;

  return (
    <Modal transparent animationType="fade" onRequestClose={() => undefined}>
      <View
        testID="hip4-deployer-disclaimer"
        accessibilityViewIsModal
        className="flex-1 justify-center px-6"
        style={{ backgroundColor: colors.scrim }}
      >
        <Card pad="xl" radius="sheet" style={{ maxHeight: "85%" }}>
          <Text className="text-title font-bold text-foreground">
            <Trans>HIP-4 Deployer Disclaimer</Trans>
          </Text>
          <ScrollView className="mt-3" contentContainerClassName="gap-3">
            <Text className="font-normal text-body leading-5 text-muted-foreground">
              <Trans>
                You are viewing outcome markets deployed independently and permissionlessly by a
                third-party on Hyperliquid. These markets are surfaced based on onchain activity and
                are not reviewed, verified, or approved.
              </Trans>
            </Text>
            <Text className="font-normal text-body leading-5 text-muted-foreground">
              <Trans>
                Trading in these markets may involve elevated risk, including low liquidity, high
                volatility, incomplete documentation, imperfect settlement or resolution criteria,
                and outcome determination by a resolution source or oracle that may be delayed,
                disputed or incorrect. You should carefully assess the risks and understand how each
                market works before proceeding. Refer to the deployer’s documentation (as available)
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
              testID="hip4-disclaimer-accept"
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
              testID="hip4-disclaimer-back"
              variant="secondary"
              size="large"
              full
              style={{ flex: 1 }}
              onPress={() => {
                setDeclined(true);
                if (onDecline !== undefined) {
                  onDecline();
                  return;
                }
                tradeTarget.select({ kind: "perp", locator: DEFAULT_PERP_COIN });
              }}
            >
              {t({ message: "Back", context: "deployer-disclaimer" })}
            </Button>
            <Button
              testID="hip4-disclaimer-confirm"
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
