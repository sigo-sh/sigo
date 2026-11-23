// 账户详情「切换到此账户」（SIGLA-1442）—— 从切换 sheet 的 kebab 进来看完非活跃账户，原地就能切过去，
// 不必退回列表。走与切换 sheet 同一条 `accountSwitcher.switchTo` 与同一道前置闸（SIGLA-1437）：
// 在途写动作 ⇒ 置灰并说明；本机活跃 Chase ⇒ 原位确认停止（不另开 sheet）。切换落定后本屏的 `?address=` 即是活跃账户，自然换成活跃账户详情。
// 需重新登录的账户不渲染本按钮——重登按原登录方式走切换 sheet 的账户行。
import { useState } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";

import {
  accountSwitcher,
  useAccountSwitchGate,
  useAccountSwitchState,
} from "../../../platform/auth/accountSwitch";
import { Button, Callout } from "../../../ui";
import { StopChaseConfirmBody } from "../../portfolio/StopChaseConfirmBody";
import { useReportAccountSwitchRejection } from "../../portfolio/useReportAccountSwitchRejection";

export function SwitchToAccountButton({ address }: { readonly address: Address }) {
  const { t } = useLingui();
  const gate = useAccountSwitchGate();
  const switchState = useAccountSwitchState();
  const reportRejection = useReportAccountSwitchRejection();
  const [confirming, setConfirming] = useState(false);
  const isSwitching = switchState.phase === "switching";
  const blocked = gate.kind === "blocked";

  const switchTo = (stopChaseSessions: boolean) => {
    accountSwitcher.switchTo(address, { stopChaseSessions }).catch(reportRejection);
  };

  if (confirming && gate.kind === "confirmStopChase") {
    return (
      <View className="mt-[18px] gap-3">
        <Text className="text-title font-bold text-foreground">{t`Stop Chase and switch?`}</Text>
        <StopChaseConfirmBody
          chaseCount={gate.chaseCount}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            switchTo(true);
          }}
        />
      </View>
    );
  }

  return (
    <View className="mt-[18px] gap-2">
      <Button
        testID="account-detail-switch"
        variant="primary"
        size="large"
        full
        disabled={isSwitching || blocked}
        onPress={() => {
          if (gate.kind === "confirmStopChase") setConfirming(true);
          else switchTo(false);
        }}
      >
        {isSwitching ? t`Switching…` : t`Switch to this account`}
      </Button>
      {blocked && (
        <Callout testID="account-detail-switch-blocked" tone="warning" alert>
          {t`An order or other action is still being submitted. Switch accounts once it finishes.`}
        </Callout>
      )}
    </View>
  );
}
