import type { SkillReference } from "../content/skillReferences";
import {
  MORNING_BRIEF_V1,
  RISK_CHECK_V1,
  TRADE_JOURNAL_V1,
  TRADE_REVIEW_V1,
} from "./officialSkillContent";

// 官方 skill 目录（ADR-0307 §10，SIGLA-2494）：平台代码常量，与模板同在 `contexts/bot` domain。每份一个单调平台版本号，已发布版本不可变、永久保留
// （开了自动下单的 Routine 钉平台版本，§9.2）。所有者库里只存引用条目（key + 库状态），正文现读这里、始终跟随最新。
// 零运行时依赖：经 `.` 门进两壳（官方目录 / 复制为我的 / Routine 表单），经 `/server` 门进 Worker。
//
// - 官方条目与所有者 skill 共用 `name` 命名空间：所有者新建 / 导入 / 改名 / bot 自写都不得用官方 key（含已下线）。
// - 下线 = `retired: true`：条目转停用、标「已下线」，不进目录、引用不可解析；下线前已发布的版本仍可读（复制为我的走最新那一版）。
// - 界面标题与一句话说明走 lingui（壳里按 key 映射，en 源文与这里的 `title` / `summary` 由单测对齐）；模型只见英文 name / description / 正文。

/** 一份官方 skill 的一个已发布版本：模型侧内容（英文）。`name` 即 key。 */
export interface OfficialSkillVersion {
  readonly key: string;
  readonly version: number;
  readonly description: string;
  readonly body: string;
  readonly references: readonly SkillReference[];
}

export interface OfficialSkill {
  readonly key: string;
  /** 界面标题的 en 源文（lingui msgid，SIGLA-2463 §0）。 */
  readonly title: string;
  /** 一句话说明的 en 源文（lingui msgid，SIGLA-2463 §0）。 */
  readonly summary: string;
  /** 全员预置（新所有者创建时与存量所有者一次性补齐，撞名跳过）。 */
  readonly preinstalled: boolean;
  /** 已下线：条目转停用并标「已下线」，引用不可解析；仍占 name 命名空间。 */
  readonly retired: boolean;
  /** 已发布版本，按版本号升序、从 1 连续；只追加不改。 */
  readonly versions: readonly OfficialSkillVersion[];
}

export const OFFICIAL_SKILLS: readonly OfficialSkill[] = [
  {
    key: "morning-brief",
    title: "Morning Brief",
    summary: "Prices, funding, OI, liquidation distance and news in one brief.",
    preinstalled: false,
    retired: false,
    versions: [MORNING_BRIEF_V1],
  },
  {
    key: "risk-check",
    title: "Risk Check",
    summary: "Read liquidation distance, margin and funding in a fixed order.",
    preinstalled: true,
    retired: false,
    versions: [RISK_CHECK_V1],
  },
  {
    key: "trade-review",
    title: "Trade Review",
    summary: "Review fills, realized PnL, fees and funding over a period.",
    preinstalled: false,
    retired: false,
    versions: [TRADE_REVIEW_V1],
  },
  {
    key: "trade-journal",
    title: "Trade Journal",
    summary: "Record each trade's thesis, plan, result and lesson.",
    preinstalled: true,
    retired: false,
    versions: [TRADE_JOURNAL_V1],
  },
];

/** 官方引用条目在所有者库里的 skill id：按 key 派生、移除后再加回 id 不变（已加载集合 / 线程里的版本记录据此对得上）。 */
export const OFFICIAL_SKILL_ID_PREFIX = "official-";

export function officialSkillEntryId(key: string): string {
  return `${OFFICIAL_SKILL_ID_PREFIX}${key}`;
}

/** skill id → 官方 key；不是官方条目的 id → null。 */
export function officialKeyOfSkillId(skillId: string): string | null {
  if (!skillId.startsWith(OFFICIAL_SKILL_ID_PREFIX)) return null;
  const key = skillId.slice(OFFICIAL_SKILL_ID_PREFIX.length);
  return officialSkill(key) === null ? null : key;
}

export function officialSkill(
  key: string,
  catalog: readonly OfficialSkill[] = OFFICIAL_SKILLS,
): OfficialSkill | null {
  return catalog.find((skill) => skill.key === key) ?? null;
}

/** 某个已发布版本（下线的也能读到：钉住它的历史记录、复制的派生自仍要显示）；没有 → null。 */
export function officialSkillVersion(
  key: string,
  version: number,
  catalog: readonly OfficialSkill[] = OFFICIAL_SKILLS,
): OfficialSkillVersion | null {
  return officialSkill(key, catalog)?.versions.find((item) => item.version === version) ?? null;
}

/** 最新一版（复制为我的、跟随最新的读取）；不存在 → null。下线的也回最新那一版（下线前仍可复制）。 */
export function officialSkillLatest(
  key: string,
  catalog: readonly OfficialSkill[] = OFFICIAL_SKILLS,
): OfficialSkillVersion | null {
  return officialSkill(key, catalog)?.versions.at(-1) ?? null;
}

/** 当前平台版本（Routine `latest` 解析 / 开自动下单时钉版本）：未上架或已下线 → null。 */
export function officialPlatformVersion(
  key: string,
  catalog: readonly OfficialSkill[] = OFFICIAL_SKILLS,
): number | null {
  const skill = officialSkill(key, catalog);
  if (skill === null || skill.retired) return null;
  return skill.versions.at(-1)?.version ?? null;
}

/** 这个名字被官方 key 占着吗（不分大小写，含已下线）：所有者 skill 不能用。 */
export function isOfficialSkillName(
  name: string,
  catalog: readonly OfficialSkill[] = OFFICIAL_SKILLS,
): boolean {
  const lower = name.toLowerCase();
  return catalog.some((skill) => skill.key === lower);
}

/** 全员预置的 key（新所有者创建时与存量所有者一次性补齐）。 */
export function officialPreinstalledKeys(
  catalog: readonly OfficialSkill[] = OFFICIAL_SKILLS,
): string[] {
  return catalog.filter((skill) => skill.preinstalled && !skill.retired).map((skill) => skill.key);
}

/** 复制为我的默认 name（§10）：`my-<key>`，占用则递增 `-2`、`-3`…（`taken` 不分大小写由调用方判）。 */
export function officialCopyName(key: string, taken: (name: string) => boolean): string {
  const base = `my-${key}`;
  if (!taken(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${String(suffix)}`;
    if (!taken(candidate)) return candidate;
  }
}

/**
 * 官方目录里一份官方 skill 对本所有者的状态（库页「官方目录」，SIGLA-2463 §2）：`added` = 库里有引用条目；`name_in_use` = 所有者 skill 占了这个
 * name（因重名未添加，附撞名那条的 id）；`available` = 可添加。已下线的不在目录里上架（库里已有的条目照常显示「已下线」）。
 */
export type OfficialCatalogStatus =
  | { readonly kind: "added"; readonly skillId: string }
  | { readonly kind: "name_in_use"; readonly skillId: string }
  | { readonly kind: "available" };
