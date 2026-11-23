// 从官方模板一键建 bot（SIGLA-1660，SIG-22 从两壳下沉）：建 Bot + 预置 Routine，用设备时区与壳给的已翻译文案实例化
// （服务端没有 catalog；文案描述符按壳 catalog 翻译，ADR-0012，故解析器留在壳）。
import type { TemplateKey } from "../../domain/value-objects/enums";
import type { BotOwnerSession } from "../../infrastructure/client/botRuntime";
import {
  useInstantiateTemplate,
  type FromTemplateInput,
  type TemplateInstantiationClient,
} from "./useInstantiateTemplate";

/** 实例化要的已翻译文案；undefined = 本壳未上架该模板。 */
export type TemplateCopyResolver = (key: TemplateKey) => FromTemplateInput["copy"] | undefined;

export function useStartTemplate<F>(
  session: BotOwnerSession | null | undefined,
  templateCopy: TemplateCopyResolver,
  /** routines 发布的实例化客户端（`TEMPLATE_INSTANTIATION_CLIENT`）。 */
  client: TemplateInstantiationClient<F>,
) {
  const instantiate = useInstantiateTemplate(session, client);
  const start = (key: TemplateKey, onCreated: (botId: string) => void, onFailed?: () => void) => {
    const copy = templateCopy(key);
    if (copy === undefined) {
      onFailed?.();
      return;
    }
    instantiate.mutate(
      { templateKey: key, timeZone: client.deviceTimeZone(), copy },
      { onSuccess: ({ bot }) => onCreated(bot.botId), onError: () => onFailed?.() },
    );
  };
  return {
    start,
    isPending: instantiate.isPending,
    failure: client.failureOf(instantiate.error),
  };
}
