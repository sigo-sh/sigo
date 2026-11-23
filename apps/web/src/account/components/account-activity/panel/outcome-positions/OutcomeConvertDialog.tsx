/**
 * OutcomeConvertDialog —— Split / Merge Outcome / Merge Question / Negate Outcome 四动作入口
 * （SIGLA-1384，HIP-4「manually split and merge」）。
 *
 * 官方入口在订单类型下拉里（本仓订单类型是 tab 不是下拉），为不打扰已测过的
 * `OutcomeOrderTypeTabs`（ticket 状态机耦合），本票保守选择：旁开一个独立 `Convert` 触发器，
 * 自带 `Dialog`（关闭即卸载，四个 tab 各自的金额输入天然重置，无需手动清空逻辑）。
 *
 * Merge Question / Negate Outcome 两个 tab 只在当前市场属于某个 question（≥2 outcome）时才有
 * 意义——standalone 二元市场没有「同 question 下其余 outcome」，故这两个 tab 对 standalone 隐藏
 * （不只是禁用），判据取 `browseMarket.identity.kind === "question"`（SIGLA-1384 证据评论里的
 * 取舍记录）。
 */
import { useState, type JSX, type ReactNode } from "react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { useMasterAddress } from "@sigla/account";
import {
  useMergeOutcomeAction,
  useMergeQuestionAction,
  useNegateOutcomeAction,
  useOutcomeConvertCapacity,
  useSplitOutcomeAction,
  type OutcomeBrowseMarket,
  type OutcomeMarket,
  type OutcomeQuestion,
  type OutcomeWriteAction,
} from "@sigla/outcome";
import { outcomeMergeProceedsOf } from "@sigla/outcome/shell";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatCapacityQuote,
  formatOfficialQuote,
} from "@sigla/shared-kernel";
import { formatWriteError } from "@sigla/trading-kernel/headless";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@sigla/uikit/ui/dialog";
import { FlatDialogContent, FlatTabsList } from "@sigla/uikit/ui/flat";
import { InputGroup, InputGroupAddon, InputGroupText } from "@sigla/uikit/ui/input-group";
import { toast } from "@sigla/uikit/ui/sonner";
import { Tabs, TabsContent, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { OutcomeNumberInput } from "./OutcomeNumberInput";

type ConvertTab = "split" | "merge" | "mergeQuestion" | "negate";

const CONVERT_TABS: ReadonlyArray<ConvertTab> = ["split", "merge", "mergeQuestion", "negate"];

function isConvertTab(value: string): value is ConvertTab {
  return (CONVERT_TABS as ReadonlyArray<string>).includes(value);
}

/** 类型谓词按 `identity.kind` 窄化（镜像 `useOutcomePositions.ts` 的同款判据）。 */
function isQuestionMarket(market: OutcomeBrowseMarket): market is OutcomeQuestion {
  return market.identity.kind === "question";
}

export interface OutcomeConvertDialogProps {
  readonly market: OutcomeMarket;
  readonly browseMarket: OutcomeBrowseMarket;
}

export function OutcomeConvertDialog({
  market,
  browseMarket,
}: OutcomeConvertDialogProps): JSX.Element {
  const { i18n } = useLingui();
  const address = useMasterAddress();
  const question = isQuestionMarket(browseMarket) ? browseMarket : undefined;

  const [tab, setTab] = useState<ConvertTab>("split");
  const [splitAmount, setSplitAmount] = useState("");
  const [mergeAmount, setMergeAmount] = useState("");
  const [mergeQuestionAmount, setMergeQuestionAmount] = useState("");
  const [negateAmount, setNegateAmount] = useState("");

  // MAX 回填（无 question 时 Merge Question 为 0，该 tab 不渲染）与到手预估都由内核读模型算。
  const {
    split: splitMax,
    merge: mergeMax,
    mergeQuestion: mergeQuestionMax,
    negate: negateMax,
  } = useOutcomeConvertCapacity({
    market,
    question,
    address,
    demand: ACTIVE_MARKET_DATA_DEMAND,
  });
  const mergeProceeds = outcomeMergeProceedsOf(mergeAmount === "" ? undefined : mergeAmount);

  // questionId 恒需一个数字占位（React hooks 不可条件调用）；无 question 时这两个 tab 不渲染，
  // action 永远拿不到非空 amount，占位值不会真正上 wire。
  const questionId = question?.questionId ?? -1;

  const splitAction = useSplitOutcomeAction({ market, amount: splitAmount });
  const mergeAction = useMergeOutcomeAction({ market, amount: mergeAmount });
  const mergeQuestionAction = useMergeQuestionAction({
    market,
    questionId,
    amount: mergeQuestionAmount,
  });
  const negateAction = useNegateOutcomeAction({ market, questionId, amount: negateAmount });

  // 镜像 `account/components/account-activity/writeFeedback.ts` 的 `runWithWriteFeedback`
  // 两段式语义（门挡下/已有 reason 时不起 loading toast，避免一闪而灭）；未跨页引用其内部
  // 实现——页面区块互引受限，就近复刻这一段短逻辑。
  async function runConvert(action: OutcomeWriteAction<void>, onSuccess: () => void) {
    if (action.disabled || action.reason !== undefined) {
      await action.run();
      return;
    }
    const toastId = toast.loading(i18n._(msg`Converting outcomes`));
    try {
      const outcome = await action.run();
      if (outcome.ran) {
        toast.success(i18n._(msg`Outcomes converted`), { id: toastId });
        onSuccess();
      } else {
        toast.dismiss(toastId);
      }
    } catch (err) {
      toast.error(formatWriteError(err, i18n, msg`Conversion failed. Please try again.`), {
        id: toastId,
      });
    }
  }

  function fillMax(value: BigNumber, setter: (next: string) => void) {
    if (!value.isGreaterThan(0)) return;
    try {
      setter(market.formatSize(value));
    } catch {
      setter(value.toFixed());
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="small"
          className="text-label h-6 shrink-0 px-2 font-normal"
          data-testid="outcome-convert-trigger"
        >
          <Trans>Convert</Trans>
        </Button>
      </DialogTrigger>
      <FlatDialogContent data-testid="outcome-convert-dialog">
        <DialogHeader>
          <DialogTitle>
            <Trans>Convert Outcomes</Trans>
          </DialogTitle>
          {/* 持仓表每行都有 Convert 入口，对话框内须能确认操作对象（question 带具体 outcome）。 */}
          <DialogDescription data-testid="outcome-convert-market">
            {question ? `${question.name} · ${market.name}` : browseMarket.name}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => {
            if (isConvertTab(v)) setTab(v);
          }}
          className="gap-3"
        >
          <FlatTabsList variant="line">
            <TabsTrigger value="split" data-testid="outcome-convert-tab-split">
              <Trans>Split Outcome</Trans>
            </TabsTrigger>
            <TabsTrigger value="merge" data-testid="outcome-convert-tab-merge">
              <Trans>Merge Outcome</Trans>
            </TabsTrigger>
            {question && (
              <TabsTrigger value="mergeQuestion" data-testid="outcome-convert-tab-merge-question">
                <Trans>Merge Question</Trans>
              </TabsTrigger>
            )}
            {question && (
              <TabsTrigger value="negate" data-testid="outcome-convert-tab-negate">
                <Trans>Negate Outcome</Trans>
              </TabsTrigger>
            )}
          </FlatTabsList>

          <TabsContent value="split" className="text-label flex flex-col gap-3">
            <p className="text-muted-foreground">
              <Trans>Split {market.quoteToken} into equal Yes and No shares of this outcome.</Trans>
            </p>
            <AmountField
              value={splitAmount}
              onValueChange={setSplitAmount}
              suffix={market.quoteToken}
              maxValue={splitMax}
              maxText={formatCapacityQuote(splitMax)}
              onMaxClick={() => {
                fillMax(splitMax, setSplitAmount);
              }}
            />
            <SubmitRow
              action={splitAction}
              onClick={() => {
                void runConvert(splitAction, () => {
                  setSplitAmount("");
                });
              }}
            />
          </TabsContent>

          <TabsContent value="merge" className="text-label flex flex-col gap-3">
            <p className="text-muted-foreground">
              <Trans>Merge equal Yes and No shares back into {market.quoteToken}.</Trans>
            </p>
            <AmountField
              value={mergeAmount}
              onValueChange={setMergeAmount}
              suffix={<Trans>Shares</Trans>}
              maxValue={mergeMax}
              maxText={market.formatSizeForDisplay(mergeMax)}
              onMaxClick={() => {
                fillMax(mergeMax, setMergeAmount);
              }}
            />
            {/* 官方 testnet 实测 merge 收 0.07% 费（见 outcomeConvertMax.ts 常量注释）；
                只读预估，不进 wire——镜像门 formatOfficialQuote（HALF_UP）。 */}
            <div className="text-muted-foreground flex items-center justify-between">
              <span>
                <Trans>Receive</Trans>
              </span>
              <span className="text-foreground tabular-nums">
                {mergeProceeds === undefined
                  ? "—"
                  : `${formatOfficialQuote(mergeProceeds)} ${market.quoteToken}`}
              </span>
            </div>
            <SubmitRow
              action={mergeAction}
              onClick={() => {
                void runConvert(mergeAction, () => {
                  setMergeAmount("");
                });
              }}
            />
          </TabsContent>

          {question && (
            <TabsContent value="mergeQuestion" className="text-label flex flex-col gap-3">
              <p className="text-muted-foreground">
                <Trans>
                  Merge one Yes share from every outcome in this question into {market.quoteToken}.
                </Trans>
              </p>
              <AmountField
                value={mergeQuestionAmount}
                onValueChange={setMergeQuestionAmount}
                suffix={<Trans>Shares</Trans>}
                maxValue={mergeQuestionMax}
                maxText={market.formatSizeForDisplay(mergeQuestionMax)}
                onMaxClick={() => {
                  fillMax(mergeQuestionMax, setMergeQuestionAmount);
                }}
              />
              <SubmitRow
                action={mergeQuestionAction}
                onClick={() => {
                  void runConvert(mergeQuestionAction, () => {
                    setMergeQuestionAmount("");
                  });
                }}
              />
            </TabsContent>
          )}

          {question && (
            <TabsContent value="negate" className="text-label flex flex-col gap-3">
              <p className="text-muted-foreground">
                <Trans>
                  Convert No shares of this outcome into Yes shares of every other outcome in this
                  question.
                </Trans>
              </p>
              <AmountField
                value={negateAmount}
                onValueChange={setNegateAmount}
                suffix={<Trans>Shares</Trans>}
                maxValue={negateMax}
                maxText={market.formatSizeForDisplay(negateMax)}
                onMaxClick={() => {
                  fillMax(negateMax, setNegateAmount);
                }}
              />
              <SubmitRow
                action={negateAction}
                onClick={() => {
                  void runConvert(negateAction, () => {
                    setNegateAmount("");
                  });
                }}
              />
            </TabsContent>
          )}
        </Tabs>
      </FlatDialogContent>
    </Dialog>
  );
}

function AmountField({
  value,
  onValueChange,
  suffix,
  maxValue,
  maxText,
  onMaxClick,
}: {
  readonly value: string;
  readonly onValueChange: (next: string) => void;
  readonly suffix: ReactNode;
  readonly maxValue: BigNumber;
  readonly maxText: string;
  readonly onMaxClick: () => void;
}): JSX.Element {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-muted-foreground flex items-center justify-between gap-2">
        <span>
          <Trans>Amount</Trans>
        </span>
        <Button
          type="button"
          variant="link"
          size="small"
          className="text-label h-auto p-0"
          disabled={!maxValue.isGreaterThan(0)}
          onClick={onMaxClick}
          data-testid="outcome-convert-max"
        >
          <Trans>
            Avail. <span className="tabular-nums">{maxText}</span>
          </Trans>
        </Button>
      </div>
      <InputGroup className="h-10">
        <OutcomeNumberInput
          data-testid="outcome-convert-amount"
          aria-label={t`Amount`}
          placeholder="0"
          value={value}
          className="text-title tabular-nums"
          onValueChange={onValueChange}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText className="text-label">{suffix}</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

function SubmitRow({
  action,
  onClick,
}: {
  readonly action: OutcomeWriteAction<void>;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <Button
      type="button"
      variant="primary"
      className="w-full"
      disabled={action.disabled}
      loading={action.isPending}
      onClick={onClick}
      data-testid="outcome-convert-submit"
    >
      <Trans>Convert</Trans>
    </Button>
  );
}
