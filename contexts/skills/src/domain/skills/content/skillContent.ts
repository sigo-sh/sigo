import type { SkillDraft } from "../skillRules";
import { EMPTY_SKILL_PASSTHROUGH } from "./skillPassthrough";

// 版本内容的规范化渲染（ADR-0307 §2 / §7.1）：`contentHash` = 这份渲染的 SHA-256；与当前版本 hash 相同的保存不出新版本。
// 渲染即 Agent Skills 交换格式（`SKILL.md`）的规范形，导出（SIGLA-2487）直接用它：frontmatter 键序固定 name / description / license /
// compatibility / metadata（`sigla-title`、`sigla-requires`，其后其余键按字典序）；字符串一律 JSON 引号（YAML 1.2 的双引号标量与 JSON
// 字符串兼容，避免多行与特殊字符歧义）。规范要求 metadata 是「字符串 → 字符串」、`skills-ref` 用 strictyaml 解析（不认流式写法），
// 故 `sigla-requires` 写成 JSON 文本的字符串值（导入两种写法都认）。

/** 正文在版本清单里的固定路径。 */
export const SKILL_BODY_PATH = "SKILL.md";

/** 只认规范化过的草稿（`validateSkillDraft` 的产物）。 */
export function renderSkillMarkdown(draft: SkillDraft): string {
  const passthrough = draft.passthrough ?? EMPTY_SKILL_PASSTHROUGH;
  const lines = [
    "---",
    `name: ${JSON.stringify(draft.name)}`,
    `description: ${JSON.stringify(draft.description)}`,
  ];
  if (passthrough.license !== null) lines.push(`license: ${JSON.stringify(passthrough.license)}`);
  if (passthrough.compatibility !== null) {
    lines.push(`compatibility: ${JSON.stringify(passthrough.compatibility)}`);
  }
  const metadata: string[] = [];
  if (draft.title !== "") metadata.push(`  sigla-title: ${JSON.stringify(draft.title)}`);
  // 需要的连接（§2）：空 = 不出这一键
  if (draft.requiredConnections.length > 0) {
    const requires = JSON.stringify(
      draft.requiredConnections.map(({ connector, level }) => ({ connector, level })),
    );
    metadata.push(`  sigla-requires: ${JSON.stringify(requires)}`);
  }
  for (const [key, value] of Object.entries(passthrough.metadata)) {
    metadata.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  }
  if (metadata.length > 0) lines.push("metadata:", ...metadata);
  lines.push("---", "", draft.body, "");
  return lines.join("\n");
}

/**
 * 版本内容的 hash 输入：`SKILL.md` 规范渲染，后接按 path 排序的参考文件（`NUL path NUL content`；文本卫生已拒 NUL，拼接无歧义）。没有参考
 * 资料时就是 `SKILL.md` 本身——SIGLA-2480 起的版本 hash 不变。
 */
export function skillContentHashInput(draft: SkillDraft): string {
  return [...draft.references]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .reduce(
      (text, reference) => `${text}\u0000${reference.path}\u0000${reference.content}`,
      renderSkillMarkdown(draft),
    );
}

/** 小写 hex 的 SHA-256（Web Crypto：Workers / Node / 浏览器同一实现）。 */
export async function sha256Hex(text: string): Promise<string> {
  return sha256HexBytes(new TextEncoder().encode(text));
}

/** 字节的 SHA-256（上传包的 SHA-256，污染来源用）。 */
export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
