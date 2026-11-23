import type { Hex } from "viem";

import { asAddress, normalizeAddress, type Address } from "@sigla/shared-kernel";

import { toKeyVaultError } from "./keyVaultError";

// 建号即登录的金库门面（SIG-232，ADR-0362 §2–§3）：新地址加进本机的那一次原生确认（意图「添加账户并登录 Sigla」，一次
// user presence）顺带签发 Sigla 登录预授权——仅限该 master 地址、仅一次、60 s、只用于 SIWE 登录；壳随后取挑战，凭它签名，
// 不再弹第二次确认面。预授权与认证过的 context 只住在原生，JS 手里没有任何句柄：签名入口只收地址 + 登录原文 + 挑战 ID。
// iOS 先行；平台原生没有这组方法（Android 原生登录预授权未开放）⇒ 整个门面为 undefined，壳按「失败安静降级」走 Chats 门（决定 4）。

/** 原生模块上的这组方法（iOS `SiglaKeyVaultModule.swift`）。 */
export interface NativeSignInPreauthorizationMethods {
  deriveAccountWithSignIn(
    vaultId: string,
    index: number,
  ): Promise<{ address: string; signInAuthorized: boolean }>;
  confirmNewAccountSignIn(address: string): Promise<void>;
  signInWithPreauthorization(address: string, message: string, requestId: string): Promise<string>;
  discardLoginPreauthorization(): Promise<void>;
}

export interface DerivedAccountWithSignIn {
  /** 小写。 */
  readonly address: Address;
  /** 新地址已拿到登录预授权；false = 派生出的地址本就在金库里（不是新号），走 Chats 门兜底。 */
  readonly signInAuthorized: boolean;
}

export interface SignInPreauthorization {
  /**
   * 已有助记词下建账户：一次建号确认面 + 一次 user presence 完成派生（替代 `deriveAccount` 单独弹的系统认证），并为新地址签发预授权。
   * 取消 ⇒ `ERR_VAULT_USER_CANCELED`，什么都不派生。
   */
  deriveAccount(vaultId: string, index: number): Promise<DerivedAccountWithSignIn>;
  /**
   * 新建助记词 / 导入的末步：只认本进程刚新落金库、尚未换过预授权的那一个地址（一次性），否则 `ERR_VAULT_POLICY_REJECTED`
   * / `NotNewAccount`、不亮确认面。确认 ⇒ 签发预授权；取消 ⇒ `ERR_VAULT_USER_CANCELED`，账户照常在。
   */
  confirmNewAccount(address: string): Promise<void>;
  /**
   * 凭预授权签 Sigla 登录挑战（不弹确认面、不弹认证）。预授权一用即废（含被拒）：地址不符 / 原文不是本环境规范登录挑战 /
   * 超过 60 s / 已用过 ⇒ reject，之后只能回 Chats 门重新登录。没有预授权 ⇒ `ERR_VAULT_POLICY_REJECTED` / `NoLoginPreauthorization`。
   */
  signIn(address: string, message: string, challengeId: string): Promise<Hex>;
  /** 放弃暂存的预授权（降级 / 离开流程时调）。没有不算错。 */
  discard(): Promise<void>;
}

const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toKeyVaultError(error);
  }
}

function hasMethods(native: object): native is NativeSignInPreauthorizationMethods {
  const candidate = native as Partial<Record<keyof NativeSignInPreauthorizationMethods, unknown>>;
  return (
    typeof candidate.deriveAccountWithSignIn === "function" &&
    typeof candidate.confirmNewAccountSignIn === "function" &&
    typeof candidate.signInWithPreauthorization === "function" &&
    typeof candidate.discardLoginPreauthorization === "function"
  );
}

/** 平台原生缺这组方法 ⇒ undefined（能力未开放）。 */
export function createSignInPreauthorization(native: object): SignInPreauthorization | undefined {
  if (!hasMethods(native)) return undefined;
  return {
    deriveAccount: async (vaultId, index) => {
      const derived = await call(() => native.deriveAccountWithSignIn(vaultId, index));
      return {
        address: normalizeAddress(asAddress(derived.address)),
        signInAuthorized: derived.signInAuthorized,
      };
    },
    confirmNewAccount: (address) =>
      call(() => native.confirmNewAccountSignIn(normalizeAddress(asAddress(address)))),
    signIn: async (address, message, challengeId) => {
      const signature = await call(() =>
        native.signInWithPreauthorization(
          normalizeAddress(asAddress(address)),
          message,
          challengeId,
        ),
      );
      // 桥契约：65 B EIP-191 签名；形状不对宁可失败，不拿去兑换会话
      if (!SIGNATURE.test(signature))
        throw new Error("KeyVault: preauthorized login returned a malformed signature");
      return signature as Hex;
    },
    discard: () => call(() => native.discardLoginPreauthorization()),
  };
}
