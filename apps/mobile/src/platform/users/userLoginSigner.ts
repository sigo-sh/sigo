import { Platform } from "react-native";

import { classifyWalletError } from "@sigla/account/shell";
import type { Address, Network } from "@sigla/shared-kernel";
import type { UserLoginSigner } from "@sigla/users";

import { platformRuntime } from "../../boot/platformRuntime";
import { activeAccountStore } from "../auth/activeAccountStore";
import { nativeLoginSupported, signLoginWithVault } from "../user-session/nativeLoginSigner";

/**
 * 受限原生登录签名（SIGLA-1630 的 `siweLogin` 批签步骤 → SIGLA-1631 的 users 会话控制器）。
 *
 * 🔒 只走原生受限入口 `signLoginWithVault`：它只放行服务端挑战原文（构建环境可信配置逐字节比对），
 * 不是通用 `personal_sign`；这里不解消息、不重建、不放开任何字段。
 *
 * 本适配器只做「把 controller 交给它的这一份挑战绑对」：
 * - 平台 / 网络：iOS / Android 的 testnet 之外一律拒（mainnet 用户体系未上线，失败关闭）；
 * - master：必须同时是当前挑战的钱包地址（controller 绑定的活跃账户）与活跃账户本身，
 *   旧闭包 / 已切走的钱包一律不签；
 * - challenge / request ID：`requestId` 若下发必须就是将被兑换的挑战，否则拒（签的必须是将要兑换的那一份）；
 * - 输出：只接受 65 字节 `0x` 十六进制 EIP-191 签名；
 * - 取消：归一成 `isCancellation`，由 controller 安静停回未登录，不把真实拒签一起静默。
 */

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const SIGNATURE_PATTERN = /^0x[0-9a-fA-F]{130}$/;

export interface RestrictedLoginSignerDeps {
  readonly platform: string;
  readonly network: () => Network;
  /** 当前活跃账户地址；controller 之外的独立佐证，避免旧闭包替已切走的钱包签名。 */
  readonly activeWallet: () => string | undefined;
  readonly signLogin: typeof signLoginWithVault;
}

export function createRestrictedUserLoginSigner(deps: RestrictedLoginSignerDeps): UserLoginSigner {
  return {
    async signLoginMessage(input) {
      if (deps.platform !== "ios" && deps.platform !== "android")
        throw new Error("Native user login signing is only available on iOS and Android");
      if (deps.network() !== "testnet")
        throw new Error("Native user login signing is only available on testnet");
      if (!ADDRESS_PATTERN.test(input.walletAddress))
        throw new Error("Native user login signing requires the challenge wallet address");
      const activeWallet = deps.activeWallet();
      if (
        activeWallet === undefined ||
        activeWallet.toLowerCase() !== input.walletAddress.toLowerCase()
      )
        throw new Error("Native user login signing requires the active wallet");
      if (input.requestId !== undefined && input.requestId !== input.challengeId)
        throw new Error("Native user login signing refuses a mismatched request id");

      // 原生要的 requestId 就是将被兑换的挑战 ID；消息里的 Request ID 必须与它相符（原生再核一次）。
      const signature = await deps.signLogin(
        input.walletAddress as Address,
        input.message,
        input.challengeId,
      );
      if (!SIGNATURE_PATTERN.test(signature))
        throw new Error("Native user login signing returned a non-signature value");
      return signature as `0x${string}`;
    },
    isCancellation(error) {
      // 取消 = 钱包错误的 userRejected 档（金库确认面取消也在这一档）；其余按真实故障。
      return classifyWalletError(error) === "userRejected";
    },
  };
}

/**
 * 生产单例：iOS / Android 之外为 `null`（controller 的 `loginAvailable` 随之为 false，不展示点了也没用的入口）。
 * testnet 之外的拒绝在调用时判定（构建期原生环境也独立拒绝，两层都失败关闭）。
 */
export const userLoginSigner: UserLoginSigner | null = nativeLoginSupported
  ? createRestrictedUserLoginSigner({
      platform: Platform.OS,
      network: () => platformRuntime.network.getCurrentNetwork(),
      activeWallet: () => activeAccountStore.read()?.address,
      signLogin: signLoginWithVault,
    })
  : null;
