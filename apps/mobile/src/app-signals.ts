import type { InboxTarget } from "@herdbeat/notifications/contract";
import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  DEFAULT_ACTION_IDENTIFIER,
  getLastNotificationResponse,
  type NotificationResponse,
} from "expo-notifications";
import { useEffect, useEffectEvent, useState } from "react";
import { AppState, Keyboard } from "react-native";

import { decodePush } from "./push-notifications.ts";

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

export interface PushInbox {
  service: URL;
  environmentId: string;
  target?: InboxTarget;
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
      if (next.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER || last === identifier) return;
      last = identifier;
      setResponse(next);
    }
    const subscription = addNotificationResponseReceivedListener(queue);
    const initial = getLastNotificationResponse();
    if (initial) queue(initial);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!active || !response) return;
    let current = true;
    const { data } = response.notification.request.content;
    void decodePush(data)
      .then(
        (decoded) => {
          if (!current) return;
          setFailed(false);
          open(decoded);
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
