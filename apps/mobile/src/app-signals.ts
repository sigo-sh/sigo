import type { InboxTarget } from "@sigo/notifications/contract";
import type { InboxRequest } from "@sigo/terminals/contract";
import * as Network from "expo-network";
import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  DEFAULT_ACTION_IDENTIFIER,
  getLastNotificationResponse,
  type NotificationResponse,
} from "expo-notifications";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState, Keyboard } from "react-native";

import { flushPendingMarks, OPEN_QUICK_REPLY } from "./notification-actions.ts";
import { pushActionIntent } from "./push-actions.ts";
import { CONFIRM_ACTIONS_IN_APP, decodePush } from "./push-notifications.ts";

// 手机外壳订阅的系统信号：软键盘、前后台切换与推送点按。每个 hook 只管一种来源，并在卸载时退订。

/** 软键盘是否显示。 */
export function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setVisible(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setVisible(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return visible;
}

/** 是否在前台；`resume` 每回到前台一次加一，用来让终端重新连接。 */
export function useForeground(): { active: boolean; resume: number } {
  const [foreground, setForeground] = useState({
    active: AppState.currentState !== "background" && AppState.currentState !== "inactive",
    resume: 0,
  });
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      setForeground((current) =>
        current.active === active ? current : { active, resume: current.resume + Number(active) },
      );
    });
    return () => subscription.remove();
  }, []);
  return foreground;
}

/** 网络恢复信号：断网后重新连通时递增 `reconnectEpoch`，驱动环境投影流和终端立即重连对齐快照。 */
export function useNetworkReconnect(): { online: boolean; reconnectEpoch: number } {
  const [state, setState] = useState({ online: true, reconnectEpoch: 0 });
  const wasOffline = useRef(false);

  useEffect(() => {
    let active = true;
    const apply = (next: {
      isConnected?: boolean | null;
      isInternetReachable?: boolean | null;
    }) => {
      if (!active) return;
      const online = next.isConnected !== false && next.isInternetReachable !== false;
      const recovered = online && wasOffline.current;
      wasOffline.current = !online;
      setState((current) => {
        if (current.online === online && !recovered) return current;
        return {
          online,
          reconnectEpoch: recovered ? current.reconnectEpoch + 1 : current.reconnectEpoch,
        };
      });
    };

    if (typeof Network.getNetworkStateAsync === "function") {
      void Network.getNetworkStateAsync()
        .then(apply)
        .catch(() => undefined);
    }
    const subscription =
      typeof Network.addNetworkStateListener === "function"
        ? Network.addNetworkStateListener(apply)
        : undefined;
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);

  return state;
}

export interface PushInbox {
  service: URL;
  environmentId: string;
  target?: InboxTarget;
  /** 进这项请求的快速回复页（确认按键、看过期说明），而不是核对后进终端。 */
  reply?: InboxRequest;
}

/**
 * 这次响应要不要由界面打开：点按通知本身、Android 12 以下要进 App 确认的按键和回复。
 * 其余动作由 `notification-actions` 在后台执行。
 */
function opensInApp({ actionIdentifier, userText }: NotificationResponse) {
  if (actionIdentifier === DEFAULT_ACTION_IDENTIFIER) return true;
  return CONFIRM_ACTIONS_IN_APP && pushActionIntent(actionIdentifier, userText).kind === "reply";
}

/**
 * 点按推送：收下系统交来的通知（含冷启动时那条），回到前台后解密，成功交给 `onOpen` 打开待处理事项。
 * `pending` 为 true 时还有没处理完的推送；`failed` 表示最近一条解不开。
 */
export function usePushResponses(active: boolean, onOpen: (inbox: PushInbox) => void) {
  const [response, setResponse] = useState<NotificationResponse>();
  const [failed, setFailed] = useState(false);
  const open = useEffectEvent(onOpen);

  useEffect(() => {
    let last: string | undefined;
    function queue(next: NotificationResponse) {
      const { identifier } = next.notification.request;
      if (!opensInApp(next) || last === identifier) return;
      last = identifier;
      setResponse(next);
    }
    const subscription = addNotificationResponseReceivedListener(queue);
    const initial = getLastNotificationResponse();
    if (initial) queue(initial);
    return () => subscription.remove();
  }, []);

  // 锁着时没送出去的已读 / 稍后提醒：回到前台补发。
  useEffect(() => {
    if (active) void flushPendingMarks().catch(() => undefined);
  }, [active]);

  useEffect(() => {
    if (!active || !response) return;
    let current = true;
    const { data } = response.notification.request.content;
    // 动作结果的本地通知、或要进 App 确认的动作：进快速回复页。
    const toQuickReply =
      response.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER || data?.[OPEN_QUICK_REPLY] === true;
    void decodePush(data)
      .then(
        ({ request, ...decoded }) => {
          if (!current) return;
          setFailed(false);
          open(toQuickReply && request ? { ...decoded, reply: request } : decoded);
        },
        () => {
          if (current) setFailed(true);
        },
      )
      .finally(() => {
        if (!current) return;
        clearLastNotificationResponse();
        setResponse(undefined);
      });
    return () => {
      current = false;
    };
  }, [active, response]);

  /** 用户自己选了别的页面：丢掉还没处理的推送与错误提示。 */
  const dismiss = () => {
    setResponse(undefined);
    setFailed(false);
  };
  return { pending: response !== undefined, failed, dismiss };
}
