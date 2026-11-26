import { requireOptionalNativeModule, type EventSubscription } from "expo";

// 锁屏实时活动的原生模块（只有 iOS）。返回值是原生边界的外部输入，由 src/live-activity.ts 校验。

interface LiveActivityEvents {
  onPushToStartToken(event: { token: string }): void;
  onActivityToken(event: { token: string; id: string }): void;
  onActivityEnded(event: { id: string }): void;
}

interface LiveActivityModule {
  /** iOS 17.2+ 且用户没在设置里关掉实时活动。 */
  isSupported(): boolean;
  /** 这次构建签名的 aps-environment："sandbox" 或 "production"。 */
  apnsEnvironment(): string;
  /** 展示密钥（32 字节 base64）写进 App Group 文件，Widget Extension 用它解密最前一条。 */
  writeDisplayKey(installation: string, key: string): Promise<void>;
  /** 当前 push-to-start token（十六进制），还没有时为 null。 */
  pushToStartToken(): string | null;
  /** 开始观察 token 与实时活动生命周期（不能叫 startObserving：Expo 事件机制保留了它）。 */
  observeTokens(): void;
  /** 立即结束本机所有 Sigo 实时活动（网关那边已结束或计数已归零时，回到前台调用）。 */
  endActivities(): Promise<void>;
  addListener<E extends keyof LiveActivityEvents>(
    event: E,
    listener: LiveActivityEvents[E],
  ): EventSubscription;
}

/** Android 与旧构建（没编进这个模块）上为 null。 */
export const LiveActivityNative: LiveActivityModule | null =
  requireOptionalNativeModule<LiveActivityModule>("SigoLiveActivity");
