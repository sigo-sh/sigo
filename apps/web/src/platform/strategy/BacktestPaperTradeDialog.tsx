// 对话里回测卡的「Paper trade」（SIGLA-2189）：拉起策略页同一个「启动模拟」弹窗，默认照这次回测的版本与运行配置开。点了才拉数据
//（策略详情 + 这次回测），没到之前弹窗里转圈，拉不到给一句可重试。
import { useLingui } from "@lingui/react/macro";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBacktest, useStrategy, type StrategyOwnerSession } from "@sigla/strategy";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { StartDeploymentDialog } from "./StartDeploymentDialog";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

export function BacktestPaperTradeDialog({
  session,
  scriptId,
  backtestId,
  onClose,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
  readonly backtestId: string;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const strategy = useStrategy(session, scriptId, DEMAND);
  const record = useBacktest(session, backtestId, DEMAND);
  if (strategy.data !== undefined && record.data !== undefined) {
    return (
      <StartDeploymentDialog
        session={session}
        detail={strategy.data}
        backtests={[]}
        preferred={record.data}
        onClose={onClose}
      />
    );
  }
  const failed = strategy.isError || record.isError;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t`Start paper trading`}</DialogTitle>
        </DialogHeader>
        {failed ? (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-2">
              {t`Couldn’t load this strategy.`}
              <Button
                variant="outline"
                size="small"
                onClick={() => {
                  void strategy.refetch();
                  void record.refetch();
                }}
              >
                {t`Retry`}
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
