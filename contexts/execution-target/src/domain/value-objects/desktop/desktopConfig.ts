import { z } from "zod";

import { financeSitesOf } from "../../tools/desktop/desktopFinanceSites";

// KV `BOT_CONFIG.desktop`（规格 `docs/bot/desktop-node.md` §11，ADR-0266 §4–§5 / ADR-0271 §5 / ADR-0273 §6 / ADR-0274 §1）：
// 桌面节点的运维开关。现读、≤ 60 s 生效。
//
// - 缺键（KV 里没有 `desktop`）= 全部用缺省，放行；
// - 读失败（`undefined`）或整体形状不对 = fail-closed：急停、四类全停、`minAppVersion` 拒绝一切版本；
// - 整体形状对、单个键不对 = 只让那个键按 §11「失败时」一列取值（`enabled` → 关、`disabledCapabilities` → 四类全停、
//   `minAppVersion` → 拒绝、`maxNodesPerOwner` / 并发 → 缺省）。
//
// 零运行时依赖之外只用 zod：经 `/server` 门进 apps/bot。

export const DESKTOP_CAPABILITIES = ["browser", "files", "shell", "gui"] as const;
export type DesktopCapability = (typeof DESKTOP_CAPABILITIES)[number];

export const DEFAULT_MAX_NODES_PER_OWNER = 10;
/** 每台并发在途调用 / 其中 Routine 来源（ADR-0267 §7）。 */
export const DEFAULT_NODE_CONCURRENCY = 2;
export const DEFAULT_NODE_ROUTINE_CONCURRENCY = 1;

/** 最低 App 版本：没设 / 设了某版 / 设坏了（坏值 = 拒绝一切版本，§11）。 */
export type MinAppVersion =
  | { readonly kind: "none" }
  | { readonly kind: "min"; readonly version: string }
  | { readonly kind: "reject_all" };

export interface DesktopConfig {
  /** 运维急停：关时节点连接以 `4003` 断开，工具回 `desktop_unavailable`。 */
  readonly enabled: boolean;
  readonly maxNodesPerOwner: number;
  readonly disabledCapabilities: readonly DesktopCapability[];
  readonly minAppVersion: MinAppVersion;
  readonly nodeConcurrency: number;
  readonly nodeRoutineConcurrency: number;
  /** H1 资金类名单的 KV 追加项（随包底线在 `desktopFinanceSites`；只能追加，坏值 = 不追加）。 */
  readonly financeSites: readonly string[];
}

export const DEFAULT_DESKTOP_CONFIG: DesktopConfig = {
  enabled: true,
  maxNodesPerOwner: DEFAULT_MAX_NODES_PER_OWNER,
  disabledCapabilities: [],
  minAppVersion: { kind: "none" },
  nodeConcurrency: DEFAULT_NODE_CONCURRENCY,
  nodeRoutineConcurrency: DEFAULT_NODE_ROUTINE_CONCURRENCY,
  financeSites: [],
};

const FAIL_CLOSED_DESKTOP_CONFIG: DesktopConfig = {
  enabled: false,
  maxNodesPerOwner: DEFAULT_MAX_NODES_PER_OWNER,
  disabledCapabilities: DESKTOP_CAPABILITIES,
  minAppVersion: { kind: "reject_all" },
  nodeConcurrency: DEFAULT_NODE_CONCURRENCY,
  nodeRoutineConcurrency: DEFAULT_NODE_ROUTINE_CONCURRENCY,
  financeSites: [],
};

/** 外壳：只认 `v: 1` 的对象；各键逐个另判，单键坏不连坐别的键。 */
const DesktopConfigEnvelopeSchema = z.looseObject({ v: z.literal(1) });

const SEMVER = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:[-+][0-9A-Za-z.-]{1,64})?$/;

/** §11 全部键；`financeSites` 的匹配规则在 `desktopFinanceSites`（H1），这里只解码成列表。 */
export function desktopConfigOf(raw: unknown): DesktopConfig {
  if (raw === null) return DEFAULT_DESKTOP_CONFIG;
  const envelope = DesktopConfigEnvelopeSchema.safeParse(raw);
  if (!envelope.success) return FAIL_CLOSED_DESKTOP_CONFIG;
  const value = envelope.data as Record<string, unknown>;
  return {
    enabled: keyOf(value, "enabled", z.boolean(), true, false),
    maxNodesPerOwner: keyOf(
      value,
      "maxNodesPerOwner",
      z.int().min(1).max(100),
      DEFAULT_MAX_NODES_PER_OWNER,
      DEFAULT_MAX_NODES_PER_OWNER,
    ),
    disabledCapabilities: keyOf(
      value,
      "disabledCapabilities",
      z.array(z.enum(DESKTOP_CAPABILITIES)).max(DESKTOP_CAPABILITIES.length).readonly(),
      [],
      DESKTOP_CAPABILITIES,
    ),
    minAppVersion: minAppVersionOf(value),
    nodeConcurrency: keyOf(
      value,
      "nodeConcurrency",
      z.int().min(1).max(8),
      DEFAULT_NODE_CONCURRENCY,
      DEFAULT_NODE_CONCURRENCY,
    ),
    nodeRoutineConcurrency: keyOf(
      value,
      "nodeRoutineConcurrency",
      z.int().min(0).max(8),
      DEFAULT_NODE_ROUTINE_CONCURRENCY,
      DEFAULT_NODE_ROUTINE_CONCURRENCY,
    ),
    // 名单坏值不连坐：不追加（「KV 读不到用底线」，§11）。
    financeSites: financeSitesOf(value["financeSites"]),
  };
}

function keyOf<T>(
  value: Record<string, unknown>,
  key: string,
  schema: z.ZodType<T>,
  missing: T,
  invalid: T,
): T {
  if (!(key in value) || value[key] === undefined) return missing;
  const parsed = schema.safeParse(value[key]);
  return parsed.success ? parsed.data : invalid;
}

function minAppVersionOf(value: Record<string, unknown>): MinAppVersion {
  const raw = value["minAppVersion"];
  if (raw === undefined || raw === null) return { kind: "none" };
  return typeof raw === "string" && SEMVER.test(raw)
    ? { kind: "min", version: raw }
    : { kind: "reject_all" };
}

/** App 版本是否准入：按 `major.minor.patch` 数值比较（预发布后缀不参与）；版本串不认识时，只要设了下限就拒。 */
export function appVersionAllowed(minAppVersion: MinAppVersion, appVersion: string): boolean {
  if (minAppVersion.kind === "none") return true;
  if (minAppVersion.kind === "reject_all") return false;
  const have = versionParts(appVersion);
  const need = versionParts(minAppVersion.version);
  if (have === null || need === null) return false;
  for (let index = 0; index < 3; index += 1) {
    const left = have[index]!;
    const right = need[index]!;
    if (left !== right) return left > right;
  }
  return true;
}

function versionParts(version: string): readonly [number, number, number] | null {
  const match = SEMVER.exec(version);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}
