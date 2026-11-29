import type { DeviceLabel } from "@sigo/access/contract";
import type { AccountEnvironments, DeviceKey } from "@sigo/relay/contract";

import {
  readAccountEnvironments,
  readAccountToken,
  requestBootstrapGrant,
} from "../account/account-api.ts";
import { browserDeviceLabel } from "./device-label.ts";

// 远程环境的连接材料，都来自账号服务：环境公钥（核对端到端握手里的环境签名）和账号 JWT（中继放行隧道）。
// 默认模式下浏览器信任所链接服务给出的环境公钥（ADR-0002「后果」）。

/**
 * 经中继打开电脑时账号这一侧的材料从哪来（SIGO-167）：浏览器用本地保存的 Bearer 直接请求账号服务；
 * 桌面渲染进程没有 Bearer，由主进程经 IPC 代办（只给 JWT 与一次性 grant，见 `host-relay-account.ts`）。
 */
export interface RelayAccount {
  /** 账号「我的电脑」：名称与环境公钥。 */
  environments(signal?: AbortSignal): Promise<AccountEnvironments["environments"]>;
  /** 账号 JWT（15 分钟），中继凭它放行隧道。会话失效时抛 `AccountSessionExpired`。 */
  token(signal?: AbortSignal): Promise<string>;
  /** 为本设备公钥申请一次性 BootstrapGrant。账号不肯签或会话失效时抛 `GrantRefused` / `AccountSessionExpired`。 */
  grant(environmentId: string, key: DeviceKey, signal?: AbortSignal): Promise<string>;
  /** 兑换 grant 时向那台电脑自报的名称与类型（设备列表与「新设备已连接」里辨认）。 */
  label(): DeviceLabel;
}

/** 浏览器：所选服务上的账号会话（localStorage 里的 Bearer），设备名按 User-Agent。 */
export function browserRelayAccount(service: URL): RelayAccount {
  return {
    environments: async (signal) => (await readAccountEnvironments(service, signal)).environments,
    token: (signal) => readAccountToken(service, signal),
    grant: (environmentId, key, signal) =>
      requestBootstrapGrant(service, environmentId, key, signal),
    label: () => browserDeviceLabel(),
  };
}

/** 经中继打开的电脑：所选服务（账号 + 中继同一个 Worker）上的环境 id。 */
export interface RemoteEnvironment {
  readonly service: URL;
  readonly environmentId: string;
}

/** 经中继的访问会话在本标签页 sessionStorage 里的键（每个环境 API 请求与远程 Host 通道共用）。 */
export function relaySessionKey({ service, environmentId }: RemoteEnvironment): string {
  return `sigo-relay-session:${service.origin}:${environmentId}`;
}

/** 账号 JWT 15 分钟过期；提前换新，避免隧道握手时恰好过期。 */
const TOKEN_REFRESH_MS = 10 * 60 * 1000;

/** 账号里没有这台电脑（已解除或属于别的账号）。 */
export class EnvironmentNotInAccountError extends Error {
  override name = "EnvironmentNotInAccountError";
}

export interface RemoteConnection {
  /** 账号里登记的这台电脑：名称与环境公钥。 */
  environment(): Promise<{ name: string; publicKey: string }>;
  pin(): Promise<string>;
  credential(): Promise<string>;
  /** 为本设备公钥申请进这台电脑的一次性 grant。 */
  grant(key: DeviceKey, signal?: AbortSignal): Promise<string>;
  /** 兑换 grant 时自报的名称与类型。 */
  label(): DeviceLabel;
}

export function remoteConnection(
  { environmentId }: RemoteEnvironment,
  account: RelayAccount,
): RemoteConnection {
  let environment: Promise<{ name: string; publicKey: string }> | undefined;
  let token: { value: Promise<string>; issuedAt: number } | undefined;
  function readEnvironment() {
    environment ??= account.environments().then((environments) => {
      const found = environments.find(({ id }) => id === environmentId);
      if (!found) throw new EnvironmentNotInAccountError("Environment is not in this account.");
      return { name: found.name, publicKey: found.publicKey };
    });
    // 失败时不缓存，下次重试重新读取。
    environment.catch(() => {
      environment = undefined;
    });
    return environment;
  }
  return {
    environment: readEnvironment,
    async pin() {
      return (await readEnvironment()).publicKey;
    },
    credential() {
      if (!token || Date.now() - token.issuedAt > TOKEN_REFRESH_MS) {
        const value = account.token();
        token = { value, issuedAt: Date.now() };
        value.catch(() => {
          if (token?.value === value) token = undefined;
        });
      }
      return token.value;
    },
    grant: (key, signal) => account.grant(environmentId, key, signal),
    label: () => account.label(),
  };
}
