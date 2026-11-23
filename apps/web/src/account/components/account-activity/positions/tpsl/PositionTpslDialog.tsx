/**
 * PositionTpslDialog —— 持仓行 TP/SL 设置弹窗。
 *
 * 只负责本地表单与展示；提交编排在 `usePositionTpsl`，协议坍缩在
 * `assessPositionTpslDraft`。默认空表单；有整仓 TP/SL 时从 openOrders 预填。
 */
import type { JSX, ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import {
  usePositionTpslAction,
  usePositionTpslDraft,
  type Order,
  type PerpMarket,
  type Position,
  type PositionTpslMode,
} from "@sigla/perps";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogFooter } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent, FlatTabsList } from "@sigla/uikit/ui/flat";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@sigla/uikit/ui/hover-card";
import { Tabs, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { PositionTpslDialogHeader } from "./PositionTpslDialogHeader";
import { PositionTpslDialogIcon } from "./PositionTpslDialogIcon";
import { PositionTpslFixedSizeField } from "./PositionTpslFixedSizeField";
import { PositionTpslLegEditor } from "./PositionTpslLegEditor";
import { usePositionTpslFeedback } from "./usePositionTpsl";

const MODE_LABEL: Record<PositionTpslMode, ReactNode> = {
  entire: <Trans>Entire Position</Trans>,
  fixed: <Trans>Fixed Size</Trans>,
};

const MODE_HELP: ReadonlyArray<{ readonly mode: PositionTpslMode; readonly desc: ReactNode }> = [
  {
    mode: "entire",
    desc: (
      <Trans>
        One TP/SL order covers the whole position. If the position size changes, the TP/SL size
        tracks it.
      </Trans>
    ),
  },
  {
    mode: "fixed",
    desc: (
      <Trans>
        Set fixed-size TP/SL orders. When the trigger price is reached, the matching order closes
        that exact amount.
      </Trans>
    ),
  },
];

function positive(raw: string): boolean {
  const value = new BigNumber(raw);
  return !value.isNaN() && value.isPositive();
}

interface PositionTpslDialogProps {
  readonly position: Position | null;
  readonly market: PerpMarket | null;
  readonly markPrice: string | undefined;
  readonly existingOrders: ReadonlyArray<Order>;
  readonly existingOrdersReady: boolean;
  readonly defaultMode: PositionTpslMode | undefined;
  readonly onOpenChange: (open: boolean) => void;
}

export function PositionTpslDialog({
  position,
  market,
  markPrice,
  existingOrders,
  existingOrdersReady,
  defaultMode,
  onOpenChange,
}: PositionTpslDialogProps): JSX.Element {
  const open = position !== null && market !== null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlatDialogContent
        draggable={false}
        aria-describedby={undefined}
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="position-tpsl-dialog"
      >
        {position !== null && market !== null && !existingOrdersReady && (
          <PositionTpslLoadingBody position={position} market={market} markPrice={markPrice} />
        )}
        {position !== null && market !== null && existingOrdersReady && (
          <PositionTpslBody
            key={position.coin}
            position={position}
            market={market}
            markPrice={markPrice}
            existingOrders={existingOrders}
            defaultMode={defaultMode}
            onCancel={() => {
              onOpenChange(false);
            }}
          />
        )}
      </FlatDialogContent>
    </Dialog>
  );
}

function PositionTpslLoadingBody({
  position,
  market,
  markPrice,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly markPrice: string | undefined;
}): JSX.Element {
  return (
    <>
      <PositionTpslDialogHeader position={position} market={market} markPrice={markPrice} />
      <div className="text-muted-foreground bg-fill-2/35 rounded-container text-label px-3 py-6 text-center">
        <Trans>Loading TP/SL orders…</Trans>
      </div>
    </>
  );
}

function ModePicker({
  value,
  onChange,
}: {
  readonly value: PositionTpslMode;
  readonly onChange: (mode: PositionTpslMode) => void;
}): JSX.Element {
  return (
    <Tabs
      value={value}
      onValueChange={(mode) => {
        onChange(mode as PositionTpslMode);
      }}
      className="mb-4 gap-0"
    >
      <FlatTabsList variant="trade" extra={<ModeHelpTrigger />}>
        {(["entire", "fixed"] as const).map((mode) => (
          <TabsTrigger key={mode} value={mode}>
            {MODE_LABEL[mode]}
          </TabsTrigger>
        ))}
      </FlatTabsList>
    </Tabs>
  );
}

function ModeHelpTrigger(): JSX.Element {
  const { t } = useLingui();
  return (
    <HoverCard openDelay={100} closeDelay={300}>
      <HoverCardTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          className="text-muted-foreground hover:text-foreground h-auto w-auto rounded-none bg-transparent p-0 hover:bg-transparent"
          aria-label={t`TP/SL mode help`}
        >
          <PositionTpslDialogIcon name="info" className="size-4" />
        </Button>
      </HoverCardTrigger>
      <HoverCardContent align="end" sideOffset={8} className="w-80 max-w-[calc(100vw-80px)]">
        <div className="flex flex-col gap-3">
          {MODE_HELP.map((item) => (
            <div key={item.mode}>
              <div className="text-foreground text-label mb-1 leading-4">
                {MODE_LABEL[item.mode]}
              </div>
              <div className="text-muted-foreground text-label leading-4">{item.desc}</div>
            </div>
          ))}
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}

function PositionTpslModeDescription({ mode }: { readonly mode: PositionTpslMode }): JSX.Element {
  if (mode === "entire") {
    return (
      <p className="text-muted-foreground text-label mb-4 leading-4 text-pretty">
        <Trans>
          Closes your full position when triggered, and cancels automatically if the position is
          closed first.
        </Trans>
      </p>
    );
  }

  return (
    <p className="text-muted-foreground text-label mb-4 leading-4">
      <Trans>
        Closes only the size you set. It won&apos;t adjust if your position changes later.
      </Trans>
    </p>
  );
}

function PositionTpslBody({
  position,
  market,
  markPrice,
  existingOrders,
  defaultMode,
  onCancel,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly markPrice: string | undefined;
  readonly existingOrders: ReadonlyArray<Order>;
  readonly defaultMode: PositionTpslMode | undefined;
  readonly onCancel: () => void;
}): JSX.Element {
  const feedback = usePositionTpslFeedback();
  const { draft, assessment, tp, sl, setMode, setFixedSize } = usePositionTpslDraft({
    position,
    market,
    markPrice,
    existingOrders,
    defaultMode,
  });
  const fixedSizeInvalid =
    draft.fixedSize !== "" &&
    (!positive(draft.fixedSize) || !market.isValidSizeLot(draft.fixedSize));
  // TP/SL 腿平仓，side 与持仓方向相反：腿价回填按它对齐合法 tick（与 PositionTpsl 提交侧 exitSide 同源）。
  const exitSide = position.isLong ? "sell" : "buy";
  // 门 × 裁决 × in-flight 全在成品写动作里（ADR-0108）——与下单、平仓同一处判定；
  // 壳不再自己拿 assessment.canSubmit 重算「有效性」。
  const tpslAction = usePositionTpslAction({
    assessment,
    plan: {
      position,
      market,
      draft,
      existingOrders,
      ...(markPrice !== undefined ? { markPrice } : {}),
    },
  });

  return (
    <>
      <PositionTpslDialogHeader position={position} market={market} markPrice={markPrice} />

      <div className="text-label">
        <ModePicker value={draft.mode} onChange={setMode} />

        <div className="sr-only" data-testid="position-tpsl-mark">
          {markPrice !== undefined
            ? `${market.formatOfficialPriceFormattedForDisplay(markPrice, markPrice)} USDC`
            : "—"}
        </div>

        {draft.mode === "fixed" && (
          <PositionTpslFixedSizeField
            value={draft.fixedSize}
            invalid={fixedSizeInvalid}
            position={position}
            market={market}
            onChange={setFixedSize}
          />
        )}

        <PositionTpslModeDescription mode={draft.mode} />

        <div>
          <PositionTpslLegEditor
            kind="tp"
            binding={tp}
            market={market}
            markPrice={markPrice}
            side={exitSide}
          />
          <div className="bg-border my-3.5 h-px" />
          <PositionTpslLegEditor
            kind="sl"
            binding={sl}
            market={market}
            markPrice={markPrice}
            side={exitSide}
          />
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="button"
          variant="primary"
          data-testid="position-tpsl-submit"
          disabled={tpslAction.disabled}
          onClick={() => {
            void feedback.submitPositionTpsl(tpslAction).then((outcome) => {
              // 抛错已落 error toast（undefined）；rejected / blocked 保留弹窗让用户改正。
              if (outcome === undefined) return;
              if (!outcome.ran) {
                if (outcome.reason?.kind === "gate") onCancel();
                return;
              }
              if (outcome.result.kind === "ok") onCancel();
            });
          }}
        >
          {tpslAction.isPending ? <Trans>Submitting…</Trans> : <Trans>Confirm</Trans>}
        </Button>
      </DialogFooter>
    </>
  );
}
