import type { Address } from "../address";
import { bindChannels, type ChannelSpec } from "./channel";
import type { HyperliquidRealtime } from "./HyperliquidRealtime";
import type { Unsubscribe } from "./HyperliquidTransport";

/** HL 账户级通知原语；消息由服务端构造，消费方不得重算或解析金融字段。 */
export interface HyperliquidNotification {
  readonly notification: string;
}

const notificationChannel: ChannelSpec<Address, HyperliquidNotification> = {
  key: (user) => `notification:${user}`,
  open: (client, user, emit, options) => client.notification({ user }, emit, options),
  decode: (raw) => {
    if (typeof raw !== "object" || raw === null || !("notification" in raw)) return undefined;
    const { notification } = raw;
    return typeof notification === "string" ? { notification } : undefined;
  },
};

/**
 * 经部署壳唯一的 realtime/transport 订阅 HL notification feed。
 * transport 负责同账户 refcount、底层 unsubscribe 与重连后的自动重订阅。
 */
export function subscribeHyperliquidNotifications(
  realtime: HyperliquidRealtime,
  user: Address,
  listener: (notification: HyperliquidNotification) => void,
): Unsubscribe {
  return bindChannels(realtime.transport, realtime.subscriptionClient)(
    notificationChannel,
    user,
    listener,
  );
}
