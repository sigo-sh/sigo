/**
 * secureClient — beta `@polymarket/client` 的 **`SecureClient` 唯一构造点**。
 *
 * 🔴 **本目录（`infrastructure/secure-client/`）是 beta 包在全仓的唯一落脚点**（ADR-0067 决策 3 的
 * 风险分层，目录名由 ADR-0082 **部分** supersede）：beta 的失败模式被关在「与用户钱包的可写会话」里，
 * 永远碰不到「签错一笔单」（订单热路径吃 stable 的 `clob-client-v2`）。**别处禁止 import 它**
 * （eslint `BETA_SDK_IMPORT_BAN` 强制，白名单仍只有**一条**路径）。
 *
 * 📌 **目录按 SDK 自己的名词命名，边界即自解释**：原名 `setup/` 编码的是「Enable Trading 的两步」这个
 * *用途*，而同一个 client 现在还要承担提现转账 ⇒ 用途名会立刻变成半真。`secure-client` 说的是**里面
 * 装的是什么**（`SecureClient` 的构造与它的写动作），新增一种写能力不必改名。
 * **风险分层本身一字未改**——beta 仍不碰订单热路径。
 *
 * 🔴 **value 全走 dynamic import**（`import()`）——beta 因此不进主 chunk，冷路径物理兑现；type 用
 * `import type`（编译期擦除，不入包）。
 *
 * gasless 写动作经 `remoteBuilderSigning({url})` 打我们的 CF Worker 签名端点（ADR-0068）：builder 密钥
 * 留服务端、每请求 HMAC，客户端一个字节都不碰它。该端点带 **users 会话门**（未登录 → 401），故每次
 * 请求要附 `Authorization: Bearer <users 会话 token>`——token 由壳注入的 `getAccessToken` 现取。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { SecureClient } from "@polymarket/client";
import type { WalletClient } from "viem";

import type { Address, ApiConfig } from "@sigla/shared-kernel";

import { builderSignEndpoint as builderSignDescriptor } from "../../contract";

/** 签名端点（ADR-0068 的 CF Worker）路径：由契约描述符给（SDK 自己发请求，不经契约客户端）。 */
export const BUILDER_SIGN_PATH = builderSignDescriptor.path;

/**
 * 签名端点实际 URL：origin 取自调用方传入的平台运行时 `api`（ADR-0083 D8），逐次现读。
 * 未注入 = 根相对路径，SDK `remoteBuilderSigning` 支持这形态。
 */
export function builderSignEndpoint(api: ApiConfig): string {
  return api.resolveUrl(BUILDER_SIGN_PATH);
}

/**
 * 取当前 users 会话 Bearer token（壳注入；未登录 → `null`）。签名端点的会话门凭它放行。
 * 平台中立：token 从哪来（壳的 users 会话）本层不关心。
 */
export type GetAccessToken = () => Promise<string | null>;

/**
 * 造一个 `SecureClient`（beta SDK 的真实构造 ⇒ dynamic import，不进主 chunk）。
 *
 * **部署顺带解决**：`createSecureClient` 在钱包未部署时**内联**发 `WALLET-CREATE`（零签名、Polymarket
 * 出 gas，且 SDK 内部 poll 到 `STATE_CONFIRMED` 才返回，ADR-0067 决策 5）⇒ 会话建立即「账户已部署」，
 * 任何写动作（approve / 提现转账）都不需要一个独立的 deploy 步骤。
 * 已部署时它先查 `isWalletDeployed` ⇒ **不重复部署**（幂等）。
 */
export async function buildSecureClient(
  api: ApiConfig,
  getWalletClient: () => Promise<WalletClient>,
  activeWallet: Address,
  getAccessToken: GetAccessToken,
): Promise<SecureClient> {
  const [walletClient, { createSecureClient, remoteBuilderSigning, production }, { signerFrom }] =
    await Promise.all([
      getWalletClient(),
      import("@polymarket/client"),
      import("@polymarket/client/viem"),
    ]);
  return createSecureClient({
    signer: signerFrom(walletClient),
    environment: production,
    // 显式指定 active（与 selectActiveAccount 同一钱包）——不靠 SDK 默认推导，免分叉。
    wallet: activeWallet,
    // gasless 写动作 = 我们的签名端点（密钥留服务端，ADR-0068）。
    apiKey: remoteBuilderSigning({
      url: builderSignEndpoint(api),
      // 🔴 **thunk 而非固定值**：SDK 每次请求现调它（实读 SDK 每请求 `await` 一次），故 token 过期
      // 会自动换新的。写成一次性快照的话，长会话跑到 token 过期就开始 401。
      headers: async () => {
        const token = await getAccessToken();
        if (!token) {
          // 端点会返 401；在这里先炸，用户拿到的是「请重新登录」而不是一句无解的失败。
          throw new Error("This Polymarket action requires a signed-in session.");
        }
        return { Authorization: `Bearer ${token}` };
      },
    }),
  });
}
