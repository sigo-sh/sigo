// Explore › Staking · Stake / Unstake sheet（SIGLA-1054）——`tokenDelegate`，功能同 web `StakeDialog`，版式按
// 设计稿 explore-staking.jsx `SkStakeSheet`（验证人选择卡 → 可搜索列表，选完回到表单）。
//
// 规则全走 `@sigla/staking/shell` 的纯投影：候选项 `stakingValidatorOptionViews`（stake 列全部含 jailed，unstake 只列
// 有委托，按量 desc）、委托定位与 1 天锁定 `stakingDelegationOf`、上限量化 / 校验 `stakingAmountInputOf`。
// 两处只在 unstake 成立：
//  1. 可用额是**该验证人的委托量**，不是账户里的 undelegated；
//  2. 该笔委托的 1 天锁定未到期时提交禁用，并写明可解锁时间。
// 从验证人行 / 详情点进来时带 `validator` 预选（同 web `preselectedValidator`）。
//
// 验证人列表是叠放在表单上的子 sheet（ADR-0233，SIGLA-1915）：选中 ⇒ 确认并回到表单，✕ / 下拉 ⇒ 取消、原选择不变；
// 表单的金额、所选验证人与滚动位置在子 sheet 期间保持挂载不丢。列表是动态高 sheet 内的短列表（验证人数十个量级）：
// `.map()` + 封顶 `SheetScrollView`（同 `ChoiceSheet`）。搜索按名字（同 web cmdk `value={name}`）。
import { useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import { formatDateTime, withThousands, type Address } from "@sigla/shared-kernel";
import {
  useStakingOverview,
  useTokenDelegate,
  useValidators,
  type StakingOverview,
  type StakingValidatorOptionView,
  type StatsBucket,
  type TokenDelegateIntent,
  type Validator,
} from "@sigla/staking";
import {
  stakingAmountInputOf,
  stakingBalanceRowsOf,
  stakingBalancesView,
  stakingDelegationOf,
  stakingValidatorOptionViews,
} from "@sigla/staking/shell";
import { useHideBalances } from "@sigla/trade-settings";

import { useSecondClock } from "../../../platform/clock/useSecondClock";
import { SubmitFeedbackNotice } from "../../../platform/feedback/SubmitFeedbackNotice";
import { useSheetSubmitFeedback } from "../../../platform/feedback/useSheetSubmitFeedback";
import { maskBalance } from "../../../platform/format/maskPnl";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Button,
  FieldError,
  Icon,
  Row,
  SearchField,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  StatePanel,
  Tag,
  useSheet,
} from "../../../ui";
import { useStakingBalanceRowLabels } from "./stakingCopy";
import { StakingAmountInput, StakingSheetPlaceholder } from "./StakingSheetParts";
import {
  useRefreshStakingAccount,
  useStakingSheetSession,
  useStakingWriteErrorMessage,
} from "./stakingSheetSession";

export type StakingDelegateMode = "stake" | "unstake";

interface StakingDelegateSheetProps {
  readonly address: Address;
  readonly mode: StakingDelegateMode;
  /** 预选的验证人地址（从验证人行 / 详情进来）；null = 让用户选。 */
  readonly validator: string | null;
  /** 选择卡 APR 的统计窗口（与 Staking 列表当前窗口一致）。 */
  readonly bucket: StatsBucket;
  /** 提交成功后请持有者收起 sheet。 */
  readonly onClose: () => void;
}

export function StakingDelegateSheet({
  address,
  mode,
  validator,
  bucket,
  onClose,
}: StakingDelegateSheetProps) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const session = useStakingSheetSession(address);
  const validators = useValidators(demand);
  const overview = useStakingOverview(address, demand);
  const title = mode === "unstake" ? t`Unstake` : t`Stake`;

  if (session.stale) return null;
  if (!session.walletReady || validators.data === undefined || overview.data === undefined) {
    const failed =
      (validators.data === undefined && validators.isError) ||
      (overview.data === undefined && overview.isError);
    return (
      <StakingSheetPlaceholder
        title={title}
        testID="staking-delegate-sheet"
        walletReady={session.walletReady}
        onRetry={
          session.walletReady && failed
            ? () => {
                void validators.refetch();
                void overview.refetch();
              }
            : undefined
        }
      />
    );
  }
  return (
    <StakingDelegateForm
      address={address}
      mode={mode}
      initialValidator={validator}
      bucket={bucket}
      validators={validators.data}
      overview={overview.data}
      title={title}
      onClose={onClose}
    />
  );
}

function StakingDelegateForm({
  address,
  mode,
  initialValidator,
  bucket,
  validators,
  overview,
  title,
  onClose,
}: {
  readonly address: Address;
  readonly mode: StakingDelegateMode;
  readonly initialValidator: string | null;
  readonly bucket: StatsBucket;
  readonly validators: readonly Validator[];
  readonly overview: StakingOverview;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const hideBalances = useHideBalances();
  const rowLabels = useStakingBalanceRowLabels();
  const delegate = useTokenDelegate();
  const refresh = useRefreshStakingAccount(address);
  const errorMessage = useStakingWriteErrorMessage();
  const { feedback, submitAndClose } = useSheetSubmitFeedback(onClose);
  const unstaking = mode === "unstake";
  // 锁定倒计时只在 unstake 有意义；stake 不订阅秒钟。
  const now = useSecondClock(unstaking);
  const [validator, setValidator] = useState<string | null>(initialValidator);
  const picker = useSheet<string>();
  const [amount, setAmount] = useState("");

  const { delegations } = overview;
  const options = stakingValidatorOptionViews(validators, delegations, unstaking, i18n.locale);
  // 与列表同口径的 Est. APR（无样本对齐时为 null，选择卡不显示）。
  const {
    selected,
    delegation,
    isLocked: locked,
    aprText,
  } = stakingDelegationOf({
    validators,
    delegations,
    validator,
    unstaking,
    nowMs: now,
    bucket,
  });
  const { balances } = stakingBalancesView({
    spotAvailableHype: undefined,
    summary: overview.summary,
  });
  const { maximum, issue } = stakingAmountInputOf(
    amount,
    unstaking ? (delegation?.amountHype ?? "0") : balances.availableToStakeHype,
  );
  const balanceRows = stakingBalanceRowsOf(balances, {
    hide: ["availableToTransfer", "pendingWithdrawals"],
  });
  const pending = feedback.isPending;
  // 结果未确认（超时 / 断线）后锁定本次打开的 sheet，关掉重开才能再提交（SIGLA-1398 包 A）。
  const canSubmit =
    issue === null && !pending && !feedback.isLocked && selected !== undefined && !locked;

  const edit = (next: string) => {
    if (next === amount) return;
    setAmount(next);
    feedback.reset();
  };

  const submit = () => {
    if (!canSubmit) return;
    const intent: TokenDelegateIntent = {
      validator: selected.address,
      hype: amount,
      isUndelegate: unstaking,
    };
    void submitAndClose({
      run: async () => {
        await delegate.mutateAsync(intent);
        await refresh();
      },
      resolve: () => ({
        tone: "success",
        message: unstaking ? t`Unstaked successfully` : t`Staked successfully`,
      }),
      resolveError: errorMessage,
      pendingMessage: t`Submitting…`,
    });
  };

  // 子 sheet 确认才换；取消（✕ / 下拉）不动原选择。
  const pickValidator = async () => {
    const outcome = await picker.present();
    if (outcome.status !== "confirmed") return;
    const address = outcome.value;
    // 换验证人即换可用额来源（unstake）：金额清空（同 web）。
    if (address !== validator) {
      setValidator(address);
      setAmount("");
      feedback.reset();
    }
  };

  const unlockAt =
    locked && delegation !== undefined
      ? formatDateTime(delegation.lockedUntilMs, i18n.locale)
      : undefined;

  return (
    <View testID="staking-delegate-sheet">
      <SheetHeader title={title} titleTestID="staking-delegate-title" />
      <View className="gap-3 px-5 pb-2">
        <Pressable
          testID="staking-delegate-validator"
          accessibilityRole="button"
          accessibilityLabel={selected?.name ?? t`Select a Validator`}
          accessibilityHint={t`Choose a validator`}
          accessibilityState={{ disabled: pending }}
          disabled={pending}
          onPress={() => void pickValidator()}
          className="min-h-[52px] flex-row items-center gap-2.5 rounded-lg bg-fill-2 px-3 py-2"
        >
          <View className="min-w-0 flex-1">
            <Text className="font-normal text-caption text-muted-foreground">{t`Validator`}</Text>
            <Text
              testID="staking-delegate-validator-name"
              numberOfLines={1}
              className={`mt-0.5 text-title ${selected === undefined ? "font-medium text-muted-foreground" : "font-bold text-foreground"}`}
            >
              {selected?.name ?? t`Select a Validator`}
            </Text>
          </View>
          {selected?.isJailed === true && <Tag tone="down">{t`OFFLINE`}</Tag>}
          {aprText !== null && (
            <Text
              testID="staking-delegate-validator-apr"
              className="font-mono text-label text-long"
            >
              <Trans>{aprText} APR</Trans>
            </Text>
          )}
          <Icon name="chevron-forward" size={16} color={colors.text3} />
        </Pressable>
        <StakingAmountInput
          testID="staking-delegate"
          value={amount}
          onChange={edit}
          maximum={maximum}
          issue={issue}
          availableLabel={unstaking ? t`Available to Unstake` : t`Available to Stake`}
          availableValue={maskBalance(`${withThousands(maximum.toFixed())} HYPE`, hideBalances)}
          disabled={pending}
        />
        {!unstaking && (
          <>
            <View className="px-[2px]">
              {/* 同 web StakeDialog：选了验证人即列其地址，提交前可核对。 */}
              {selected !== undefined && (
                <Row
                  size="sm"
                  label={t`Validator Address`}
                  value={selected.address}
                  testID="staking-delegate-validator-address"
                />
              )}
              {balanceRows.map((row) => (
                <Row
                  key={row.key}
                  size="sm"
                  label={rowLabels[row.key]}
                  value={maskBalance(row.value, hideBalances)}
                  testID={`staking-delegate-${row.key}`}
                />
              ))}
            </View>
            <Text className="font-normal text-label text-muted-foreground">
              {t`The staking lockup period is 1 day.`}
            </Text>
          </>
        )}
        {unlockAt !== undefined && (
          <FieldError testID="staking-delegate-lockup">
            {i18n._(
              msg({
                message: `Unstaking is disabled for a lockup period after each staking. You can unstake after ${ph({ unlockAt })}.`,
              }),
            )}
          </FieldError>
        )}
        <SubmitFeedbackNotice state={feedback.state} testID="staking-delegate-feedback" />
        <Button
          testID="staking-delegate-submit"
          size="large"
          full
          variant={unstaking ? "secondary" : "primary"}
          disabled={!canSubmit}
          onPress={submit}
        >
          {title}
        </Button>
      </View>
      <Sheet controller={picker} testID="staking-validator-picker-native-sheet">
        <ValidatorPicker
          title={title}
          options={options}
          value={selected?.address ?? null}
          // stake 模式的量是 validator 总质押（公开数据），不遮；unstake 模式是用户委托量（我的委托），遮。
          maskAmount={unstaking && hideBalances}
          onSelect={picker.confirm}
        />
      </Sheet>
    </View>
  );
}

/** 叠放的验证人选择 sheet（稿 `pick` 态）：标题（✕ 取消）+ 搜索框 + 候选列表（名字 / OFFLINE / 紧凑量）。 */
function ValidatorPicker({
  title,
  options,
  value,
  maskAmount,
  onSelect,
}: {
  readonly title: string;
  readonly options: readonly StakingValidatorOptionView[];
  /** 当前选中验证人的规范地址（来自验证人列表，与候选项同源，可直接全等比较）。 */
  readonly value: string | null;
  /** unstake 模式下右侧量是用户的委托（我的委托），Hide Balances 开时遮；stake 模式是公开总质押，不遮。 */
  readonly maskAmount: boolean;
  readonly onSelect: (address: string) => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible =
    needle === ""
      ? options
      : options.filter((option) => option.validator.name.toLowerCase().includes(needle));
  return (
    <View testID="staking-validator-picker">
      <SheetHeader title={title} />
      <View className="gap-2 px-5">
        {/* 不 autoFocus：键盘一弹列表只剩两三行，多数人不搜直接点（同 `FundingAssetSheet`）。 */}
        <SearchField
          testID="staking-validator-search"
          clearTestID="staking-validator-search-clear"
          value={query}
          onChangeText={setQuery}
          placeholder={t`Search validators`}
        />
      </View>
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="px-5 pb-2"
        accessibilityRole="radiogroup"
      >
        {visible.length === 0 ? (
          <StatePanel testID="staking-validator-picker-empty" message={t`No validators found`} />
        ) : (
          visible.map(({ validator, amountText }, index) => {
            const isSelected = validator.address === value;
            return (
              <Pressable
                key={validator.address}
                testID={`staking-validator-option-${validator.address}`}
                accessibilityRole="radio"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={validator.name}
                onPress={() => onSelect(validator.address)}
                className={`flex-row items-center gap-3 py-3 ${index === 0 ? "" : "border-t border-hair"}`}
              >
                <View className="min-w-0 flex-1">
                  <View className="flex-row items-center gap-1.5">
                    <Text
                      numberOfLines={1}
                      className={`shrink text-title ${isSelected ? "font-bold text-foreground" : "font-medium text-muted-foreground"}`}
                    >
                      {validator.name}
                    </Text>
                    {validator.isJailed && <Tag tone="down">{t`OFFLINE`}</Tag>}
                  </View>
                  <Text className="mt-0.5 font-mono text-label text-muted-foreground">
                    {maskBalance(`${amountText} HYPE`, maskAmount)}
                  </Text>
                </View>
                {isSelected && <Icon name="checkmark" size={18} color={colors.primary} />}
              </Pressable>
            );
          })
        )}
      </SheetScrollView>
    </View>
  );
}
