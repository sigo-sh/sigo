import type { ComponentType, ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { TradingWriteIntentAdapterProvider, useAccountContext } from "@sigla/account";

import { Sheet, useSheet, type SheetController } from "../../ui";
import { tradingWritesInFlight } from "../auth/accountSwitchGuards";
import { useTradingReadiness } from "../auth/useTradingReadiness";
import { notify } from "../feedback/feedback";
import {
  AccountGateContext,
  type AccountGate,
  type AccountGateExit,
  type AccountGateOutcome,
  type AccountGateSheetProps,
} from "./accountGate";
import { shouldSurfaceResolvingError } from "./resolvingGate";

// 写意图租约 = 在途写动作（账户切换前置闸据此拒绝切换，SIGLA-1437）。mobile 的门态来自自己的 readiness
// 折叠、不是 AuthSession 快照，故租约不做 web 那种就绪换代判定（沿用既有行为：确认后由 guard 复核门）；
// 换账户本身被闸挡在租约之外，身份不会在租约期间变。
function captureReadiness() {
  return { isCurrent: () => true, release: tradingWritesInFlight.begin() };
}

/**
 * mobile 侧写意图门宿主。App 曾另有一份分叉 interface（`MobileTradingWriteIntentControl`：多带
 * readiness / guardSubmission），ADR-0108 决策 3 收口后删掉——**两壳共用 account 那一个形状**，
 * mobile 只负责把自己的 readiness 折成 kind，并**持有**两张门 sheet（登录 / 交易授权说明窗，ADR-0233）。
 *
 * 门 sheet 声明在壳根（不在任何业务 sheet 的 body 里）：写按钮在业务 sheet 内（平仓 / 反手 / 确认）时，
 * 门 sheet 是互不相关者——先请业务 sheet 关闭（按取消结算），收到原生关闭完成再呈现，等同旧 `replaceSheet`。
 * 业务功能要主动开门、并拿结果接下一步，用 `useAccountGate()`（`./accountGate`）。
 */
export function TradingWriteIntentProvider({
  children,
  explainer,
  login,
}: {
  children: ReactNode;
  /** 门说明窗 body（按来源渲染：Enable Trading）；自己订阅 readiness。 */
  explainer: ComponentType<AccountGateSheetProps>;
  /** 未连接时的补救入口 body（壳注入，platform 不反向 import screens）——与 Portfolio 未登录 CTA 同一个 sheet。 */
  login: ComponentType<AccountGateSheetProps>;
}) {
  const readiness = useTradingReadiness();
  const { refreshError, refresh } = useAccountContext();
  const { t } = useLingui();
  const router = useRouter();
  const loginSheet = useSheet<AccountGateExit>();
  const explainerSheet = useSheet<AccountGateExit>();
  const gateKind = readiness.status;
  const Explainer = explainer;
  const Login = login;

  // 结果在原生关闭完成后才到：此时再导航，push 不会和正在离场的原生 sheet 抢呈现。
  const presentGate = async (
    sheet: SheetController<AccountGateExit>,
  ): Promise<AccountGateOutcome> => {
    const outcome = await sheet.present();
    if (outcome.status === "confirmed" && outcome.value.kind === "navigate")
      router.push(outcome.value.href);
    return outcome;
  };
  const gate: AccountGate = {
    requestLogin: () => presentGate(loginSheet),
    requestTradingAccess: () => presentGate(explainerSheet),
  };

  const requestEnableTrading = () => {
    if (gateKind !== "NeedsEnableTrading") return;
    void gate.requestTradingAccess();
  };

  // 门没开就一定开对应门 UI（此前 mobile 在 NotReady 上是静默 no-op）。
  const guard = (): boolean => {
    if (gateKind === "Ready") return true;
    // 卡在 Resolving 且有错（如 Keychain 读 agent key 失败）：提示并重试，而不是静默 no-op。
    if (shouldSurfaceResolvingError(gateKind, refreshError)) {
      notify(t`Couldn't load your trading key. Retrying — please try again in a moment.`, "error");
      void refresh();
      return false;
    }
    if (gateKind === "NotReady") void gate.requestLogin();
    else if (gateKind === "NeedsEnableTrading") void gate.requestTradingAccess();
    return false;
  };

  return (
    <AccountGateContext value={gate}>
      <TradingWriteIntentAdapterProvider
        gateKind={gateKind}
        guard={guard}
        captureReadiness={captureReadiness}
        requestEnableTrading={requestEnableTrading}
        connect={() => void gate.requestLogin()}
      >
        {children}
      </TradingWriteIntentAdapterProvider>
      <Sheet controller={loginSheet} testID="login-sheet">
        <Login onExit={loginSheet.confirm} onClose={loginSheet.cancel} />
      </Sheet>
      <Sheet controller={explainerSheet} testID="trading-access-sheet">
        <Explainer onExit={explainerSheet.confirm} onClose={explainerSheet.cancel} />
      </Sheet>
    </AccountGateContext>
  );
}
