import { MOBILE_APP_ORIGIN } from "@sigo/accounts/contract";
import {
  openRecordsThroughRelay,
  requestThroughRelay,
  type RelayTunnelTarget,
} from "@sigo/relay/client";
import { RELAY_RECORDS_PATH } from "@sigo/relay/contract";

import { accountApi } from "../account/account-api.ts";
import type { EnvironmentConnection, EnvironmentReply } from "./connection.ts";
import { loadOrCreateDevice } from "./device-key.ts";
import { mobileDeviceLabel } from "./device-label.ts";
import { AccessRefused, joinEnvironment } from "./join.ts";
import { countRelayTraffic } from "./relay-traffic.ts";

// 经中继连接账号下的电脑：每个 `/api/*` 请求一条端到端加密隧道，终端数据通道是一条长隧道（与 Web 共用
// @sigo/relay/client）。
// 环境公钥（pin）和账号 JWT 来自账号服务；默认模式下 App 信任服务给出的 pin（ADR-0002「后果」）。

/** 账号 JWT 15 分钟过期；提前换新，避免握手时恰好过期。 */
const TOKEN_REFRESH_MS = 10 * 60 * 1000;

/** RN 的 WebSocket 第三个参数可带请求头；DOM 类型没有这个重载。 */
type NativeWebSocket = new (
  url: string,
  protocols: string[],
  options: { headers: Record<string, string> },
) => WebSocket;

function openSocket(url: URL, protocols: string[]) {
  // RN 运行时的 WebSocket 构造函数比 DOM 类型多一个 options 参数。
  const Socket = WebSocket as unknown as NativeWebSocket;
  // 中继只放行 Web 站点和 App 自己的来源；App 显式带上自己的 scheme。
  return new Socket(url.href, protocols, { headers: { Origin: MOBILE_APP_ORIGIN } });
}

/**
 * `knownPin`：已经核对过的环境公钥（扫码时与二维码里的指纹一致），这条连接只用它，不再向账号服务读取。
 */
export function relayConnection(
  service: URL,
  environmentId: string,
  knownPin?: string,
): EnvironmentConnection {
  let pin: Promise<string> | undefined =
    knownPin === undefined ? undefined : Promise.resolve(knownPin);
  let credential: { value: Promise<string>; issuedAt: number } | undefined;
  /** 环境在加密响应头里下发的 AccessSession，只留在内存；冷启动后凭设备钥重新连接。 */
  let session: string | null = null;
  const scope = `relay:${service.origin}|${environmentId}`;
  const account = accountApi(service);

  function readPin(signal: AbortSignal) {
    pin ??= account.readEnvironments(signal).then(({ environments }) => {
      const found = environments.find(({ id }) => id === environmentId);
      if (!found) throw new AccessRefused("not_in_account");
      return found.publicKey;
    });
    // 失败不缓存，下次重新读取。
    pin.catch(() => {
      pin = undefined;
    });
    return pin;
  }

  function readCredential(signal: AbortSignal) {
    if (!credential || Date.now() - credential.issuedAt > TOKEN_REFRESH_MS) {
      const value = account.readAccountToken(signal);
      credential = { value, issuedAt: Date.now() };
      value.catch(() => {
        if (credential?.value === value) credential = undefined;
      });
    }
    return credential.value;
  }

  async function target(path: string, signal: AbortSignal): Promise<RelayTunnelTarget> {
    const [environmentPin, token] = await Promise.all([readPin(signal), readCredential(signal)]);
    return {
      service,
      environmentId,
      pin: environmentPin,
      credential: token,
      openSocket: countRelayTraffic(path, openSocket),
    };
  }

  async function open(path: string, body: object, signal: AbortSignal, beforeSend?: () => void) {
    const response = await requestThroughRelay(
      await target(path, signal),
      { path, body: JSON.stringify(body), session },
      signal,
      beforeSend,
    );
    if (response.head.session !== undefined) session = response.head.session;
    return response;
  }

  const connection: EnvironmentConnection = {
    id: scope,
    async openRecords(proof, signal) {
      return openRecordsThroughRelay(
        await target(RELAY_RECORDS_PATH, signal),
        { proof, session },
        signal,
      );
    },
    async post(path, body, signal, beforeSend) {
      const response = await open(path, body, signal, beforeSend);
      const reply: EnvironmentReply = {
        status: response.head.status,
        chunks: () => response.body,
        discard: async () => response.close(),
      };
      return reply;
    },
    device: () => loadOrCreateDevice(scope),
    async join(signal) {
      const device = await loadOrCreateDevice(scope);
      await joinEnvironment(
        connection.post,
        device,
        (key, grantSignal) => account.requestBootstrapGrant(environmentId, key, grantSignal),
        signal,
        mobileDeviceLabel(),
        { pin: readPin },
      );
    },
  };
  return connection;
}

const connections = new Map<string, EnvironmentConnection>();

/** 同一台电脑复用一条连接，AccessSession 与账号 JWT 缓存随之共享。 */
export function relayConnectionFor(service: URL, environmentId: string): EnvironmentConnection {
  const key = `${service.origin}|${environmentId}`;
  let connection = connections.get(key);
  if (!connection) {
    connection = relayConnection(service, environmentId);
    connections.set(key, connection);
  }
  return connection;
}

/**
 * 扫码添加：用与二维码指纹核对过的环境公钥建这台电脑的连接并替换缓存，之后本次运行里打开它都用这把公钥。
 */
export function pinnedRelayConnection(
  service: URL,
  environmentId: string,
  pin: string,
): EnvironmentConnection {
  const connection = relayConnection(service, environmentId, pin);
  connections.set(`${service.origin}|${environmentId}`, connection);
  return connection;
}

/** 退出账号后丢掉缓存的连接（AccessSession、账号 JWT）。设备钥保留，下次登录仍是同一台受信设备。 */
export function forgetRelayConnections(): void {
  connections.clear();
}
