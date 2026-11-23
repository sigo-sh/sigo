import { NativeModule, requireNativeModule } from "expo";

// App 锁原生模块的 JS 门面（SIGLA-1494）：切换器隐私遮罩全在原生生命周期里自己跑，JS 只用到设备认证这两个函数。
// 认证是隐私层的 UI 门，不解任何 key，与金库 ACL 互不替代。

/** `notEnrolled` = 设备既没有生物识别也没设锁屏密码；`unsupported` = 其余无法认证的情形（如 Android 11 以下）。 */
export type AuthenticationAvailability = "available" | "notEnrolled" | "unsupported";

/** `cancelled` = 用户或系统取消（含认证途中 App 进后台）；`failed` = 其余失败（含生物识别锁定）。 */
export type AuthenticationResult = "success" | "cancelled" | "failed";

declare class SiglaAppLockModule extends NativeModule {
  authenticationAvailability(): Promise<AuthenticationAvailability>;
  /** 生物识别，失败 / 未录入时退回设备密码。`reason` 是系统认证面上的说明文案。 */
  authenticate(reason: string): Promise<AuthenticationResult>;
}

export const SiglaAppLock = requireNativeModule<SiglaAppLockModule>("SiglaAppLock");
