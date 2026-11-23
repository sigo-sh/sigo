// 建号即登录的壳侧编排（ADR-0362，SIG-233）：新地址加进本机的三个入口（已有助记词下建账户 / 新建助记词 / 导入）建完号后
// 共用这一条：金库登录预授权（那一次原生确认面签发）→ 等会话控制器绑到新账户 → 经同一个 `mobileUserSession.login()` 兑换会话
// （与 Profile / Bot 同一条会话），签名走预授权、不再弹第二次确认面。
// 🔒 任何失败（取消 / 超时 / 断网 / 平台或网络未开放 / 预授权已用）一律安静降级：不抛、不重试，账户照常在，Chats「Sign in to Sigla」门兜底（决定 4）。
import type { Address } from "@sigla/shared-kernel";

import { SiglaKeyVault } from "../../../modules/sigla-key-vault/src";
import { withPreauthorizedLogin } from "../user-session/nativeLoginSigner";
import { mobileUserSession } from "./mobileUserSession";
import { isProfileCapabilityAvailable } from "./profileCapability";
import { userLoginSigner } from "./userLoginSigner";

/** 会话控制器绑定新账户 + 读完本机存储（恢复）的等待上限；预授权 60 s 有效，后台登录（含等待）整体限 45 s。 */
const SETTLE_TIMEOUT_MS = 5_000;
const LOGIN_TIMEOUT_MS = 45_000;

/** 本平台 / 网络 / 构建能不能建号即登录（决定 4 的 `nativeLoginAvailability === "ready"` + 原生预授权）。不能 ⇒ 不亮新确认面。 */
export function accountCreationSignInAvailable(): boolean {
  return (
    SiglaKeyVault.signInPreauthorization !== undefined &&
    userLoginSigner !== null &&
    isProfileCapabilityAvailable()
  );
}

export type NewAccountPreauthorization =
  /** 派生入口：建号确认面已签发（`DeriveLocalAccountOutcome.signInAuthorized`）。 */
  | "granted"
  /** 新建助记词 / 导入：账户已在金库里，这里再弹一次建号确认面换预授权。 */
  | "confirm";

/** 等控制器绑到 `address` 并停在 `signed-out`（恢复读完、没有旧会话）；超时 / 已有会话 / 绑到别处 ⇒ false。 */
function settledSignedOut(address: Address): Promise<boolean> {
  const target = address.toLowerCase();
  return new Promise((resolve) => {
    let unsubscribe: () => void = () => undefined;
    const timer = setTimeout(() => finish(false), SETTLE_TIMEOUT_MS);
    function finish(result: boolean) {
      clearTimeout(timer);
      unsubscribe();
      resolve(result);
    }
    function check() {
      const snapshot = mobileUserSession.snapshot();
      if (snapshot.walletAddress !== target) return;
      if (snapshot.status === "signed-out") finish(true);
      else if (snapshot.status === "ready" || snapshot.status === "unavailable") finish(false);
    }
    unsubscribe = mobileUserSession.subscribe(check);
    check();
  });
}

/** 后台登录的句柄：壳不等它（导航即时），只供测试 / 诊断等到结局。 */
export interface AccountCreationSignIn {
  readonly done: Promise<void>;
}

const IDLE: AccountCreationSignIn = { done: Promise.resolve() };

/** 建号流程没走到登录（派生被拒 / 满额 / 抛错）时放弃可能已签发的预授权，不让认证过的 context 在原生里留满 60 s。 */
export function discardAccountCreationSignIn(): Promise<void> {
  const vault = SiglaKeyVault.signInPreauthorization;
  return vault === undefined ? Promise.resolve() : vault.discard().catch(() => undefined);
}

/**
 * 只等预授权那一步（`confirm` 时是用户自己节奏的原生确认面，可取消）；之后的「等绑定 → 兑换会话」放后台、不阻塞导航，
 * 结局只体现在会话状态上（成功 ⇒ Chats 门自然变已登录）。活跃账户在途中换掉 ⇒ 立即中止并放弃预授权。
 */
export async function signInAfterAccountCreation(
  address: Address,
  preauthorization: NewAccountPreauthorization,
): Promise<AccountCreationSignIn> {
  const vault = SiglaKeyVault.signInPreauthorization;
  if (vault === undefined || !accountCreationSignInAvailable()) {
    // 能力中途不可用：派生入口可能已签发预授权，一并放弃
    await discardAccountCreationSignIn();
    return IDLE;
  }
  try {
    if (preauthorization === "confirm") await vault.confirmNewAccount(address);
  } catch {
    // 安静降级（取消 / 预授权被拒）：Chats 门兜底
    await discardAccountCreationSignIn();
    return IDLE;
  }
  return { done: loginInBackground(address) };
}

async function loginInBackground(address: Address): Promise<void> {
  const target = address.toLowerCase();
  const stop = new AbortController();
  // Hermes 不一定有 `AbortSignal.timeout`
  const timer = setTimeout(() => stop.abort(), LOGIN_TIMEOUT_MS);
  // 控制器先绑到新账户（之前还挂着旧账户不算切走）；绑上后再换成别的地址 = 用户切走了
  let bound = false;
  function followActiveAccount() {
    const current = mobileUserSession.snapshot().walletAddress;
    if (current === target) bound = true;
    else if (bound) stop.abort();
  }
  const unsubscribe = mobileUserSession.subscribe(followActiveAccount);
  followActiveAccount();
  try {
    if (!(await settledSignedOut(address)) || stop.signal.aborted) return;
    // quiet：失败只回 signed-out、不留 error，Profile 不出错误横幅（决定 4）
    await withPreauthorizedLogin(address, () =>
      mobileUserSession.login(stop.signal, { quiet: true }),
    );
  } catch {
    // 安静降级（预授权被拒 / 网络）：Chats 门兜底
  } finally {
    clearTimeout(timer);
    unsubscribe();
    // 没用上（未走到签名 / 提前返回 / 中止）的预授权不留在原生里；没有不算错
    await discardAccountCreationSignIn();
  }
}
