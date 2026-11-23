// Reset wallet（SIGLA-1531 / ADR-0181 决策 3）—— 回到首次使用的唯一出口。版式照设计稿 `screen-reset-wallet.jsx`：
// 逐项列出本机每个钱包 / 账户的可找回性（未备份可就地备份、导入私钥可就地导出）→ 勾选知情 → 一次 user presence →
// 清空本机全部钱包、账户与账户级设置。**云备份不删、不在链上撤销 agent。**
// - 编排归账户切换命令 `resetLocalWallets`（过闸 → wallet 一次认证清金库 → 全部账户整批本机遗忘）；本页只呈现与调用。
// - 勾选文案分流：有「重置后永久丢失」的项 ⇒ 点名「未备份的钱包将永久丢失」；全已落纸 / 云 ⇒ 普通知情。
// - 用户在系统认证面上取消 ⇒ 什么都没变，回到清单；成功 ⇒ 弹回根并主动拉起首次使用 sheet。
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { AccountSwitchError, classifyWalletError } from "@sigla/account/shell";
import { localWalletViewsOf } from "@sigla/wallet/shell";

import { accountSwitcher, useAccountSwitchGate } from "../../../../platform/auth/accountSwitch";
import { useSavedAccounts } from "../../../../platform/auth/useActiveSavedAccount";
import { notify } from "../../../../platform/feedback/feedback";
import { useLocalWallets } from "../../../../platform/key-vault/localWallets";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { useAccountGate } from "../../../../platform/trading-write-intent/accountGate";
import {
  BottomActionBar,
  Button,
  Card,
  Checkbox,
  Header,
  Icon,
  LoadingPanel,
  Screen,
  Spinner,
  Tag,
} from "../../../../ui";
import { useReportAccountSwitchRejection } from "../../../portfolio/useReportAccountSwitchRejection";
import { useAccountDisplayName } from "../useAccountDisplayName";
import { ResetItemRow } from "./ResetItemRow";
import { buildResetItems, countResetRisks } from "./resetWalletItems";

export function ResetWalletScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const { requestLogin } = useAccountGate();
  const colors = useThemeColors();
  const { accounts } = useSavedAccounts();
  const wallets = localWalletViewsOf(useLocalWallets());
  const gate = useAccountSwitchGate();
  const displayNameOf = useAccountDisplayName();
  const reportGateRejection = useReportAccountSwitchRejection();
  const [acknowledged, setAcknowledged] = useState(false);
  const [resetting, setResetting] = useState(false);

  const header = <Header title={t`Reset wallet`} />;

  if (resetting) {
    return (
      <Screen
        surface="grouped"
        testID="reset-wallet-resetting"
        className="items-center justify-center gap-4"
      >
        <Spinner />
        <Text className="text-title font-bold text-foreground">{t`Resetting`}</Text>
      </Screen>
    );
  }
  if (wallets === undefined) {
    return (
      <Screen surface="grouped">
        {header}
        <LoadingPanel fill />
      </Screen>
    );
  }

  const items = buildResetItems({ accounts, wallets, displayNameOf });
  const risks = countResetRisks(items);
  const blocked = gate.kind === "blocked";

  // 清空后回到首次使用：弹回根（读身份随之落为未登录）并拉起首次使用 sheet。登录 sheet 归壳根的写意图门宿主，
  // 本屏随弹栈卸载不影响它；原生 sheet 呈现在最上层视图控制器，不必猜弹栈动画何时走完（ADR-0233 不用定时器）。
  const backToFirstUse = () => {
    router.dismissAll();
    void requestLogin();
  };

  const reset = () => {
    if (!acknowledged || blocked) return;
    setResetting(true);
    accountSwitcher
      .resetLocalWallets({ stopChaseSessions: gate.kind === "confirmStopChase" })
      .then(backToFirstUse)
      .catch((error: unknown) => {
        // 钱包与账户已清空，只是个别账户的本机清理没做干净：照常回到首次使用并说明。
        if (error instanceof AggregateError) {
          notify(t`Wallet reset, but some data on this device couldn’t be cleared.`, "error");
          backToFirstUse();
          return;
        }
        setResetting(false);
        // 用户在系统认证面上取消：什么都没变，回到清单，不打扰。
        if (classifyWalletError(error) === "userRejected") return;
        if (error instanceof AccountSwitchError) reportGateRejection(error);
        else notify(t`Couldn’t reset the wallet. Try again.`, "error");
      });
  };

  return (
    <Screen surface="grouped">
      {header}
      <ScrollView className="flex-1" contentContainerClassName="px-gutter pb-6 pt-4">
        <Text className="font-normal mb-4 text-body leading-[21px] text-muted-foreground">
          {t`This removes every wallet, account and setting from this device. Your funds stay on-chain; you can get them back with your recovery phrases, private keys or cloud backups.`}
        </Text>

        <Card pad="row" className="mb-5 flex-row gap-2.5">
          <Icon name="cloud-outline" size={16} color={colors.long} style={{ marginTop: 1 }} />
          <Text className="font-normal flex-1 text-body leading-[19px] text-foreground">
            {t`Your cloud backups are not deleted. You can restore from them after reset.`}
          </Text>
        </Card>

        <View className="mb-1 flex-row items-center justify-between">
          <Text className="text-body font-semibold text-muted-foreground">{t`On this device`}</Text>
          {risks > 0 && (
            <Tag tone="warning">
              <Plural value={risks} other="# not backed up" />
            </Tag>
          )}
        </View>
        <View testID="reset-wallet-items">
          {items.map((item, index) => (
            <ResetItemRow key={item.id} item={item} last={index === items.length - 1} />
          ))}
        </View>

        {gate.kind === "confirmStopChase" && (
          <Text
            testID="reset-wallet-chase-notice"
            className="font-normal mt-4 text-body leading-[19px] text-warning"
          >
            <Plural
              value={gate.chaseCount}
              one="This also stops # running Chase order on this device."
              other="This also stops # running Chase orders on this device."
            />
          </Text>
        )}
        {blocked && (
          <Text
            testID="reset-wallet-blocked"
            accessibilityRole="alert"
            className="font-normal mt-4 text-body leading-[19px] text-warning"
          >
            {t`An order or other action is still being submitted. Reset once it finishes.`}
          </Text>
        )}

        <Pressable
          testID="reset-wallet-ack"
          accessibilityRole="checkbox"
          accessibilityState={{ checked: acknowledged }}
          onPress={() => setAcknowledged(!acknowledged)}
          className="mt-5 flex-row items-start gap-2.5"
        >
          <View className="pt-0.5">
            <Checkbox checked={acknowledged} />
          </View>
          <Text className="font-normal flex-1 text-body leading-5 text-foreground">
            {risks > 0
              ? t`I understand that wallets I haven’t backed up will be lost for good.`
              : t`I’ve saved my recovery phrases and keys. I’m ready to reset.`}
          </Text>
        </Pressable>
      </ScrollView>
      <BottomActionBar variant="stack">
        <Button
          testID="reset-wallet-confirm"
          variant="destructive"
          size="large"
          full
          disabled={!acknowledged || blocked}
          onPress={reset}
        >
          {t`Reset wallet`}
        </Button>
      </BottomActionBar>
    </Screen>
  );
}
