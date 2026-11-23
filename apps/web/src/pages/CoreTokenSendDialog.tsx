/**
 * CoreTokenSendDialog —— Send Tokens 模态框（Core Token Send）。
 *
 * 结构照官方：目的地地址 / 账户档 / 币种 / 金额（带 MAX）/ Send。账户档随账户模式收敛——
 * 统一账户单档（Trading Account，强制 Spot 腿），分离账户 Perps / Spot 双档可切。
 * 币种下拉只列**用户自己持有的** spot 余额行（候选集由 funds `toCoreTokenSendCoinOptions` 装配），
 * 从余额表哪一行点进来就预选哪一个；Perps 档只能发 USDC，此时币种退化为只读文本。
 *
 * 提交前必过 Destination Pre-Transfer Check：命中制裁名单直接拒发；需要收费或目的地从未
 * 发过交易时先要用户显式确认；两者皆无则一步完成，不弹任何确认框。
 */
import { useRef, useState, type FormEvent } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";
import { ChevronDown } from "lucide-react";

import type { AccountAbstractionMode } from "@sigla/account";
import { unconfirmedWriteText, usesUnifiedBalance } from "@sigla/account/shell";
import {
  useCoreTokenSend,
  type CoreTokenSendCoinOption,
  type CoreTokenSendOutcome,
} from "@sigla/funds";
import { isAmbiguousUserSignedWrite, withThousands } from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@sigla/uikit/ui/input-group";
import { Popover, PopoverAnchor, PopoverContent } from "@sigla/uikit/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import { CoreTokenSendConfirmDialog } from "@/pages/CoreTokenSendConfirmDialog";
import { FundingWalletError } from "@/pages/funding";
import { useAmountAdmissionGate } from "@/pages/numericAdmissionGate";

const ZERO_AMOUNT = new BigNumber(0);

/**
 * 下拉估值格式同 Balances 表 USDC Value（`BalancesView.tsx` 的 `formatUsdc`，ROUND_DOWN；
 * 方向待官方对账复核，SIGLA-737 已标记未决——这里保持同一口径，不单独改判）。
 */
function formatUsdcValue(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- 同 BalancesView.tsx formatUsdc，方向待官方实测
  return `$${withThousands(value.toFixed(2, BigNumber.ROUND_DOWN))}`;
}

interface CoreTokenSendDialogProps {
  /** 点进来的那一行——币种下拉的初值，也是候选集缺位时的兜底。 */
  readonly initialCoin: CoreTokenSendCoinOption;
  /** 币种下拉的候选集：用户持有的 spot 余额行。只有一项时下拉退化为只读文本。 */
  readonly coinOptions: readonly CoreTokenSendCoinOption[];
  /** Perps 档可用额度口径：`clearinghouseState.withdrawable`。 */
  readonly perpsWithdrawable: BigNumber;
  readonly accountMode: AccountAbstractionMode | undefined;
  readonly refreshBalances: () => Promise<void>;
  /** Hide Balances 开关：下拉里的 USDC 估值同 Balances 表一样打码（SIGLA-1293）。 */
  readonly maskBalances?: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function CoreTokenSendDialog({
  initialCoin,
  coinOptions,
  perpsWithdrawable,
  accountMode,
  refreshBalances,
  maskBalances = false,
  open,
  onOpenChange,
}: CoreTokenSendDialogProps) {
  const { i18n, t } = useLingui();
  const unifiedBalance = usesUnifiedBalance(accountMode);
  // 选中的是**哪个资产**（身份）存 state，余额则每帧从候选集现取——余额是实时读态，
  // 把整个 option 冻在 state 里会让 MAX 不再跟着 webData2 推送走。
  const [selectedAsset, setSelectedAsset] = useState(initialCoin);
  const liveCoin = coinOptions.find(
    (option) => option.asset.tokenIndex === selectedAsset.asset.tokenIndex,
  );
  // 选中的币从候选集里消失了（余额归零后 HL 不再下发该行）时**不回落到别的币**：
  // 悄悄换掉资产而金额、精度、目的地照旧，等于让用户按 A 的心智提交一笔 B。
  // 保留身份、把额度按 0 处理 —— MAX 显示 0、金额校验 exceeds-balance、提交禁用。
  const selectedCoin = liveCoin ?? { ...selectedAsset, total: ZERO_AMOUNT, hold: ZERO_AMOUNT };
  const [destination, setDestination] = useState("");
  const [isRecentDestinationsOpen, setIsRecentDestinationsOpen] = useState(false);
  const [recentDestinationsPortalContainer, setRecentDestinationsPortalContainer] =
    useState<HTMLDivElement | null>(null);
  const [amount, setAmount] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const destinationInputRef = useRef<HTMLInputElement>(null);
  const control = useCoreTokenSend({
    spotAsset: selectedCoin.asset,
    spotTotal: selectedCoin.total,
    spotHold: selectedCoin.hold,
    perpsWithdrawable,
    accountMode,
    refreshBalances,
  });
  // Perps 档只发 USDC；Spot 档用余额行的币种名。
  const coin = control.leg === "perps" ? control.asset.displayName : selectedCoin.coin;
  // Perps 档只有 USDC 可发；Spot 档只持有一个 token 时下拉也没得选，都退化为只读文本。
  const isCoinSelectable = control.leg !== "perps" && coinOptions.length > 1;

  // 小数位跟随当前档（Spot = token 的 weiDecimals，Perps = 2）：超精度的键闸掉，静默 + sr-only 播报。
  const { guardChange, announcement } = useAmountAdmissionGate(
    control.asset.decimals,
    t`Invalid value`,
  );

  const trimmedDestination = destination.trim();
  // 制裁是地址的属性：换个地址就该自己解除，不用关掉弹窗重开。
  const isSanctioned =
    control.sanctionedDestination !== null &&
    control.sanctionedDestination === trimmedDestination.toLowerCase();
  // 结果未确认（超时 / 断线）：HL 可能已受理，同一表单不得一键重发；关闭弹窗（control.reset）才复位。
  const unconfirmed = isAmbiguousUserSignedWrite(control.error);
  const destinationIssue = control.validateDestination(destination);
  const amountIssue = control.validateAmount(amount);
  const destinationError =
    destinationIssue === "invalid-address"
      ? t`Enter a valid Hyperliquid account address`
      : destinationIssue === "self-transfer"
        ? t`You cannot send to your own account`
        : destinationIssue === "system-address-mismatch"
          ? i18n._(
              msg({
                message: `This is another token's HyperEVM system address. Sending ${ph({ coin })} there would lose it permanently.`,
              }),
            )
          : null;
  const amountError =
    amountIssue === "nan" || amountIssue === "non-positive"
      ? t`Enter an amount greater than zero`
      : amountIssue === "exceeds-balance"
        ? t`Amount exceeds your available balance`
        : null;

  const canSubmit =
    control.isEnabled &&
    destinationIssue === null &&
    amountIssue === null &&
    !isSanctioned &&
    !control.isPending &&
    !unconfirmed;

  const settle = (outcome: CoreTokenSendOutcome | undefined): void => {
    if (outcome?.kind === "sent") onOpenChange(false);
  };

  const runSend = (run: () => Promise<CoreTokenSendOutcome>): void => {
    void submitToast({
      loading: t`Submitting transfer…`,
      run,
      resolve: (outcome) =>
        outcome.kind === "sent"
          ? { tone: "success", message: t`Transfer submitted` }
          : outcome.kind === "blocked"
            ? { tone: "error", message: t`This address cannot receive transfers.` }
            : { tone: "warning", message: t`Confirm the transfer details to continue` },
      resolveError: (error) =>
        isAmbiguousUserSignedWrite(error)
          ? unconfirmedWriteText(i18n)
          : t`The transfer could not be completed.`,
    }).then(settle);
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!canSubmit) return;
    runSend(() => control.submit({ destination, amount }));
  };

  const closeAll = (next: boolean): void => {
    if (!next) {
      control.reset();
      setAcknowledged(false);
      setIsRecentDestinationsOpen(false);
    }
    onOpenChange(next);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={closeAll}>
        <DialogContent
          ref={setRecentDestinationsPortalContainer}
          data-testid="core-token-send-dialog"
        >
          <DialogHeader>
            <DialogTitle>
              <Trans>Send Tokens</Trans>
            </DialogTitle>
            <DialogDescription>
              <Trans>
                Send tokens to another account on the Hyperliquid blockchain (HyperCore).
              </Trans>
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <FieldGroup>
              <Field data-invalid={destinationError !== null}>
                <FieldLabel htmlFor="core-token-send-destination">
                  <Trans>Destination address</Trans>
                </FieldLabel>
                <Popover
                  open={
                    isRecentDestinationsOpen &&
                    destination.length === 0 &&
                    control.recentDestinations.length > 0
                  }
                  onOpenChange={setIsRecentDestinationsOpen}
                >
                  <PopoverAnchor asChild>
                    <InputGroup>
                      <InputGroupInput
                        ref={destinationInputRef}
                        id="core-token-send-destination"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="0x..."
                        data-testid="core-token-send-destination"
                        value={destination}
                        aria-invalid={destinationError !== null}
                        onFocus={() => setIsRecentDestinationsOpen(true)}
                        onBlur={() => setIsRecentDestinationsOpen(false)}
                        onChange={(event) => {
                          setDestination(event.currentTarget.value);
                          if (event.currentTarget.value.length > 0) {
                            setIsRecentDestinationsOpen(false);
                          }
                        }}
                      />
                      {control.recentDestinations.length > 0 ? (
                        <InputGroupAddon align="inline-end">
                          <InputGroupButton
                            size="icon-xs"
                            aria-label={t`Recent recipients`}
                            data-testid="core-token-send-recent-trigger"
                            onClick={() => {
                              const next = !isRecentDestinationsOpen;
                              setIsRecentDestinationsOpen(next);
                              if (next) destinationInputRef.current?.focus();
                            }}
                          >
                            <ChevronDown aria-hidden />
                          </InputGroupButton>
                        </InputGroupAddon>
                      ) : null}
                    </InputGroup>
                  </PopoverAnchor>
                  <PopoverContent
                    align="start"
                    portalContainer={recentDestinationsPortalContainer}
                    className="w-(--radix-popover-trigger-width)"
                    data-testid="core-token-send-recent-list"
                    onOpenAutoFocus={(event) => event.preventDefault()}
                  >
                    <p className="text-muted-foreground text-label px-2 py-1">
                      <Trans>Recent recipients</Trans>
                    </p>
                    <div className="flex flex-col gap-0.5">
                      {control.recentDestinations.map((recent) => (
                        <Button
                          key={recent.address.toLowerCase()}
                          type="button"
                          variant="ghost"
                          className="w-full justify-start overflow-hidden px-2 font-mono"
                          data-testid={`core-token-send-recent-${recent.address}`}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => {
                            setDestination(recent.address);
                            setIsRecentDestinationsOpen(false);
                          }}
                        >
                          <span className="truncate">{recent.address}</span>
                        </Button>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
                {destinationError ? <FieldError>{destinationError}</FieldError> : null}
              </Field>

              <Field>
                <FieldLabel>
                  <Trans>Account</Trans>
                </FieldLabel>
                {control.legs.length > 1 ? (
                  <ToggleGroup
                    type="single"
                    value={control.leg}
                    // 换档换的是资产：金额与「我确认这不是跨链提现」的勾选都属于上一笔，
                    // 必须一起作废，不能让下一笔带着已勾选的确认框开场。
                    onValueChange={(value) => {
                      if (value !== "perps" && value !== "spot") return;
                      control.selectLeg(value);
                      setAmount("");
                      setAcknowledged(false);
                    }}
                    variant="outline"
                    size="sm"
                    aria-label={t`Account`}
                    data-testid="core-token-send-account"
                  >
                    <ToggleGroupItem value="perps" data-testid="core-token-send-account-perps">
                      <Trans>Perps Account</Trans>
                    </ToggleGroupItem>
                    <ToggleGroupItem value="spot" data-testid="core-token-send-account-spot">
                      <Trans>Spot Account</Trans>
                    </ToggleGroupItem>
                  </ToggleGroup>
                ) : (
                  // 单档有两种来由：统一账户（官方叫 Trading Account）与「模式还没读到」。
                  // 后者只知道当前走的是 Spot 腿，不能替用户断言他是统一账户。
                  <FieldDescription data-testid="core-token-send-account">
                    {unifiedBalance ? <Trans>Trading Account</Trans> : <Trans>Spot Account</Trans>}
                  </FieldDescription>
                )}
              </Field>

              <Field>
                {/* 只读档渲染的是 `FieldDescription`（无 id），`htmlFor` 指过去就是个空引用。 */}
                <FieldLabel {...(isCoinSelectable ? { htmlFor: "core-token-send-coin" } : {})}>
                  <Trans>Coin</Trans>
                </FieldLabel>
                {!isCoinSelectable ? (
                  <FieldDescription data-testid="core-token-send-coin">{coin}</FieldDescription>
                ) : (
                  <Select
                    value={String(selectedCoin.asset.tokenIndex)}
                    // 换币种 = 换资产：金额按上一个币的精度量化、可用额度也是它的，
                    // 与换档同一口径全部作废（内核侧按 token 让待确认的那一笔失效）。
                    onValueChange={(value) => {
                      const next = coinOptions.find(
                        (option) => String(option.asset.tokenIndex) === value,
                      );
                      if (next === undefined) return;
                      // 内核按 token 派生 `confirmation`，光靠它只是「当前不显示」——
                      // 待发的那一笔还在 parked 里，换回原币会让确认框自己弹回来。必须真作废。
                      control.cancelConfirmation();
                      setSelectedAsset(next);
                      setAmount("");
                      setAcknowledged(false);
                    }}
                  >
                    <SelectTrigger
                      id="core-token-send-coin"
                      size="sm"
                      className="w-full justify-between"
                      data-testid="core-token-send-coin"
                    >
                      {/* 显式给 children：Radix 默认会把选中 SelectItem 的整段内容（含估值）
                          镜像进触发器，这里只要币名。 */}
                      <SelectValue>{selectedCoin.coin}</SelectValue>
                    </SelectTrigger>
                    {/*
                      下拉内容留在默认的 body portal：挂进 DialogContent 会让它落在
                      `translate(-50%,-50%)` 的祖先里，popper 的碰撞检测按错了包含块，
                      长币种列表会被推出视口。
                      （层级不再需要在这里操心：ADR-0128 把浮层刻度定死在弹窗之上，
                      SelectContent 自带 `z-(--z-overlay)` 恒高于 `--z-modal`。）
                    */}
                    <SelectContent>
                      {coinOptions.map((option) => (
                        <SelectItem
                          key={option.asset.tokenIndex}
                          value={String(option.asset.tokenIndex)}
                          data-testid={`core-token-send-coin-${option.asset.tokenIndex}`}
                        >
                          <span className="flex w-full items-center justify-between gap-2">
                            <span>{option.coin}</span>
                            <span className="text-muted-foreground tabular-nums">
                              {maskBalance(
                                option.usdcValue === null
                                  ? "--"
                                  : formatUsdcValue(option.usdcValue),
                                maskBalances,
                              )}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Field>

              <Field data-invalid={amountError !== null}>
                <FieldLabel htmlFor="core-token-send-amount">
                  <Trans>Amount</Trans>
                </FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="core-token-send-amount"
                    inputMode="decimal"
                    autoComplete="off"
                    data-testid="core-token-send-amount"
                    value={amount}
                    aria-invalid={amountError !== null}
                    onChange={(event) => guardChange(amount, event.currentTarget.value, setAmount)}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      data-testid="core-token-send-max"
                      onClick={() => setAmount(control.maximum.toFixed())}
                    >
                      <Trans>MAX</Trans>
                    </InputGroupButton>
                    {coin}
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription data-testid="core-token-send-available">
                  <Trans>Available</Trans>:{" "}
                  {maskBalance(
                    `${withThousands(control.maximum.toFixed(control.asset.decimals))} ${coin}`,
                    maskBalances,
                  )}
                </FieldDescription>
                {amountError ? <FieldError>{amountError}</FieldError> : null}
                {/* 精度轴静默拒绝的唯一反馈通道（ADR-0140 决策 3）：零布局高度，仅读屏可感知。 */}
                <span role="status" aria-live="polite" className="sr-only">
                  {announcement}
                </span>
              </Field>
            </FieldGroup>

            {control.isMasterRequired ? (
              <p
                className="text-muted-foreground text-label"
                data-testid="core-token-send-master-required"
              >
                <Trans>Sending is only available from your master account.</Trans>
              </p>
            ) : null}
            {isSanctioned ? (
              <p
                className="text-short text-label"
                role="alert"
                data-testid="core-token-send-sanctioned"
              >
                <Trans>This address cannot receive transfers.</Trans>
              </p>
            ) : null}
            {control.error ? <FundingWalletError error={control.error} /> : null}

            <DialogFooter>
              <Button
                type="submit"
                variant="primary"
                data-testid="core-token-send-submit"
                loading={control.isPending}
                disabled={!canSubmit}
              >
                <Trans context="token-send-action">Send</Trans>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <CoreTokenSendConfirmDialog
        confirmation={control.confirmation}
        coin={coin}
        error={control.error}
        isPending={control.isPending}
        locked={unconfirmed}
        acknowledged={acknowledged}
        onAcknowledgedChange={setAcknowledged}
        onCancel={() => {
          control.cancelConfirmation();
          setAcknowledged(false);
        }}
        onConfirm={() => runSend(() => control.confirm())}
      />
    </>
  );
}
