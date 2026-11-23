import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { DesktopNodeView } from "@sigla/execution-target";

/** 电脑的在线 / 最后在线文案（SIGLA-2245）：服务端算好在线与时刻，壳只格式化。 */
export function useNodePresence(node: DesktopNodeView): { readonly label: string } {
  const { t, i18n } = useLingui();
  if (node.online) return { label: t`Online` };
  if (node.lastSeenAt === null) return { label: t`Offline` };
  const at = i18n.date(new Date(node.lastSeenAt), { dateStyle: "medium", timeStyle: "short" });
  return { label: i18n._(msg({ message: `Last online ${ph({ at })}` })) };
}
