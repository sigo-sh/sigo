import { compareSemver, isSemver, NATIVE_PLATFORMS, type NativePlatform } from "./appVersion";
import {
  CLIENT_NETWORKS,
  isClientNetwork,
  type ClientNetwork,
  type ClientVersionPolicy,
} from "./policy";

/**
 * 发布版本表（ADR-0319 §6，ADR-0368：同版本可重复发布，台账按「每次出包一条」记）：mobile 由 `ship:build` 出商店包时追加，
 * desktop 由 desktop-release workflow 追加。形状与 `scripts/release/contract-compat.mjs` 的 `windowReleases` 共用：
 * `{ releases: [{ platform, version, date, sha, network }] }`（`date` = `YYYY-MM-DD`，UTC）。
 */

export interface ClientRelease {
  readonly platform: NativePlatform;
  readonly version: string;
  readonly date: string;
  readonly sha: string;
  readonly network: ClientNetwork;
}

/** 支持窗口（ADR-0319 §6，落地修订 ADR-0357）：「最近 2 个发布版本或 45 天，取长」。 */
export const SUPPORT_WINDOW_RECENT_VERSIONS = 2;
export const SUPPORT_WINDOW_DAYS = 45;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA_RE = /^[0-9a-f]{40}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseClientReleases(raw: unknown): readonly ClientRelease[] {
  const entries = isRecord(raw) ? raw["releases"] : undefined;
  if (!Array.isArray(entries)) throw new Error("releases.json 须形如 { releases: [...] }");
  return entries.map((entry: unknown, index) => {
    const where = `releases.json 第 ${index + 1} 条`;
    if (!isRecord(entry)) throw new Error(`${where} 须是对象`);
    const { platform, version, date, sha, network } = entry;
    if (!(NATIVE_PLATFORMS as unknown[]).includes(platform))
      throw new Error(`${where}：platform 须是 ios / android / desktop`);
    if (typeof version !== "string" || !isSemver(version))
      throw new Error(`${where}：version 须是 x.y.z`);
    if (typeof date !== "string" || !DATE_RE.test(date) || Number.isNaN(Date.parse(date)))
      throw new Error(`${where}：date 须是 YYYY-MM-DD`);
    if (typeof sha !== "string" || !SHA_RE.test(sha)) throw new Error(`${where}：sha 须是 40 位`);
    if (!isClientNetwork(network)) throw new Error(`${where}：network 须是 mainnet / testnet`);
    return { platform: platform as NativePlatform, version, date, sha, network };
  });
}

/**
 * 某网某平台的下限**最高能抬到哪**：「最近第 2 个发布版本」与「45 天前及更早里最新的那个发布版本」中较旧者
 *（只有 1 个发布版本时第一项取它本身；没有 45 天前的版本时只看第一项）。没有任何发布记录 = `null`（无约束）。
 */
export function supportWindowCeiling(
  releases: readonly ClientRelease[],
  network: ClientNetwork,
  platform: NativePlatform,
  now: Date,
): string | null {
  const mine = releases
    .filter((entry) => entry.network === network && entry.platform === platform)
    .sort((a, b) => compareSemver(b.version, a.version));
  if (mine.length === 0) return null;
  const candidates: string[] = [
    (mine[SUPPORT_WINDOW_RECENT_VERSIONS - 1] ?? mine[mine.length - 1]!).version,
  ];
  const cutoff = now.getTime() - SUPPORT_WINDOW_DAYS * 24 * 3600 * 1000;
  const aged = mine.find((entry) => Date.parse(entry.date) <= cutoff);
  if (aged !== undefined) candidates.push(aged.version);
  return candidates.sort(compareSemver)[0]!;
}

/**
 * CI 闸：下限不越支持窗口（越界只在写了 `emergency.reason` 时放行）。返回红项，空 = 绿。
 * 版本重复不再算红（ADR-0368）：台账记的是每次出包，同版本多 sha 由支持窗口按 semver 排序 + sha 去重消化。
 */
export function checkPolicyWindow(
  policy: ClientVersionPolicy,
  releases: readonly ClientRelease[],
  now: Date,
): string[] {
  const problems: string[] = [];
  for (const network of CLIENT_NETWORKS)
    for (const platform of NATIVE_PLATFORMS) {
      const floor = policy[network][platform];
      const ceiling = supportWindowCeiling(releases, network, platform, now);
      if (ceiling === null || compareSemver(floor, ceiling) <= 0) continue;
      if (policy.emergency !== undefined) continue;
      problems.push(
        `policy.json：${network}.${platform} = ${floor} 高于支持窗口允许的 ${ceiling}` +
          `（最近 ${SUPPORT_WINDOW_RECENT_VERSIONS} 个版本或 ${SUPPORT_WINDOW_DAYS} 天取长）；紧急强升须写 emergency.reason`,
      );
    }
  return problems;
}
