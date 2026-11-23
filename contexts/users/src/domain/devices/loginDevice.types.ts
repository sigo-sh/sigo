export interface LoginInstallation {
  readonly installationId: string;
  readonly name: string;
  readonly platform: "ios" | "android";
  readonly system: string;
}

export interface LoginDevice {
  readonly deviceId: string;
  readonly name: string;
  readonly platform: "ios" | "android";
  readonly system: string;
  readonly lastSeenAt: string;
  readonly generation: number;
  readonly current: boolean;
  readonly status: "active" | "revoking";
}

export interface LoginDevicePage {
  readonly items: readonly LoginDevice[];
  readonly nextCursor: string | null;
}

export interface DeviceRevocation {
  readonly installationId: string;
  readonly revokedAt: string;
  readonly notificationsRevoked: boolean;
}

/** 撤设备的结果：本次被结束的会话（重复撤销为空），调用方据此推送关掉这些会话的实时连接（ADR-0310）。 */
export interface DeviceRevokeResult extends DeviceRevocation {
  readonly endedSessionIds: readonly string[];
}

export interface LoginDeviceRepository {
  enroll(
    userId: string,
    tokenHash: string,
    installation: LoginInstallation,
    now: string,
  ): Promise<LoginDevice>;
  list(userId: string, tokenHash: string, now: string, cursor: string): Promise<LoginDevicePage>;
  revoke(
    userId: string,
    deviceId: string,
    generation: number,
    now: string,
  ): Promise<DeviceRevokeResult | null>;
  revocation(
    userId: string,
    deviceId: string,
    generation: number,
  ): Promise<DeviceRevocation | null>;
  acknowledgeNotifications(userId: string, deviceId: string, generation: number): Promise<void>;
}
