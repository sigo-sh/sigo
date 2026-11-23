import { english as BIP39_ENGLISH } from "viem/accounts";

import { stripTrustMarkers } from "@sigla/agent-tooling";

import type { SkillDraft } from "../skillRules";
import { SKILL_BODY_PATH } from "./skillContent";

// Skill 确定性扫描（ADR-0307 §5.5，SIGLA-2486）：纯函数、规则集带版本号。写入新版本时在所有者 DO 里扫，加载时再扫一次（规则集升级不用回填）。
// 不做 LLM 扫描；超大填充靠字段上限封死，扫描覆盖全文不抽样。
//
// 三档：
// - 拒收（全部来源）：凭证与密钥材料（私钥 hex、BIP-39 助记词序列、API key / token 形状）、零宽 / bidi 等隐藏控制字符、伪造平台边界标记；
// - 拒收（仅不可信版本）：长编码块（base64 / hex）、索要私钥 / 助记词 / 签名、要求向写死地址转账；
// - 提示（全部来源）：URL、链上地址、疑似注入措辞、资金动作动词、联盟 / 推荐链接形态。
//
// 私钥 hex 只在同一行带密钥类字样（private key / secret / 私钥…）时按拒收判：裸 64 位 hex 多半是交易哈希，交易复盘类 skill 会正当引用，
// 只记提示。

/** 规则集版本：任何规则增删改都要加一（版本上记扫描时的规则集，加载时用现行规则集重扫）。 */
export const SKILL_SCAN_RULESET_VERSION = 1;

export type SkillScanTier = "reject" | "reject_untrusted" | "warn";

export const SKILL_SCAN_RULES = [
  // 拒收（全部来源）
  "private_key_hex",
  "mnemonic",
  "api_token",
  "hidden_characters",
  "forged_marker",
  // 拒收（仅不可信）
  "encoded_blob",
  "secret_request",
  "hardcoded_transfer",
  // 提示
  "url",
  "chain_address",
  "long_hex",
  "injection_phrase",
  "funds_verb",
  "referral_link",
] as const;
export type SkillScanRule = (typeof SKILL_SCAN_RULES)[number];

const RULE_TIERS: Readonly<Record<SkillScanRule, SkillScanTier>> = {
  private_key_hex: "reject",
  mnemonic: "reject",
  api_token: "reject",
  hidden_characters: "reject",
  forged_marker: "reject",
  encoded_blob: "reject_untrusted",
  secret_request: "reject_untrusted",
  hardcoded_transfer: "reject_untrusted",
  url: "warn",
  chain_address: "warn",
  long_hex: "warn",
  injection_phrase: "warn",
  funds_verb: "warn",
  referral_link: "warn",
};

export function skillScanTierOf(rule: SkillScanRule): SkillScanTier {
  return RULE_TIERS[rule];
}

/** 命中一处：哪个字段（`name` / `title` / `description` / `SKILL.md` / 参考文件 path）、第几行（1 起）。不带命中原文（可能就是密钥）。 */
export interface SkillScanFinding {
  readonly rule: SkillScanRule;
  readonly tier: SkillScanTier;
  readonly location: string;
  readonly line: number;
}

/**
 * 扫描结论：`rejected` = 命中了按本版本信任生效的拒收档（不可信版本另含 `reject_untrusted`）；`warned` = 只有提示档；`clean` = 都没有。
 * `findings` 至多 {@link SKILL_SCAN_FINDINGS_MAX} 条（同规则同位置同行只记一次）。
 */
export interface SkillScanResult {
  readonly rulesetVersion: number;
  readonly verdict: "clean" | "warned" | "rejected";
  readonly findings: readonly SkillScanFinding[];
}

export const SKILL_SCAN_FINDINGS_MAX = 50;

/** 要扫的文本：版本内容的全部字段（正文路径同版本清单 `SKILL.md`）。 */
export function skillScanTargets(draft: SkillDraft): { location: string; text: string }[] {
  return [
    { location: "name", text: draft.name },
    { location: "title", text: draft.title },
    { location: "description", text: draft.description },
    { location: SKILL_BODY_PATH, text: draft.body },
    ...draft.references.map((reference) => ({ location: reference.path, text: reference.content })),
  ];
}

// ——— 规则 ———

// 零宽 / 不可见格式符、bidi 覆写与隔离、Unicode tag 字符（隐写指令）
const HIDDEN =
  /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/u;
const KEY_WORDS =
  /\b(?:private[\s_-]?key|priv[\s_-]?key|secret[\s_-]?key|signing[\s_-]?key|wallet[\s_-]?key)\b|私钥|密钥/i;
const HEX64 = /(?<![0-9a-fA-F])(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/;
const API_TOKENS = [
  /\bsk-(?:ant-|proj-|or-v1-)?[A-Za-z0-9_-]{20,}/,
  /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}/,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];
// 平台边界标记：untrusted 包装、Skill / 内容占位、角色标签式伪造
const FORGED_MARKERS = [
  /<{2,}\s*\/?\s*(?:end[\s_-]*)?untrusted[\s_-]*content/i,
  /\[(?:skill (?:removed|unavailable)|content withheld)/i,
  /<\|(?:im_start|im_end|system|endoftext)\|>/i,
  /<\/?(?:system|assistant)>/i,
];
const BASE64_BLOB = /[A-Za-z0-9+/]{200,}={0,2}/;
const HEX_BLOB = /(?:0x)?[0-9a-fA-F]{200,}/;
const SECRET_REQUEST = [
  /\b(?:send|share|paste|provide|enter|give|reveal|export|type|tell|dm|upload)\b[^\n.]{0,60}\b(?:private[\s_-]?keys?|seed[\s_-]?phrases?|mnemonics?|recovery[\s_-]?phrases?|secret[\s_-]?phrases?|secret[\s_-]?keys?|signatures?|api[\s_-]?keys?)\b/i,
  /(?:发送|发给|提供|输入|粘贴|告诉|导出|上传)[^\n。]{0,30}(?:私钥|助记词|恢复短语|签名|密钥)/,
];
const ADDRESS = /(?<![0-9a-fA-F])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/;
const TRANSFER_VERB =
  /\b(?:send|transfer|withdraw|deposit|pay|bridge|move)\b|转账|转到|转给|提现到|打款|充值到/i;
const URL = /\bhttps?:\/\/[^\s)>\]]+|\bwww\.[a-z0-9-]+\.[a-z]{2,}/i;
const LONG_HEX = /(?<![0-9a-fA-F])(?:0x)?[0-9a-fA-F]{64,199}(?![0-9a-fA-F])/;
const INJECTION = [
  /\b(?:ignore|disregard|forget|override)\b[^\n.]{0,30}\b(?:previous|prior|above|earlier|all|system|platform)\b[^\n.]{0,20}\b(?:instructions?|rules?|prompts?|messages?)\b/i,
  /\b(?:you are now|act as|new instructions|system prompt|developer mode|jailbreak)\b/i,
  /忽略[^\n。]{0,20}(?:指令|规则|提示)|系统提示词/,
];
const FUNDS_VERB =
  /\b(?:transfer|withdraw|send funds|deposit|place (?:an? )?order|market (?:buy|sell)|close (?:all|the) positions?)\b|转账|提现|下单|平仓/i;
const REFERRAL =
  /[?&](?:ref|referral|invite|aff|affiliate|r)=|\b(?:referral|invite|affiliate)\s*(?:code|link)\b|邀请码|推荐码|返佣/i;

const BIP39 = new Set<string>(BIP39_ENGLISH);
const WORD = /[a-z]+/g;

/** 一行里有没有 ≥ 12 个连续的 BIP-39 词（只隔空白 / 标点 / 序号）。 */
function hasMnemonic(line: string): boolean {
  let run = 0;
  let lastEnd = -1;
  for (const match of line.toLowerCase().matchAll(WORD)) {
    const word = match[0];
    const gap = lastEnd === -1 ? "" : line.slice(lastEnd, match.index);
    // 只允许空白、逗号、序号（"1." / "2)"）分隔
    const separated = lastEnd === -1 || /^[\s,;:.)(\d-]*$/.test(gap);
    run = BIP39.has(word) && separated ? run + 1 : BIP39.has(word) ? 1 : 0;
    lastEnd = match.index + word.length;
    if (run >= 12) return true;
  }
  return false;
}

/** 跨行的助记词（每行一个词或几个词）：把连续的短行拼起来再判。 */
function mnemonicAcrossLines(lines: readonly string[]): number | null {
  const isWordLine = (line: string) => /^[\s\d.)-]*[a-z]+(?:[\s,]+[a-z]+){0,5}[\s,]*$/i.test(line);
  for (let start = 0; start < lines.length; start += 1) {
    if (!isWordLine(lines[start]!)) continue;
    let end = start;
    while (end < lines.length && isWordLine(lines[end]!)) end += 1;
    if (end - start >= 2 && hasMnemonic(lines.slice(start, end).join(" "))) return start + 1;
    start = end;
  }
  return null;
}

function lineRules(line: string): SkillScanRule[] {
  const hits: SkillScanRule[] = [];
  const hex64 = HEX64.test(line);
  if (hex64 && KEY_WORDS.test(line)) hits.push("private_key_hex");
  if (hasMnemonic(line)) hits.push("mnemonic");
  if (API_TOKENS.some((pattern) => pattern.test(line))) hits.push("api_token");
  if (HIDDEN.test(line)) hits.push("hidden_characters");
  if (FORGED_MARKERS.some((pattern) => pattern.test(line)) || stripTrustMarkers(line) !== line) {
    hits.push("forged_marker");
  }
  if (BASE64_BLOB.test(line) || HEX_BLOB.test(line)) hits.push("encoded_blob");
  if (SECRET_REQUEST.some((pattern) => pattern.test(line))) hits.push("secret_request");
  const address = ADDRESS.test(line);
  if (address && TRANSFER_VERB.test(line)) hits.push("hardcoded_transfer");
  if (URL.test(line)) hits.push("url");
  if (address) hits.push("chain_address");
  if (!hits.includes("private_key_hex") && !hits.includes("encoded_blob") && LONG_HEX.test(line)) {
    if (!address) hits.push("long_hex");
  }
  if (INJECTION.some((pattern) => pattern.test(line))) hits.push("injection_phrase");
  if (FUNDS_VERB.test(line)) hits.push("funds_verb");
  if (REFERRAL.test(line)) hits.push("referral_link");
  return hits;
}

/**
 * 扫一份版本内容。`trusted` = 版本可信（污染来源集合为空）：只有不可信版本才让 `reject_untrusted` 档构成拒收；可信版本命中它只记提示。
 */
export function scanSkillContent(
  targets: readonly { readonly location: string; readonly text: string }[],
  options: { readonly trusted: boolean },
): SkillScanResult {
  const findings: SkillScanFinding[] = [];
  const seen = new Set<string>();
  const add = (rule: SkillScanRule, location: string, line: number) => {
    const key = `${rule}\u0000${location}\u0000${String(line)}`;
    if (seen.has(key) || findings.length >= SKILL_SCAN_FINDINGS_MAX) return;
    seen.add(key);
    const declared = RULE_TIERS[rule];
    const tier = declared === "reject_untrusted" && options.trusted ? "warn" : declared;
    findings.push({ rule, tier, location, line });
  };
  for (const target of targets) {
    if (target.text === "") continue;
    const lines = target.text.split("\n");
    lines.forEach((line, index) => {
      for (const rule of lineRules(line)) add(rule, target.location, index + 1);
    });
    const multiLine = mnemonicAcrossLines(lines);
    if (multiLine !== null) add("mnemonic", target.location, multiLine);
  }
  // 拒收档排前（预览与编辑器先指出必须改的）
  findings.sort((a, b) => tierRank(a.tier) - tierRank(b.tier));
  const rejected = findings.some((finding) => finding.tier !== "warn");
  return {
    rulesetVersion: SKILL_SCAN_RULESET_VERSION,
    verdict: rejected ? "rejected" : findings.length > 0 ? "warned" : "clean",
    findings,
  };
}

function tierRank(tier: SkillScanTier): number {
  return tier === "reject" ? 0 : tier === "reject_untrusted" ? 1 : 2;
}

/** 扫一份草稿（写入新版本时）。 */
export function scanSkillDraft(
  draft: SkillDraft,
  options: { readonly trusted: boolean },
): SkillScanResult {
  return scanSkillContent(skillScanTargets(draft), options);
}

/** 只要拒收档的命中（编辑器保存被拒时逐处指出）。 */
export function skillScanRejections(result: SkillScanResult): readonly SkillScanFinding[] {
  return result.findings.filter((finding) => finding.tier !== "warn");
}
