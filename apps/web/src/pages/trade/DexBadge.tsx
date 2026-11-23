import { Trans } from "@lingui/react/macro";

import { Tooltip } from "@sigla/uikit/ui/tooltip";

/** 选择器行与交易头部共用同一部署者徽标；仅提示，不单独导航。 */
export function DexBadge({ dex, testId }: { readonly dex: string; readonly testId: string }) {
  return (
    <Tooltip content={<Trans>HIP-3 market deployed by {dex}</Trans>} side="top">
      <span
        className="text-muted-foreground bg-fill rounded-control text-label shrink-0 cursor-help px-1.5 py-0.5 leading-none"
        data-testid={testId}
      >
        {dex}
      </span>
    </Tooltip>
  );
}
