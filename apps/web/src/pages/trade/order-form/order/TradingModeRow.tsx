/**
 * `TradingModeRow` —— 下单面板顶部「保证金模式 + 杠杆 + Account Type」选择器 + 弹窗。
 * 两个独立入口（Update Margin Mode / Adjust Leverage）底层共用 HL `updateLeverage`：各自读对方
 * 维度（resolved 权威值）后收口到 `useUpdateLeverageAction`。marginMode 切换受 HL 约束（有持仓或
 * onlyIsolated 时不可切，`assessMarginModeSwitch` 前置）；杠杆调整 HL 允许带仓调整，不前置 gate。
 */
import { useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { useMasterAddress, useTradingWriteEntryAction } from "@sigla/account";
import { writeReceiptDisposition } from "@sigla/account/shell";
import {
  useMarginModeAction,
  usePositionForMarket,
  useResolvedTradingMode,
  type MarginMode,
  type MarginModeSwitchBlock,
  type PerpMarket,
} from "@sigla/perps";
import { assessMarginModeSwitch } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { FlatButton, FlatDialogContent } from "@sigla/uikit/ui/flat";
import { RadioGroup } from "@sigla/uikit/ui/radio-group";

import { AccountTypeDialog } from "@/account";
import { LeverageDialog } from "@/account/components/account-activity/leverage/LeverageDialog";
import { useTradingModeReceiptPresenter } from "@/account/components/account-activity/leverage/useTradingModeReceiptPresenter";
import { RadioOptionRow } from "@/account/components/account-type/RadioOptionRow";

import { usePerpsOrderBookQuote } from "../../usePerpsOrderBookQuote";

function MarginModeDialog({ market }: { market: PerpMarket }): JSX.Element {
  const { t } = useLingui();
  const addr = useMasterAddress();
  const resolved = useResolvedTradingMode(market, addr);
  const position = usePositionForMarket(market, addr, ACTIVE_MARKET_DATA_DEMAND);
  const { quoteCoin } = usePerpsOrderBookQuote(market);

  const marginLabel: Record<MarginMode, string> = { cross: t`Cross`, isolated: t`Isolated` };
  // loading 逐字对官方；受理 / 拒绝文案按回执 code 出（`tradingModeFeedbackText`）。
  const marginPending: Record<MarginMode, string> = {
    cross: t`Pending change to use cross margin mode`,
    isolated: t`Pending change to use isolated margin mode`,
  };
  const marginDesc: Record<MarginMode, string> = {
    cross: t({
      message:
        "All cross positions share one collateral pool. If your cross account value falls below the maintenance margin, they can be partially or fully liquidated. In a backstop liquidation, you lose all cross positions and cross margin; isolated positions are unaffected.",
      comment:
        "Hyperliquid cross-margin liquidation mechanics. Backstop liquidation is a specific final stage; do not imply every liquidation forfeits all positions.",
    }),
    isolated: t({
      message:
        "Each isolated position is backed only by the margin you assign to it. If its equity falls below the maintenance margin, it can be liquidated without affecting the rest of your account. You can add margin at any time to lower liquidation risk.",
      comment:
        "Hyperliquid isolated-margin mechanics. Maintenance margin is a protocol term; do not replace it with an undefined 100% margin-ratio threshold. Do not say margin can be removed: strict-isolated markets only allow adding.",
    }),
  };
  const switchBlockHint: Record<MarginModeSwitchBlock, string> = {
    onlyIsolated: t`This market only supports isolated margin`,
    hasPosition: t`Close your open position in this market to switch margin mode.`,
  };

  const gate = assessMarginModeSwitch({ market, position });

  const entryAction = useTradingWriteEntryAction();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<MarginMode>(resolved.marginMode);
  // 入口闸：门未开时 guard() 自己开门 UI，不进选择弹窗。
  const openGuarded = (): void => {
    void entryAction.run().then((outcome) => {
      if (outcome.ran) setOpen(true);
    });
  };

  // 门 × 值变没变 × in-flight 收进成品写动作（ADR-0108）——与下单同一处判定。
  const marginModeAction = useMarginModeAction({
    address: addr,
    market,
    marginMode: sel,
    currentMarginMode: resolved.marginMode,
  });
  const presenter = useTradingModeReceiptPresenter(marginModeAction.isPending, marginPending[sel]);

  const confirm = (): void => {
    void marginModeAction.run().then((outcome) => {
      if (!outcome.ran) {
        // 门在提交前失效 ⇒ 复位选择并关窗（run() 自己会开门 UI）。
        if (outcome.reason?.kind === "gate") {
          setSel(resolved.marginMode);
          setOpen(false);
        }
        return;
      }
      // 回执由内核分类（ADR-0311）：受理关窗；未发出 / 被拒留窗可改；结果不明留窗且 CTA 由
      // awaitingConfirmation 锁住（处置归 account，壳不自判 status）。
      presenter.present(outcome.result);
      if (writeReceiptDisposition(outcome.result.status) === "close") setOpen(false);
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setSel(resolved.marginMode);
        setOpen(o);
      }}
    >
      <FlatButton
        type="button"
        size="small"
        variant="secondary"
        className="flex-1"
        onClick={openGuarded}
        data-testid="margin-mode-btn"
      >
        {marginLabel[resolved.marginMode]}
      </FlatButton>
      <FlatDialogContent
        // 稿:690：超高时弹窗内滚动（max-h = 视口 − 48）
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="margin-mode-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Margin Mode</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>{market.headerName(quoteCoin)} · applies to this contract only</Trans>
          </DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={sel}
          className="gap-2"
          disabled={gate.disabled}
          onValueChange={(v) => {
            setSel(v as MarginMode);
          }}
        >
          {(["cross", "isolated"] as const).map((mode) => (
            <RadioOptionRow
              key={mode}
              value={mode}
              label={marginLabel[mode]}
              description={marginDesc[mode]}
              selected={sel === mode}
              current={resolved.marginMode === mode}
              disabled={gate.disabled}
            />
          ))}
        </RadioGroup>
        <DialogFooter>
          <Button
            type="button"
            variant="primary"
            onClick={confirm}
            // 结构性 gate（有仓 / onlyIsolated）之外，值没变与未确认的写也不给可提交 CTA。
            disabled={gate.disabled || marginModeAction.disabled}
            loading={marginModeAction.isPending}
          >
            <Trans>Confirm</Trans>
          </Button>
        </DialogFooter>
        {/* 稿（trade-config-modals PCNote）：提示条统一落在 CTA 之下，与 Account Type 弹窗同位。 */}
        {gate.reason ? (
          <Alert
            variant="destructive"
            className="bg-destructive/10 text-label border-0 px-3 py-2.5 text-center leading-4"
            data-testid="margin-mode-block-hint"
          >
            <AlertDescription className="text-label col-span-2 justify-items-center text-center leading-4">
              {switchBlockHint[gate.reason]}
            </AlertDescription>
          </Alert>
        ) : null}
      </FlatDialogContent>
    </Dialog>
  );
}

export function TradingModeRow({ market }: { market: PerpMarket }): JSX.Element {
  return (
    <div className="flex gap-1">
      <MarginModeDialog market={market} />
      <LeverageDialog market={market} />
      <AccountTypeDialog />
    </div>
  );
}
