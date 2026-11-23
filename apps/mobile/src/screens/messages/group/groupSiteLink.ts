import { MAINNET_SITE_ORIGIN, TESTNET_SITE_ORIGIN } from "@sigla/users/shell";

import { platformRuntime } from "../../../boot/platformRuntime";

function siteOrigin(): string {
  return platformRuntime.network.getCurrentNetwork() === "mainnet"
    ? MAINNET_SITE_ORIGIN
    : TESTNET_SITE_ORIGIN;
}

/** 群页链接（公开群任何人可读可加入；私密群只有成员能打开）。 */
export function groupPageUrl(groupId: string): string {
  return `${siteOrigin()}/groups/${groupId}`;
}

/** 私密群邀请链接。 */
export function groupInviteUrl(token: string): string {
  return `${siteOrigin()}/groups/invite/${encodeURIComponent(token)}`;
}
