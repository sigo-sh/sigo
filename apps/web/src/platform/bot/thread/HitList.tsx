// Routine 输入消息的条件命中卡（SIGLA-1661）：逐条「kind · 币」+「observed · 阈值」，数值照抄 hits，不换算。
// SIG-247 抽出独立卡片，统一界面按卡片插槽渲染。
import { useLingui } from "@lingui/react/macro";

import type { RunHit } from "@sigla/routines";

import { useHitLine } from "./chatCopy";

export function HitList({ hits }: { readonly hits: readonly RunHit[] }) {
  const { t } = useLingui();
  const hitLine = useHitLine();
  return (
    <div className="bg-fill-2 rounded-control flex flex-col gap-1 px-2.5 py-2">
      <span className="text-label leading-4 font-semibold">{t`Conditions met at this check`}</span>
      {hits.map((hit) => {
        const line = hitLine(hit);
        return (
          <div key={hit.conditionIndex} data-testid={`bot-hit-${String(hit.conditionIndex)}`}>
            <span className="text-muted-foreground text-label block leading-4">{line.label}</span>
            <span className="text-label block font-mono leading-4">{line.value}</span>
          </div>
        );
      })}
    </div>
  );
}
