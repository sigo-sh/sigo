// 原生受限 SIWE 登录签名的唯一入口（SIGLA-1630 的 `siweLogin` 批签步骤）：只放行构建环境的规范登录原文，
// 经原生确认面 + user presence；不是通用 `personal_sign`。iOS（SIGLA-1630）与 Android（SIGLA-1702）原生都开放。
import { Platform } from "react-native";

import type { Address } from "@sigla/shared-kernel";

import { SiglaKeyVault, toKeyVaultError } from "../../../modules/sigla-key-vault/src";

export const nativeLoginSupported = Platform.OS === "ios" || Platform.OS === "android";

/**
 * 建号即登录（ADR-0362）：此刻持有金库登录预授权的那一个 master 地址（小写）。只由 `withPreauthorizedLogin` 在一次
 * `login()` 期间置位；命中时 `signLoginWithVault` 走预授权签名（不再弹第二次确认面），其余一律走确认面。
 */
let preauthorizedMaster: string | null = null;

export async function withPreauthorizedLogin<T>(
  master: Address,
  run: () => Promise<T>,
): Promise<T> {
  preauthorizedMaster = master.toLowerCase();
  try {
    return await run();
  } finally {
    preauthorizedMaster = null;
  }
}

export async function signLoginWithVault(
  master: Address,
  message: string,
  challengeId: string,
): Promise<string> {
  const preauthorization = SiglaKeyVault.signInPreauthorization;
  if (preauthorization !== undefined && preauthorizedMaster === master.toLowerCase())
    return preauthorization.signIn(master, message, challengeId);
  // 原生抛出物解析成 `KeyVaultError`（取消 = `ERR_VAULT_USER_CANCELED`，调用方据此静默）
  const [signed, ...rest] = await SiglaKeyVault.confirmAndSign(master, [
    { kind: "siweLogin", message, requestId: challengeId },
  ]).catch((error: unknown) => Promise.reject(toKeyVaultError(error)));
  if (signed?.kind !== "personalMessage" || rest.length > 0)
    throw new Error("KeyVault: login batch returned a non-login signature");
  return signed.signature;
}
