import ky from "ky";

import { createContractClient } from "@sigla/contract-kit/client";
import {
  notificationCapabilitiesEndpoint,
  openSubscriptionEndpoint,
  revokeSubscriptionEndpoint,
  subscriptionStatusEndpoint,
  updateSubscriptionDeviceEndpoint,
} from "@sigla/notifications/contract";

import { platformRuntime } from "../../boot/platformRuntime";
import type { PushKind, PushRevocation, PushSubscriptionRecord } from "./installation";

// 线格式（路径、入参、响应）全部来自 `@sigla/notifications/contract` 的描述符（ADR-0319）；这里只管 origin、超时与鉴权头。
const ENDPOINTS = {
  capabilities: notificationCapabilitiesEndpoint,
  open: openSubscriptionEndpoint,
  status: subscriptionStatusEndpoint,
  updateDevice: updateSubscriptionDeviceEndpoint,
  revoke: revokeSubscriptionEndpoint,
} as const;

function clientFor(baseUrl: string, timeout: number) {
  return createContractClient(ky.create({ timeout, retry: 0 }), ENDPOINTS, { baseUrl });
}

function headers(secret: string) {
  return { Authorization: `Bearer ${secret}` };
}

export interface PushCapabilities {
  enabled: boolean;
  network?: string | undefined;
  kinds: Record<string, boolean>;
  maxFillsAccounts: number;
}

export const notificationApi = {
  capabilities: (): Promise<PushCapabilities> =>
    clientFor(platformRuntime.api.getBaseUrl() ?? "", 10_000).capabilities(),
  /** 开通：唯一一次使用 users 会话；回的管理凭据只在这个响应里出现。 */
  open: (
    apiOrigin: string,
    sessionToken: string,
    body: {
      installationId: string;
      token: string;
      locale: string;
      platform: "ios" | "android";
      kind: PushKind;
    },
  ) => clientFor(apiOrigin, 15_000).open(body, { headers: headers(sessionToken) }),
  status: (item: PushSubscriptionRecord) =>
    clientFor(item.apiOrigin, 10_000).status(
      { id: item.subscriptionId },
      { headers: headers(item.managementSecret) },
    ),
  updateDevice: (item: PushSubscriptionRecord, update: { token?: string; locale?: string }) =>
    clientFor(item.apiOrigin, 10_000).updateDevice(
      { id: item.subscriptionId, ...update },
      { headers: headers(item.managementSecret) },
    ),
  revoke: (item: PushRevocation) =>
    clientFor(item.apiOrigin, 10_000).revoke(
      { id: item.subscriptionId },
      { headers: headers(item.managementSecret) },
    ),
};
