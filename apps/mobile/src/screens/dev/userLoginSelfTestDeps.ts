// Sigla 用户登录自检的运行时装配（SIGLA-1630）：真实原生金库门面 + 当前构建的 User API origin + 活跃账户注册表。
// 与编排（./userLoginSelfTest）分开，编排可脱原生单测；本文件随自检页一起只进 Debug 包（页面 `__DEV__` 动态 import）。
import { Platform } from "react-native";
import { verifyTypedData } from "viem";

import { SiglaKeyVault } from "../../../modules/sigla-key-vault/src";
import { platformRuntime } from "../../boot/platformRuntime";
import { savedAccountRegistry } from "../../platform/auth/activeAccountStore";
import type { PreauthorizedLoginSelfTestDeps } from "./preauthorizedLoginSelfTest";
import type { UserLoginSelfTestDeps } from "./userLoginSelfTest";

const REASON = "Sigla user login self-test";
/** RFC 4648 base32 小写字母表（设备 agent 名后缀，ADR-0207 §5）。 */
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

export function userLoginSelfTestDeps(): UserLoginSelfTestDeps {
  return {
    platform: Platform.OS,
    apiOrigin: platformRuntime.api.getBaseUrl(),
    accounts: savedAccountRegistry.snapshot,
    confirmAndSign: (address, steps) => SiglaKeyVault.confirmAndSign(address, steps),
    fetch: (input, init) => fetch(input, init),
    createSilentKey: () => SiglaKeyVault.createSilentKey(),
    deleteKey: (address) => SiglaKeyVault.deleteKey(address, REASON),
    verifyTypedData: ({ typedData, address, signature }) =>
      verifyTypedData({ ...typedData, address, signature }),
    now: () => Date.now(),
    randomSuffix: () =>
      Array.from(
        { length: 6 },
        () => BASE32[Math.floor(Math.random() * BASE32.length)] ?? "a",
      ).join(""),
  };
}

/** 建号登录预授权自检（SIG-232）：派生 index 取 1000–9999，避开账户注册表里真实派生的低位 index。 */
export function preauthorizedLoginSelfTestDeps(): PreauthorizedLoginSelfTestDeps {
  return {
    platform: Platform.OS,
    apiOrigin: platformRuntime.api.getBaseUrl(),
    accounts: savedAccountRegistry.snapshot,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    signInPreauthorization: SiglaKeyVault.signInPreauthorization,
    randomIndex: () => 1000 + Math.floor(Math.random() * 9000),
  };
}
