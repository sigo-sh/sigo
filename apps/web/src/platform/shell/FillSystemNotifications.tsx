import { useEffect, useEffectEvent, type JSX } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { useMasterAddress } from "@sigla/account";
import {
  subscribeHyperliquidNewFills,
  type HyperliquidFillEvent,
  type HyperliquidRealtime,
} from "@sigla/shared-kernel";
import { useBackgroundFillNotificationsEnabled } from "@sigla/trade-settings";

import { useNavigate } from "@/platform/routing/useNavigate";
import { shellAdapter, type SystemNotifications } from "@/platform/shell-adapter/shellAdapter";
import { fillSystemNotices, tradeRouteForCoin } from "@/platform/shell/fillSystemNotices";

// 带插值的文案在模块级组好 descriptor、调用时传 values：React Compiler 不支持带插值的 tagged template。
const liquidatedText = msg`Your {coin} position was liquidated`;
const newFillText = msg`New fill in {coin}`;

interface FillSystemNotificationsProps {
  readonly realtime: HyperliquidRealtime;
}

/**
 * 成交 / 强平的 OS 系统通知（ADR-0210 §6）。只有带系统通知能力的壳（桌面）挂得上；web 壳 = 无操作，
 * 浏览器里成交照旧走 `BackgroundFillNotifications` 的 toast 与 `FillSound`。
 */
export function FillSystemNotifications({
  realtime,
}: FillSystemNotificationsProps): JSX.Element | null {
  const notifications = shellAdapter().systemNotifications;
  return notifications ? (
    <ShellFillSystemNotifications notifications={notifications} realtime={realtime} />
  ) : null;
}

/**
 * 驱动源 = 本账户 userFills（全品类、任意下单端）：snapshot 首帧与断线重订阅回放只记账不弹，
 * 同一笔成交只弹一次（kernel `subscribeHyperliquidNewFills`）。
 * 不发声：提示音归 `FillSound`。窗口聚焦时不弹由壳判断。
 */
function ShellFillSystemNotifications({
  notifications,
  realtime,
}: FillSystemNotificationsProps & {
  readonly notifications: SystemNotifications;
}): null {
  const masterAddress = useMasterAddress();
  const fillsEnabled = useBackgroundFillNotificationsEnabled();
  const navigate = useNavigate();
  const { i18n } = useLingui();

  useEffect(() => notifications.onActivate((route) => navigate(route)), [navigate, notifications]);

  // 开关 / locale 只在弹的那一刻读：切换它们不该重订阅（重订阅会清空已见成交的去重表）。
  const notify = useEffectEvent((fills: ReadonlyArray<HyperliquidFillEvent>) => {
    for (const { coin, kind } of fillSystemNotices(fills, fillsEnabled)) {
      // descriptor 先在外面组好再传：`i18n._({ ...descriptor, values })` 的对象展开会让 lingui extract 崩溃。
      const body = { ...(kind === "liquidation" ? liquidatedText : newFillText), values: { coin } };
      notifications.show({
        title: i18n._(kind === "liquidation" ? msg`Position liquidated` : msg`New fill`),
        body: i18n._(body),
        route: tradeRouteForCoin(coin),
      });
    }
  });

  useEffect(() => {
    if (!masterAddress) return;
    return subscribeHyperliquidNewFills(realtime, masterAddress, ({ fills }) => notify(fills));
  }, [masterAddress, realtime]);

  return null;
}
