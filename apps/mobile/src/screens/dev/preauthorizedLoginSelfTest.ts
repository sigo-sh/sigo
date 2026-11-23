// 建号登录预授权自检（dev-only，SIG-232 第一刀实测）：活跃本机助记词下派生一个新账户（一次建号确认面 + 一次 user presence）
// → 联网向真实 User API 取这个新地址的挑战 → 凭预授权 + 同一个已认证 LAContext 签 SIWE（不再弹确认面）→ 兑换会话 →
// GET /me 核对 → 尽力退出；再拿一份新挑战证明预授权一用即废。各段耗时写进结果，用来判断 LAContext 跨网络往返是否失效。
//
// 派生用高位随机 index（1000–9999），不进账户注册表，不碰用户已有账户；派生出的 key 留在金库里（删 key 要再过一次认证，会混进
// 「只一次 Face ID」的观察），dev 包里无害。会话凭据只活在局部变量里，结束即 DELETE。
import { activeSavedAccount } from "@sigla/account/shell";
import { asAddress, normalizeAddress, type Address } from "@sigla/shared-kernel";

import type { SignInPreauthorization } from "../../../modules/sigla-key-vault/src";
import type { SelfTestCheck } from "./keyVaultSelfTest";
import { errorDetail, isRecord, type UserLoginSelfTestDeps } from "./userLoginSelfTest";

const USER_API_PATH = "/api/user/v1";
const ACCESS_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface PreauthorizedLoginSelfTestDeps extends Pick<
  UserLoginSelfTestDeps,
  "platform" | "apiOrigin" | "accounts" | "fetch" | "now"
> {
  /** 原生没有这组方法（Android）⇒ undefined。 */
  readonly signInPreauthorization: SignInPreauthorization | undefined;
  /** 派生 index（测试注入固定值）。 */
  readonly randomIndex: () => number;
}

interface Challenge {
  readonly challengeId: string;
  readonly message: string;
}

export async function runPreauthorizedLoginSelfTest(
  deps: PreauthorizedLoginSelfTestDeps,
): Promise<SelfTestCheck[]> {
  const id = "preauth-login";
  const vault = deps.signInPreauthorization;
  if (vault === undefined)
    return [{ id, pass: false, detail: `建号登录预授权未开放（${deps.platform}）` }];
  const account = activeSavedAccount(deps.accounts());
  if (account?.source.kind !== "localSeed")
    return [{ id, pass: false, detail: "需要活跃的本机助记词账户" }];
  if (!deps.apiOrigin) return [{ id, pass: false, detail: "未配置 User API origin" }];
  const api = `${deps.apiOrigin}${USER_API_PATH}`;

  const request = async (path: string, init: RequestInit, token?: string): Promise<unknown> => {
    const response = await deps.fetch(`${api}${path}`, {
      ...init,
      headers: {
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
    });
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path} → ${response.status}`);
    return body;
  };
  const challengeFor = async (walletAddress: Address): Promise<Challenge> => {
    const body = await request("/auth/challenges", {
      method: "POST",
      body: JSON.stringify({ walletAddress }),
    });
    if (!isRecord(body) || typeof body.challengeId !== "string" || typeof body.message !== "string")
      throw new Error("挑战响应形状不对");
    return { challengeId: body.challengeId, message: body.message };
  };

  const index = deps.randomIndex();
  let token: string | undefined;
  try {
    const started = deps.now();
    const derived = await vault.deriveAccount(account.source.vaultId, index);
    const confirmedAt = deps.now();
    if (!derived.signInAuthorized)
      return [{ id, pass: false, detail: `index ${index} 已在金库里，未签发预授权` }];
    const challenge = await challengeFor(derived.address);
    const challengedAt = deps.now();
    const signature = await vault.signIn(derived.address, challenge.message, challenge.challengeId);
    const signedAt = deps.now();
    const session = await request("/auth/session", {
      method: "POST",
      body: JSON.stringify({ challengeId: challenge.challengeId, signature }),
    });
    if (
      !isRecord(session) ||
      typeof session.accessToken !== "string" ||
      !ACCESS_TOKEN.test(session.accessToken)
    )
      throw new Error("会话响应形状不对");
    token = session.accessToken;
    const me = await request("/me", { method: "GET" }, token);
    if (!isRecord(me) || typeof me.walletAddress !== "string") throw new Error("/me 响应形状不对");
    const matches = normalizeAddress(asAddress(me.walletAddress)) === derived.address;

    // 一用即废：同一张预授权拿新挑战再签必须拒
    const again = await challengeFor(derived.address);
    const reuse = await vault.signIn(derived.address, again.message, again.challengeId).then(
      () => "signed again",
      (error: unknown) => errorDetail(error),
    );
    const reuseRejected = reuse === "ERR_VAULT_POLICY_REJECTED NoLoginPreauthorization";
    return [
      {
        id,
        pass: matches,
        detail: matches
          ? `derived=${derived.address} index=${index} confirm+derive=${confirmedAt - started}ms ` +
            `challenge round trip=${challengedAt - confirmedAt}ms sign=${signedAt - challengedAt}ms ` +
            `confirm→sign=${signedAt - confirmedAt}ms (same LAContext)`
          : `/me 地址 ${me.walletAddress} ≠ 派生地址 ${derived.address}`,
      },
      { id: "preauth-login-single-use", pass: reuseRejected, detail: reuse },
    ];
  } catch (error) {
    return [{ id, pass: false, detail: `index=${index} ${errorDetail(error)}` }];
  } finally {
    await vault.discard().catch(() => undefined);
    if (token !== undefined) {
      const credential = token;
      token = undefined;
      await request("/auth/session", { method: "DELETE" }, credential).catch(() => undefined);
    }
  }
}

/** 老账户换不到预授权：活跃账户不是本进程刚新落金库的 ⇒ 不亮确认面、直接拒。 */
export async function runPreauthorizationRejections(
  deps: PreauthorizedLoginSelfTestDeps,
): Promise<SelfTestCheck[]> {
  const id = "preauth-not-new-account";
  const vault = deps.signInPreauthorization;
  const account = activeSavedAccount(deps.accounts());
  if (vault === undefined || account === undefined)
    return [{ id, pass: false, detail: "需要预授权能力 + 活跃账户" }];
  const started = deps.now();
  const outcome = await vault.confirmNewAccount(account.address).then(
    () => "confirmed",
    (error: unknown) => errorDetail(error),
  );
  const noPreauthorization = await vault.signIn(account.address, "m", "c").then(
    () => "signed",
    (error: unknown) => errorDetail(error),
  );
  return [
    {
      id,
      pass: outcome === "ERR_VAULT_POLICY_REJECTED NotNewAccount",
      detail: `${outcome} in ${deps.now() - started}ms`,
    },
    {
      id: "preauth-none-pending",
      pass: noPreauthorization === "ERR_VAULT_POLICY_REJECTED NoLoginPreauthorization",
      detail: noPreauthorization,
    },
  ];
}
