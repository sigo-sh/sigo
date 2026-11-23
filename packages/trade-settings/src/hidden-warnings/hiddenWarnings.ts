/**
 * 可隐藏 warning 的身份与持久化键（SIGLA-404，契约由 SIGLA-337 AC4 定案）。
 *
 * 身份是结构化二元组 `{ warningId, scopeKey }`，序列化 `"<warningId>@<scopeKey>"`；全局
 * warning 的 `scopeKey` 恒为 `"*"`。`warningId` 是代码里声明的**字面量常量**——不是文案 /
 * msgid / 组件名，改文案不会让用户已有的隐藏失效。
 *
 * **持久化键必须带 network 段。** 官方靠 mainnet / testnet 两个域名天然隔离，我方不行：同一
 * origin 下用 localStorage `sigla.network` 切网络。裸全局键会让 testnet 隐藏掉的警告在 mainnet
 * 也消失，而 mainnet 是真钱。account **不进键**——跟随官方 `setGlobalValue` 的跨账户共享语义。
 *
 * registry 当前只有一条：新增第二个消费者要先过 SIGLA-337 的 taxonomy 分类（MANDATORY 的面
 * 一律不给隐藏能力）。
 */
import type { Network } from "@sigla/shared-kernel";

/** 已批准可隐藏的 warning 全集。 */
export const DISMISSIBLE_WARNING_IDS = ["chase.browserLifecycle"] as const;

export type DismissibleWarningId = (typeof DISMISSIBLE_WARNING_IDS)[number];

/** 全局（非 per-coin）warning 的 scope 占位。 */
export const GLOBAL_WARNING_SCOPE = "*";

export interface WarningIdentity {
  readonly warningId: DismissibleWarningId;
  readonly scopeKey: string;
}

/** Chase 浏览器生命周期风险横幅——全局、跨账户共享、按网络隔离。 */
export const CHASE_BROWSER_LIFECYCLE_WARNING: WarningIdentity = {
  warningId: "chase.browserLifecycle",
  scopeKey: GLOBAL_WARNING_SCOPE,
};

function isDismissibleWarningId(value: string): value is DismissibleWarningId {
  return (DISMISSIBLE_WARNING_IDS as readonly string[]).includes(value);
}

function isNetwork(value: string): value is Network {
  return value === "mainnet" || value === "testnet";
}

/** `"<network>:<warningId>@<scopeKey>"`——落 `sigla-trade-settings` 的那一条持久化键。 */
export function hiddenWarningKey(network: Network, identity: WarningIdentity): string {
  return `${network}:${identity.warningId}@${identity.scopeKey}`;
}

/**
 * 反解持久化键；无法解析或 registry 里没有的 id 一律判脏。
 *
 * 分隔取首个 `:` 与**末个** `@`：scopeKey 可含 `:`（HIP-3 identifier 形如 `felix:CRCL`），
 * 但 `warningId` 两者皆不含。
 */
export function parseHiddenWarningKey(
  key: string,
): { readonly network: Network; readonly identity: WarningIdentity } | null {
  const networkEnd = key.indexOf(":");
  if (networkEnd <= 0) return null;
  const network = key.slice(0, networkEnd);
  if (!isNetwork(network)) return null;

  const rest = key.slice(networkEnd + 1);
  const scopeStart = rest.lastIndexOf("@");
  if (scopeStart <= 0) return null;
  const warningId = rest.slice(0, scopeStart);
  const scopeKey = rest.slice(scopeStart + 1);
  if (scopeKey.length === 0 || !isDismissibleWarningId(warningId)) return null;

  return { network, identity: { warningId, scopeKey } };
}

/** 从持久化快照恢复；非数组、非字符串、脏键与重复键全部丢掉。 */
export function recoverHiddenWarningKeys(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const keys = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    if (parseHiddenWarningKey(entry) === null) continue;
    keys.add(entry);
  }
  return [...keys];
}

export function isWarningHidden(
  keys: readonly string[],
  network: Network,
  identity: WarningIdentity,
): boolean {
  return keys.includes(hiddenWarningKey(network, identity));
}

export function withHiddenWarning(
  keys: readonly string[],
  network: Network,
  identity: WarningIdentity,
): readonly string[] {
  const key = hiddenWarningKey(network, identity);
  return keys.includes(key) ? keys : [...keys, key];
}

/** 恢复动作：只清当前网络名下的隐藏，另一网络原样保留。 */
export function withoutNetworkHiddenWarnings(
  keys: readonly string[],
  network: Network,
): readonly string[] {
  return keys.filter((key) => parseHiddenWarningKey(key)?.network !== network);
}

/** 当前网络下被隐藏的条数——设置面的「None hidden / N hidden」与恢复按钮的 enabled 态都从这里派生，不另存真相源。 */
export function countHiddenWarningsOnNetwork(keys: readonly string[], network: Network): number {
  return keys.filter((key) => parseHiddenWarningKey(key)?.network === network).length;
}
