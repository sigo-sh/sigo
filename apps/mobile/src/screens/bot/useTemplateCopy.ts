// 模板实例化文案解析器（SIG-22）：把模板 key 按当前 locale 解析成已翻译的纯字符串，交给 `@sigla/bot` 的
// `useStartTemplate` / `useResumePendingBotIntent`。描述符随本壳 catalog 翻译（ADR-0012），故留在壳；未上架的模板返回 undefined。
import { useLingui } from "@lingui/react/macro";

import type { TemplateCopyResolver } from "@sigla/bot";

import { isAvailableTemplate, TEMPLATE_COPY } from "./templateCopy";

export function useTemplateCopy(): TemplateCopyResolver {
  const { i18n } = useLingui();
  return (key) => {
    if (!isAvailableTemplate(key)) return undefined;
    const copy = TEMPLATE_COPY[key];
    return {
      name: i18n._(copy.name),
      instructions: i18n._(copy.instructions),
      routineName: i18n._(copy.routineName),
      task: i18n._(copy.task),
    };
  };
}
