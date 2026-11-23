import { Trans, useLingui } from "@lingui/react/macro";

import {
  CHASE_BROWSER_LIFECYCLE_WARNING,
  useHideWarning,
  useIsWarningHidden,
} from "@sigla/trade-settings";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@sigla/uikit/ui/popover";

import { ChaseLifecycleDescription } from "./ChaseLifecycleDescription";
import { useActiveChaseCount } from "./useActiveChaseCount";

export function ChaseRiskBanner() {
  const { t } = useLingui();
  const activeCount = useActiveChaseCount();
  // 横幅可被永久隐藏：签名前的下单确认弹窗必出完整生命周期说明（不读本偏好），
  // 隐藏偏好只收起这条运行期提醒（SIGLA-1320）。
  const hidden = useIsWarningHidden(CHASE_BROWSER_LIFECYCLE_WARNING);
  const hideWarning = useHideWarning();

  if (activeCount === 0 || hidden) return null;

  return (
    <Alert
      variant="banner"
      data-testid="chase-risk-banner"
      dismissLabel={t`Hide this warning`}
      onDismiss={() => hideWarning(CHASE_BROWSER_LIFECYCLE_WARNING)}
    >
      <AlertDescription>
        <div className="flex flex-wrap items-center justify-center gap-x-2">
          <span>
            <Trans>Chase is running in this tab. Keep it open.</Trans>
          </span>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="secondary" size="small" data-testid="chase-risk-details">
                <Trans>Details</Trans>
              </Button>
            </PopoverTrigger>
            <PopoverContent
              variant="panel"
              aria-label={t({ message: "Chase", context: "order-type" })}
              className="flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3"
            >
              <PopoverTitle>
                <Trans context="order-type">Chase</Trans>
              </PopoverTitle>
              <ChaseLifecycleDescription />
            </PopoverContent>
          </Popover>
        </div>
      </AlertDescription>
    </Alert>
  );
}
