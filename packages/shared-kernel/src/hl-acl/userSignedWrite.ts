/**
 * userSignedWrite — 用户自签（EIP-712 user-signed）写动作的落地口径分类，唯一出口。
 *
 * 覆盖 `sendAsset` / `usdClassTransfer` / `cDeposit` / `cWithdraw` / `tokenDelegate` /
 * `vaultTransfer` / `withdraw3` 等经 SDK ExchangeClient 发出的动作。HL 重新签名会带新 nonce，
 * 链上算一笔**独立**的新动作、不去重
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets），
 * 所以「超时 / socket 断」不能当普通失败让用户再点一次——那可能是第二笔真实转账。
 *
 * 判据是失败**发生的位置**，不是异常文本：
 * - `preDispatch`：签名 / 钱包 / 链切换 / SDK 参数校验，都在 POST 之前 ⇒ 确定没发出去；
 * - `rejected`：HL 回了结构化拒绝包，或用 429 拒收 ⇒ 确定没成交；
 * - `ambiguous`：其余（socket 断、超时、未知）⇒ 请求可能已落到 HL，结果未知。
 *
 * 只依据 HL 协议与传输层的错误形态，不含任何领域不变量（ADR-0102：按 packages 放）。
 * 不用 `instanceof ApiRequestError`：下游 context 的发布契约不依赖 nktkas SDK 类型，按 `name`
 * 与回包形状判，判错的方向也安全——漏判只会退回 `ambiguous`。
 */

export type UserSignedWriteFailureKind = "preDispatch" | "rejected" | "ambiguous";

/** 已标注落地口径的用户自签写失败；未标注的错误一律按「未知」处理。 */
export class UserSignedWriteError extends Error {
  override readonly name = "UserSignedWriteError";
  readonly kind: UserSignedWriteFailureKind;

  constructor(kind: UserSignedWriteFailureKind, message: string, options?: ErrorOptions) {
    super(message, options);
    this.kind = kind;
  }
}

export interface DispatchUserSignedWriteOptions {
  /**
   * 宿主补充的「确定在 POST 之前失败」判据（例如钱包拒签、切链失败的 context 级分类）。
   * 返回 true 只会把失败归入 `preDispatch`；内置判据永远生效。
   */
  readonly isPreDispatchFailure?: (error: unknown) => boolean;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isNativeResponse(value: unknown): boolean {
  return typeof Response === "function" && value instanceof Response;
}

/**
 * HL 是否**明确答复过**这一笔：SDK 的 `ApiRequestError` 把 HL 的结构化回包（`{status:"err"…}`）
 * 挂在 `response` 上；`HttpRequestError` 挂的是原生 `Response`，那是「没进业务处理」的传输层失败。
 *
 * 认的是 HL 回包**自己的形状**而不是「有个 response 字段」：任意代理 / 重试包装器挂个对象上去
 * 就被读成「HL 明确拒绝了」= 谎报可安全重试，而这是唯一绝不能猜错的那一档。形状对不上就 fail
 * closed。
 */
export function hasHyperliquidResponseBody(error: unknown): boolean {
  if (!isRecord(error)) return false;
  const response = error["response"];
  if (!isRecord(response) || isNativeResponse(response)) return false;
  return typeof response["status"] === "string";
}

/** HL 用 429 **拒收**了请求——服务端根本没进业务处理，等价于确定没成交。其余非 2xx 不在此列。 */
export function isRateLimitRefusal(error: unknown): boolean {
  if (!isRecord(error)) return false;
  const response = error["response"];
  return isNativeResponse(response) && (response as Response).status === 429;
}

/** 确定发生在 POST 之前的错误名（签名 / 链切换 / 参数校验 / 钱包拒签）。 */
const PRE_DISPATCH_ERROR_NAMES = new Set([
  "ChainSwitchError",
  "ValidationError",
  "AbstractWalletError",
  "UserRejectedRequestError",
  // account master signer 拿到非 hex 签名（`createUncheckedWalletSigner`）。
  "NonHexSignatureError",
  // 本地钱包金库签名策略拒签：原生不亮确认面、一签不出（account `createVaultMasterWallet`，SIGLA-1504）。
  "SigningPolicyRejectedError",
]);

/** EIP-1193 `4001` = 用户在钱包里拒签。沿 `cause` 链找，最多 8 层防环。 */
function hasUserRejectionCode(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && isRecord(current); depth += 1) {
    if (current["code"] === 4001) return true;
    current = current["cause"];
  }
  return false;
}

function isBuiltInPreDispatchFailure(error: unknown): boolean {
  if (hasUserRejectionCode(error)) return true;
  return isRecord(error) && typeof error["name"] === "string"
    ? PRE_DISPATCH_ERROR_NAMES.has(error["name"])
    : false;
}

/** 纯分类：把一次失败映射到落地口径。 */
export function classifyUserSignedWriteFailure(
  error: unknown,
  options: DispatchUserSignedWriteOptions = {},
): UserSignedWriteFailureKind {
  if (error instanceof UserSignedWriteError) return error.kind;
  if (isBuiltInPreDispatchFailure(error) || options.isPreDispatchFailure?.(error) === true) {
    return "preDispatch";
  }
  if (hasHyperliquidResponseBody(error) || isRateLimitRefusal(error)) return "rejected";
  return "ambiguous";
}

/** 把一次 wire 调用的失败标注成落地口径并重新抛出 {@link UserSignedWriteError}。 */
export async function dispatchUserSignedWrite<T>(
  call: () => Promise<T>,
  options: DispatchUserSignedWriteOptions = {},
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof UserSignedWriteError) throw error;
    const message = error instanceof Error ? error.message : "User-signed write failed";
    throw new UserSignedWriteError(classifyUserSignedWriteFailure(error, options), message, {
      cause: error,
    });
  }
}

/**
 * 壳消费的落地口径：`notSubmitted` 才允许「安全重试」，`unknown` 必须要求用户先核余额 / 记录。
 * 不认识的错误 fail closed 到 `unknown`——别把可能已出账的写动作讲成「没提交」。
 */
export type UserSignedWriteDisposition = "notSubmitted" | "unknown";

export function userSignedWriteDisposition(error: unknown): UserSignedWriteDisposition {
  if (error instanceof UserSignedWriteError) {
    return error.kind === "ambiguous" ? "unknown" : "notSubmitted";
  }
  return "unknown";
}

/**
 * 「结果未确认」：HL 可能已受理这一笔。壳据此禁用同一表单的一键重发，并引导用户核对余额 / 记录。
 * 只认已标注的 `ambiguous`——校验类 `RangeError` 等未经 dispatch 的错误不算，免得误锁表单。
 */
export function isAmbiguousUserSignedWrite(error: unknown): boolean {
  return error instanceof UserSignedWriteError && error.kind === "ambiguous";
}
