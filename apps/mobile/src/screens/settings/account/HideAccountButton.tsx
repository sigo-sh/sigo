// 账户详情「Hide account」（SIGLA-1547，ADR-0182 决策 4，稿 `screen-account-detail.jsx`）——只给助记词派生账户：
// 不进账户切换页，key / 备份 / 资金都不动；取消隐藏在助记词详情（随 Backup & recovery 中枢落地，SIGLA-1548）。
// 导入私钥账户走「删除钱包」。
//
// 确认原位展开（同 `SwitchToAccountButton`）：隐藏可撤回、不是销毁动作，
// 不值得再开一条居中确认 route。展开后由详情 ScrollView 滚到底，确认面落在可视区（SIGLA-1566）。
// 隐藏活跃账户 = 切到另一个账户：走切换命令的同一道前置闸（`hideGate`）——
// 在途写动作 ⇒ 置灰并说明；本机活跃 Chase ⇒ 文案说明将一并停止，确认即停。最后一个可见账户 ⇒ 禁用并提示先添加另一个账户。
import { useState } from "react";
import { Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { SavedAccount } from "@sigla/account";
import {
  AccountSwitchError,
  savedAccountCapabilitiesOf,
  visibleSavedAccounts,
} from "@sigla/account/shell";

import { accountSwitcher, useAccountHideGate } from "../../../platform/auth/accountSwitch";
import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { notify } from "../../../platform/feedback/feedback";
import { Button } from "../../../ui";

export function HideAccountButton({
  account,
  onConfirmOpen,
}: {
  readonly account: SavedAccount | undefined;
  /** 确认面布局完成后由详情屏滚到底，避免确认落在首屏以下。 */
  readonly onConfirmOpen?: () => void;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const { accounts } = useSavedAccounts();
  const [confirming, setConfirming] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const gate = useAccountHideGate(account?.address);
  const { canHide } = savedAccountCapabilitiesOf(account);
  const visibleAccounts = visibleSavedAccounts(accounts);
  if (account === undefined || !canHide || account.hidden) return null;

  const isLastVisible = visibleAccounts.length <= 1;
  const blocked = gate.kind === "blocked";

  const hide = () => {
    if (submitted) return;
    setSubmitted(true);
    accountSwitcher
      .hide(account.address, { stopChaseSessions: gate.kind === "confirmStopChase" })
      .then(() => router.back())
      .catch((error: unknown) => {
        setSubmitted(false);
        setConfirming(false);
        notify(
          error instanceof AccountSwitchError && error.reason === "lastVisibleAccount"
            ? t`Add another account first.`
            : t`Couldn’t hide this account. Try again.`,
          "error",
        );
      });
  };

  if (!confirming) {
    return (
      <View className="mt-6 gap-2.5">
        <Button
          testID="account-detail-hide"
          variant="secondary"
          size="large"
          full
          disabled={isLastVisible}
          onPress={() => setConfirming(true)}
        >
          {t`Hide account`}
        </Button>
        {isLastVisible && (
          <Text
            testID="account-detail-hide-last"
            className="font-normal text-center text-label text-text-3"
          >
            {t`Add another account first.`}
          </Text>
        )}
      </View>
    );
  }

  return (
    <View
      testID="account-detail-hide-confirm"
      className="mt-6 gap-3"
      onLayout={() => onConfirmOpen?.()}
    >
      <Text className="text-title font-bold text-foreground">{t`Hide account?`}</Text>
      <Text className="font-normal text-body leading-[20px] text-muted-foreground">
        {t`This account will no longer appear in your account list. Funds stay in the account, and you can unhide it anytime in Backup & recovery.`}
      </Text>
      {gate.kind === "confirmStopChase" && (
        <Text
          testID="account-detail-hide-chase-notice"
          className="font-normal text-body leading-[19px] text-warning"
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
          testID="account-detail-hide-blocked"
          accessibilityRole="alert"
          className="font-normal text-body leading-[19px] text-warning"
        >
          {t`An order or other action is still being submitted. Hide the account once it finishes.`}
        </Text>
      )}
      <View className="flex-row gap-2.5">
        <Button
          testID="account-detail-hide-cancel"
          variant="secondary"
          size="large"
          full
          style={{ flex: 1 }}
          onPress={() => setConfirming(false)}
        >
          {t`Cancel`}
        </Button>
        <Button
          testID="account-detail-hide-submit"
          size="large"
          full
          style={{ flex: 1 }}
          disabled={blocked || submitted || isLastVisible}
          onPress={hide}
        >
          {t`Hide`}
        </Button>
      </View>
    </View>
  );
}
