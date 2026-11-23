import {
  outcomeTemplateId,
  renderOutcomeTemplateDescription,
  type OutcomeTemplate,
} from "./outcomeTemplate";

const METADATA_MARKER = "metadata=";

/**
 * 官方当前 bundle `tg` 的移植（`.scratch/outcomes-hl-parity/FINDINGS.md` §4，
 * bundle `OutcomesPage-BUiZWfj8.js` + `config-B9nbF9py.js`，SIGLA-1356）：整串先 trim 再按 `|`
 * 切分；任一段没有 `:` 就整体判空（不是跳过那一段），段内取值不再 trim。比 {@link parseOutcomePipeMetadata}
 * 严格——后者用于 wire keyword pipe（`perp:` / `time:` 等），取值面不同，不能混用。
 */
function parseStrictPipeMetadata(source: string): Readonly<Record<string, string>> {
  if (source === "") return {};
  const result: Record<string, string> = {};
  for (const part of source.split("|")) {
    const separator = part.indexOf(":");
    if (separator === -1) return {};
    result[part.slice(0, separator)] = part.slice(separator + 1);
  }
  return result;
}

/** 官方 `tA` + `Be` 的移植：description 里 `metadata=` 之后的严格 metadata 非空取值。 */
function nonEmptyStrictMetadataValues(description: string): ReadonlyArray<string> {
  const markerIndex = description.indexOf(METADATA_MARKER);
  if (markerIndex === -1) return [];
  const metadata = parseStrictPipeMetadata(
    description.slice(markerIndex + METADATA_MARKER.length).trim(),
  );
  return Object.values(metadata).filter((value) => value.trim() !== "");
}

/**
 * 官方 `m(spec)` 的移植（SIGLA-1356 / ADR 待补）：浏览搜索命中面只认这套取值，不是 wire keyword
 * pipe 的全部值——模板市场取模板 description 渲染后（`{keyword}` 代入市场自身取值）的 `metadata=`
 * 段；其余市场取自身 description 的 `metadata=` 段。模板缺失或渲染缺值（keyword 没取到值）→ 空。
 */
export function outcomeSearchMetadataValues(
  name: string,
  description: string,
  templates: ReadonlyMap<string, OutcomeTemplate>,
): ReadonlyArray<string> {
  const templateId = outcomeTemplateId(name);
  if (templateId === undefined) return nonEmptyStrictMetadataValues(description);
  const template = templates.get(templateId);
  if (template === undefined) return [];
  const rendered = renderOutcomeTemplateDescription(template, description);
  return rendered === undefined ? [] : nonEmptyStrictMetadataValues(rendered);
}
