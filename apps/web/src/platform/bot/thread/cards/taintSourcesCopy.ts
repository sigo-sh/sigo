// 确认卡「本次读过：…」（SIGLA-2387，ADR-0292 §1）：污染来源逐条 = 种类名 · connector · 连接 · 对方对象，资金写卡与持久变更卡共用。
// 说明段由 `taintSourceDetails` 给（两壳同一份），这里只翻种类名、拼句。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { taintSourceDetails, type TaintSource, type TaintSourceKind } from "@sigla/agent-tooling";

/**
 * `labelOf` 可给某条来源换掉连接 / 对方对象那几段（skill 项换成版本名字，SIGLA-2488）；回 null 照常拼。
 */
export function useTaintSourcesText(): (
  sources: readonly TaintSource[],
  labelOf?: (source: TaintSource) => string | null,
) => string | null {
  const { t, i18n } = useLingui();
  const kindLabel = (kind: TaintSourceKind): string => {
    switch (kind) {
      case "web":
        return t`Web`;
      case "venue_text":
        return t`Market text`;
      case "connector":
        return t`Connection`;
      case "mcp":
        return t`MCP server`;
      case "computer":
        return t`Cloud computer`;
      case "desktop":
        return t`Your computer`;
      case "custom_endpoint":
        return t`Custom endpoint`;
      case "webhook":
        return t`External webhook delivery`;
      case "unattributed":
        return t`Untraceable source`;
      // SIGLA-2486（ADR-0307 §5.1）：加载了一份不可信 skill / 版本经导入进库
      case "skill":
        return t`Imported skill`;
      case "skill_import":
        return t`Skill import`;
      // SIGLA-2470（ADR-0306 §6）：Telegram 转发 / 外部引用进来的第三方内容
      case "channel":
        return t`Telegram forwarded content`;
    }
  };
  return (sources, labelOf) => {
    if (sources.length === 0) return null;
    const list = sources
      .map((source) => {
        const label = labelOf?.(source) ?? null;
        return [
          kindLabel(source.kind),
          ...(label === null ? taintSourceDetails(source) : [label]),
        ].join(" · ");
      })
      .join("; ");
    return i18n._(msg({ message: `Read in this run: ${ph({ list })}` }));
  };
}
