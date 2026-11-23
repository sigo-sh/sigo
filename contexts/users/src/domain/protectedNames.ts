/* eslint-disable no-restricted-syntax -- 平台保护词数据（中文保护词），不是用户可见文案 */
// 保护词（ADR-0282 §7 / ADR-0284 §5，SIGLA-2304）：用户名、显示名、群名、频道名设置 / 修改时按骨架比对，
// 命中即拒——冒充官方是加密社区最常见的诈骗入口。骨架 = NFKC + 小写 + 去零宽 + 同形字 / 数字形似折叠
// （共享 `@sigla/shared-kernel` 的 `confusableSkeleton`，与社交屏蔽词同一张表）。
//
// 不是「包含即拒」：短词（`mod` / `team` / `admin`）会被 `modern` / `teammate` / `badminton` 误杀。
// 判定 = 中文保护词按子串（中文没有词边界）；拉丁保护词按「整段 = 保护词组合 + 数字」：
//   · 分隔后的每个 token 单独判（`sigla-support`、`Sig1a` 命中）；
//   · 去掉分隔符的紧凑串再判一次（`S i g l a`、`sigla.official` 命中）；
//   · 组合词按保护词分解（`siglaofficial` 命中），分解不了的（`siglaany`、`modern`）放行。
import { confusableSkeleton } from "@sigla/shared-kernel";

/** 拉丁保护词（小写，骨架形态）。 */
const PROTECTED_LATIN_WORDS = [
  "sigla",
  "hyperliquid",
  "official",
  "admin",
  "support",
  "moderator",
  "mod",
  "team",
  "staff",
] as const;

/** 中文保护词（中文没有词边界，按子串判）。 */
const PROTECTED_CJK_WORDS = ["客服", "官方", "管理员"] as const;

/** 保护词全集（文档与测试引用；判定逻辑见 `isProtectedIdentityName`）。 */
export const PROTECTED_IDENTITY_WORDS: readonly string[] = [
  ...PROTECTED_LATIN_WORDS,
  ...PROTECTED_CJK_WORDS,
];

/** 纯数字段可以夹在保护词之间（`sigla2026`、`official-1`）；字母段必须能完整分解成保护词。 */
function coveredByProtectedWords(text: string): boolean {
  const memo = new Map<number, boolean>();
  const at = (index: number): boolean => {
    if (index === text.length) return true;
    const cached = memo.get(index);
    if (cached !== undefined) return cached;
    let ok = false;
    const digits = /^[0-9]+/u.exec(text.slice(index));
    if (digits !== null) ok = at(index + digits[0].length);
    if (!ok)
      ok = PROTECTED_LATIN_WORDS.some(
        (word) => text.startsWith(word, index) && at(index + word.length),
      );
    memo.set(index, ok);
    return ok;
  };
  return at(0);
}

function latinHit(text: string): boolean {
  if (!/[a-z]/u.test(text)) return false;
  return coveredByProtectedWords(text);
}

/**
 * 名字是否撞保护词。`value` 是用户输入的原文（用户名 / 显示名 / 群名 / 频道名），不必先归一。
 * 运营账号与运营建的群由调用方豁免，本函数只做判定。
 */
export function isProtectedIdentityName(value: string): boolean {
  // 两种骨架各判一次：折叠数字（`Sig1a` / `0fficial`）与保留数字（`official2026` 的尾缀）。
  return [true, false].some((foldDigits) => skeletonHit(confusableSkeleton(value, { foldDigits })));
}

function skeletonHit(skeleton: string): boolean {
  if (PROTECTED_CJK_WORDS.some((word) => skeleton.includes(word))) return true;
  const tokens = skeleton.split(/[^a-z0-9]+/u).filter((token) => token !== "");
  if (tokens.some(latinHit)) return true;
  // 空格 / 标点插入不改变「看上去的名字」：紧凑串再判一次。
  return latinHit(skeleton.replace(/[^a-z0-9]+/gu, ""));
}

/* eslint-enable no-restricted-syntax -- 保护词数据到此结束 */
