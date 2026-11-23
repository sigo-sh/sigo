// 未登录占位（Deposit / Withdraw 等 push 页内的屏）—— 一句说明 + 一个 CTA 去登录。
//
// 为什么不内联首次使用面板：内联一份、sheet 一份会让两处版式随时间漂移。全 App 只留 sheet 一条入口。
//
// 登录 sheet 归写意图门宿主（`useAccountGate().requestLogin()`，ADR-0233）：原生 sheet 呈现在最上层视图控制器，
// push 页 / 原生 modal 路由里都能拉起；登录完成后用户仍停在本页。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useAccountGate } from "../../../../platform/trading-write-intent/accountGate";
import { Button, IconHero } from "../../../../ui";

interface LoginGateProps {
  /** 说明这一屏为什么要先登录。不传给通用文案。 */
  readonly message?: string;
}

export function LoginGate({ message }: LoginGateProps) {
  const { t } = useLingui();
  const { requestLogin } = useAccountGate();

  // 不用 flex-1 居中：宿主（DepositPanel / WithdrawPanel）把它塞在页头下方的常规内容流里，
  // 撑满会把内容顶到容器顶部。这里只做块级排版，垂直位置交给宿主。
  return (
    <View className="items-center gap-3.5 px-8 py-10">
      <IconHero icon="wallet-outline" tone="neutral">
        {message ?? t`Log in to view your balances, positions, and trading activity.`}
      </IconHero>
      <Button testID="login-gate-cta" size="large" onPress={() => void requestLogin()}>
        {t`Log in`}
      </Button>
    </View>
  );
}
