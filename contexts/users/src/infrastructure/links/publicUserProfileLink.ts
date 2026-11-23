import type { Network } from "@sigla/shared-kernel";

/** 交易员页在两个站点都可达（ADR-0251）：mainnet 分享主站，testnet 分享测试站。 */
export const MAINNET_SITE_ORIGIN = "https://sigla.pro";
export const TESTNET_SITE_ORIGIN = "https://testnet.sigla.pro";

/** 首版公开主页只开放 testnet；链接身份不依赖用户名、当前钱包或会话。 */
export const PUBLIC_USER_PROFILE_ORIGIN = TESTNET_SITE_ORIGIN;

const TRADER_SITE_ORIGINS: ReadonlySet<string> = new Set([
  MAINNET_SITE_ORIGIN,
  TESTNET_SITE_ORIGIN,
]);

const TRADER_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

function validUserId(userId: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(userId) && !["me", "link-error"].includes(userId);
}

export function publicUserProfileLink(userId: string): string {
  if (!validUserId(userId)) throw new Error("Invalid public user ID");
  return `${PUBLIC_USER_PROFILE_ORIGIN}/users/${userId}`;
}

/** 交易员页链接（匿名地址也适用）；地址统一小写，mainnet / testnet 站点都可分享。 */
export function traderProfileLink(address: string, origin: string) {
  if (!TRADER_ADDRESS_REGEX.test(address) || !TRADER_SITE_ORIGINS.has(origin))
    throw new Error("Invalid trader link");
  return `${origin}/traders/${address.toLowerCase()}`;
}

/** 按网络选站点的交易员页链接（mainnet → sigla.pro，其余 → testnet.sigla.pro）。 */
export function traderProfileLinkFor(address: string, network: Network): string {
  return traderProfileLink(
    address,
    network === "mainnet" ? MAINNET_SITE_ORIGIN : TESTNET_SITE_ORIGIN,
  );
}

/** 只解析交易员页；地址必须是完整 0x + 40 位十六进制，片段与非法地址一律拒绝。 */
export function traderAddressFromProfileLink(input: string): string | null {
  try {
    const url = new URL(input);
    if (
      !TRADER_SITE_ORIGINS.has(url.origin) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    const address = /^\/traders\/([^/]+)$/.exec(url.pathname)?.[1];
    return address && TRADER_ADDRESS_REGEX.test(address) ? address.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** 只解析公开主页；配对链接的用途与载荷由配对入口自己校验。 */
export function publicUserIdFromProfileLink(input: string): string | null {
  try {
    const url = new URL(input);
    if (
      url.origin !== PUBLIC_USER_PROFILE_ORIGIN ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    const userId = /^\/users\/([^/]+)$/.exec(url.pathname)?.[1];
    return userId && validUserId(userId) ? userId : null;
  } catch {
    return null;
  }
}
