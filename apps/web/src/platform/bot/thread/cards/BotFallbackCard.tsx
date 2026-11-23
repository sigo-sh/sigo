// 兜底卡（SIGLA-1821，ADR-0221 §6）：本版壳不认识的卡片 kind（服务端 kind 只做加法，旧壳会遇到新 kind），或已知 kind 解码
// 失败。只显示出卡的 tool 人话名 + 一句说明，不可点、不猜内容、不渲染任何字段——线程照常显示、不崩。
import { useLingui } from "@lingui/react/macro";
import { Info } from "lucide-react";

import { useResearchToolLabel } from "../chatCopy";
import { threadCardKey, type UnknownThreadCard } from "../threadCards";

export function BotFallbackCard({ card }: { card: UnknownThreadCard }) {
  const { t } = useLingui();
  const toolLabel = useResearchToolLabel();
  return (
    <div
      data-testid={`bot-card-${threadCardKey(card)}`}
      className="bg-fill-2 text-muted-foreground rounded-container text-label flex items-center gap-3 px-3 py-2.5 leading-4"
    >
      <Info className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="text-foreground text-body block truncate leading-5 font-medium">
          {toolLabel(card.tool)}
        </span>
        <span className="block">{t`This card can't be shown in this version of Sigla.`}</span>
      </span>
    </div>
  );
}
