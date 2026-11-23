// Explore › Staking 只读（SIGLA-1053）—— 功能以 web `/staking` 为准，UI 以设计稿 explore-staking.jsx 为准。
// 数据与规则全走 `@sigla/staking` 包根读模型 hook（SIGLA-1052 下沉）：余额四行 / 验证人展示行（「N/A」= 样本不齐位）/
// 三张表排序 / 验证人标签 / 倒计时 / CSV；本屏只装配与渲染。Available to Transfer = spot 侧
// HYPE 可动用额，壳层经 `@sigla/spot` 的 `useHyperEvmGasBalance` 组合（ADR-0107 D4，同 web）。
//
// 版式：一条 FlashList 装整页——列表头 = 页头卡 + 三视图 LineTabs + 当前视图的排序 / 统计窗口下拉；数据随视图换：
// 验证人（全部，不做可见性过滤，同 web）/ Staking Reward History / Staking Action History。三份都是全量读模型，
// 「Load more」= 客户端分段渲染（每次多露一页），同 web 的 tab 内分页口径，不提供每页条数选择。
// 统计窗口取包根 `useStakingValidatorTable().buckets`（24h / 7D / 30D，web 选择器同此三档），默认 7D。
// `maintainVisibleContentPosition` 关掉：三个视图的数据互不相干、排序会整体重排（同 EarnTab / VaultTab）。
//
// 相对旧移动端独有项的删除（PRD 范围原则）：USD 估值 / 加权 APR / Fee discount / 累计 Rewards 卡、
// 「仅活跃且未 jailed」可见性过滤、只读提示与页脚说明。
//
// 写入口（SIGLA-1054）：页头卡下三键 Spot ⇄ Staking / Unstake / Stake；点验证人行 = 开详情 sheet（SIGLA-1423，
// 稿交互；详情底部 Unstake / Stake，Stake 预选该验证人）。路由与访客拉登录归 `useStakingWriteEntry`。
// sheet 全归本 tab 持有（ADR-0233，SIGLA-1915）：验证人详情 / 写动作 / 排序与统计窗口选择三只。详情里点写动作 ⇒
// 详情先收起，原生关闭完成后再走写入口路由（互不相关的 sheet 依次呈现）；选择 sheet 读当下的排序态，选中即生效并收起，
// 取消不改原值。
import { useState, type ReactElement, type ReactNode } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";
import { useHyperEvmGasBalance } from "@sigla/spot";
import {
  useStakingActionTable,
  useStakingOverview,
  useStakingRewardTable,
  useStakingValidatorTable,
  useValidators,
  type ActionSortKey,
  type RewardSortKey,
  type StakingActionDisplayRow,
  type StakingRewardDisplayRow,
  type StakingValidatorDisplayRow,
  type StatsBucket,
  type TableSort,
  type ValidatorSortKey,
} from "@sigla/staking";
import { stakingBalancesView, stakingHeadlineOf } from "@sigla/staking/shell";

import { useAuthedAddress } from "../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { TabBarSpacer } from "../../../platform/navigation/TabBarSpacer";
import {
  Chip,
  ChoiceSheet,
  FlashList,
  LineTabs,
  LoadMoreButton,
  PullRefreshControl,
  Sheet,
  SkeletonList,
  StatePanel,
  useSheetWith,
} from "../../../ui";
import { CsvExportButton } from "../CsvExportButton";
import { StakingActionBar } from "./StakingActionBar";
import {
  STAKING_ACTION_SORT_KEYS,
  STAKING_REWARD_SORT_KEYS,
  STAKING_VALIDATOR_SORT_KEYS,
  useActionSortLabels,
  useRewardSortLabels,
  useStakingBucketLabels,
  useValidatorSortLabels,
} from "./stakingCopy";
import { ValidatorColumnHeader } from "./StakingListParts";
import { StakingOverviewCard } from "./StakingOverviewCard";
import { StakingActionRowView, StakingRewardRowView, ValidatorRowView } from "./StakingRows";
import {
  StakingWriteSheet,
  useStakingWriteEntry,
  type StakingWriteRequest,
} from "./useStakingWriteEntry";
import { ValidatorDetailSheet } from "./ValidatorDetailSheet";

type StakingView = "validators" | "rewards" | "actions";

/** 选择 sheet 的主体：哪一个下拉（三张表的排序 / 统计窗口）。 */
type StakingChoice = "validatorSort" | "rewardSort" | "actionSort" | "bucket";

/** 每次多露的行数（同 web 表格默认页长）。 */
const STAKING_PAGE_SIZE = 25;

type StakingListItem =
  | {
      readonly type: "validator";
      readonly row: StakingValidatorDisplayRow;
      readonly first: boolean;
    }
  | {
      readonly type: "reward";
      readonly row: StakingRewardDisplayRow;
      readonly id: string;
      readonly first: boolean;
    }
  | { readonly type: "action"; readonly row: StakingActionDisplayRow; readonly first: boolean };

function itemKey(item: StakingListItem): string {
  switch (item.type) {
    case "validator":
      return `validator-${item.row.validator.address}`;
    case "reward":
      return `reward-${item.id}`;
    case "action":
      return `action-${item.row.id}`;
  }
}

const arrowOf = (sort: TableSort<string>) => (sort.direction === "asc" ? "↑" : "↓");

export function StakingTab() {
  const address = useAuthedAddress();
  // 换号即重置视图内的分段（同 EarnTab）；排序是设备级持久偏好（SIGLA-1323，同 leaderboard/vaults），
  // 不随换号重置。
  return <StakingTabBody key={address ?? "guest"} address={address} />;
}

function StakingTabBody({ address }: { readonly address: Address | undefined }) {
  const { t, i18n } = useLingui();
  const demand = useScreenDemand();
  const bucketLabels = useStakingBucketLabels();
  const validatorSortLabels = useValidatorSortLabels();
  const rewardSortLabels = useRewardSortLabels();
  const actionSortLabels = useActionSortLabels();

  const validatorsQuery = useValidators(demand);
  const overviewQuery = useStakingOverview(address, demand);
  const spotHype = useHyperEvmGasBalance(address, demand);

  const [view, setView] = useState<StakingView>("validators");
  const [visibleCount, setVisibleCount] = useState(STAKING_PAGE_SIZE);
  const guest = address === undefined;
  const validators = validatorsQuery.data;
  const overview = overviewQuery.data;
  const delegations = overview?.delegations ?? [];

  const validatorTable = useStakingValidatorTable(validators ?? [], delegations);
  const { bucket, setBucket, buckets } = validatorTable;
  const writeEntry = useStakingWriteEntry(bucket);
  const rewardTable = useStakingRewardTable(overview?.rewards ?? []);
  const actionTable = useStakingActionTable(overview?.actions ?? [], validators ?? []);
  const resetPaging = () => setVisibleCount(STAKING_PAGE_SIZE);

  const stakingBalances = stakingBalancesView({
    spotAvailableHype: spotHype?.toFixed(),
    summary: overview?.summary,
  });
  const balances = overview === undefined ? undefined : stakingBalances.balances;
  const headline = stakingHeadlineOf(validators, balances);

  const validatorRows = validatorTable.rows;
  const rewardRows = rewardTable.rows;
  const actionRows = actionTable.rows;
  const validatorSort = validatorTable.sort;
  const rewardSort = rewardTable.sort;
  const actionSort = actionTable.sort;

  const hasStake = balances !== undefined && stakingBalances.hasStake;

  // 详情主体 = 点开那一刻按当前窗口投影好的行；写动作在详情收起后才路由。
  const validatorSheet = useSheetWith<StakingValidatorDisplayRow, StakingWriteRequest>();
  const openValidator = async (row: StakingValidatorDisplayRow) => {
    const outcome = await validatorSheet.present(row);
    if (outcome.status === "confirmed") writeEntry.open(outcome.value);
  };

  const choiceSheet = useSheetWith<StakingChoice>();
  const choiceBody = <K extends string>(config: {
    readonly title: string;
    readonly testID: string;
    readonly options: readonly K[];
    readonly labels: Record<K, string>;
    readonly value: K;
    readonly onSelect: (value: K) => void;
    readonly footer?: ReactNode;
  }) => (
    <ChoiceSheet<K>
      title={config.title}
      testID={config.testID}
      options={config.options.map((value) => ({ value, label: config.labels[value] }))}
      value={config.value}
      footer={config.footer}
      onSelect={(next) => {
        config.onSelect(next);
        resetPaging();
        choiceSheet.controller.confirm();
      }}
    />
  );

  /** 三张表共用的排序下拉（稿 `SkDrop`）：选新列从 asc 起、同列翻向（`nextStakingSort`，同 web 列头）。 */
  const sortButton = <K extends string>(config: {
    readonly id: "validator" | "reward" | "action";
    readonly choice: StakingChoice;
    readonly sort: TableSort<K>;
    readonly labels: Record<K, string>;
  }) => {
    const column = config.labels[config.sort.key];
    return (
      <Chip
        testID={`staking-${config.id}-sort-trigger`}
        rightIcon="chevron-down"
        accessibilityLabel={i18n._(msg({ message: `Sort by ${ph({ column })}` }))}
        onPress={() => void choiceSheet.present(config.choice)}
      >
        {i18n._(msg({ message: `Sort: ${ph({ column })} ${ph({ arrow: arrowOf(config.sort) })}` }))}
      </Chip>
    );
  };

  // 访客没有 Your Stake 列（web 同），排序键也跟着不存在。
  const validatorSortKeys = STAKING_VALIDATOR_SORT_KEYS.filter(
    (key) => !guest || key !== "yourStake",
  );

  /** 选择 sheet 的 body：读当下的排序态 / 窗口（不是打开时的快照）。 */
  const renderChoice = (choice: StakingChoice): ReactElement => {
    switch (choice) {
      case "validatorSort":
        return choiceBody<ValidatorSortKey>({
          title: t`Sort validators`,
          testID: "staking-validator-sort",
          options: validatorSortKeys,
          labels: validatorSortLabels,
          value: validatorSort.key,
          onSelect: validatorTable.onSortChange,
        });
      case "rewardSort":
        return choiceBody<RewardSortKey>({
          title: t`Sort by`,
          testID: "staking-reward-sort",
          options: STAKING_REWARD_SORT_KEYS,
          labels: rewardSortLabels,
          value: rewardSort.key,
          onSelect: rewardTable.onSortChange,
        });
      case "actionSort":
        return choiceBody<ActionSortKey>({
          title: t`Sort by`,
          testID: "staking-action-sort",
          options: STAKING_ACTION_SORT_KEYS,
          labels: actionSortLabels,
          value: actionSort.key,
          onSelect: actionTable.onSortChange,
        });
      case "bucket":
        return choiceBody<StatsBucket>({
          title: t`Statistics window`,
          testID: "staking-bucket",
          options: buckets,
          labels: bucketLabels,
          value: bucket,
          onSelect: setBucket,
          footer: t`Estimated annualized staking yield over the selected statistics window.`,
        });
    }
  };

  const retryOverview = () => void overviewQuery.refetch();

  /** 账户态视图（Reward / Action）的空态：访客与已到的空集同为 empty（同 web 空表）。 */
  const historyEmpty = (kind: "rewards" | "actions"): ReactElement => {
    if (!guest && overview === undefined && overviewQuery.isError) {
      return (
        <StatePanel
          testID={`staking-${kind}-error`}
          message={t`Staking history is unavailable.`}
          onRetry={retryOverview}
        />
      );
    }
    if (!guest && overview === undefined) {
      return (
        <StatePanel testID={`staking-${kind}-loading`} message={t`Loading staking history…`} />
      );
    }
    return kind === "rewards" ? (
      <StatePanel testID="staking-rewards-empty" message={t`No staking rewards yet`} />
    ) : (
      <StatePanel testID="staking-actions-empty" message={t`No staking actions yet`} />
    );
  };

  const listState = (): { items: StakingListItem[]; total: number; empty: ReactElement } => {
    switch (view) {
      case "validators": {
        const empty =
          validators === undefined && validatorsQuery.isError ? (
            <StatePanel
              testID="staking-validators-error"
              message={t`Validators are unavailable. Check your connection and try again.`}
              onRetry={() => void validatorsQuery.refetch()}
            />
          ) : validators === undefined ? (
            // 验证人首读骨架：行版式确定（名称 + 描述 / APR / Stake），照它排色块。
            <SkeletonList
              testID="staking-validators-loading"
              accessibilityLabel={t`Loading…`}
              count={4}
              className="gap-3 pt-1"
              itemClassName="h-[46px] w-full rounded-card"
            />
          ) : (
            <StatePanel testID="staking-validators-empty" message={t`No validators found`} />
          );
        return {
          items: validatorRows
            .slice(0, visibleCount)
            .map((row, index) => ({ type: "validator", row, first: index === 0 })),
          total: validatorRows.length,
          empty,
        };
      }
      case "rewards":
        return {
          // reward 无天然 id：按投影后的序号 + 时间拼（同 web `rowKey`）。
          items: rewardRows.slice(0, visibleCount).map((row, index) => ({
            type: "reward",
            row,
            id: `${String(row.timeMs)}-${String(index)}`,
            first: index === 0,
          })),
          total: rewardRows.length,
          empty: historyEmpty("rewards"),
        };
      case "actions":
        return {
          items: actionRows
            .slice(0, visibleCount)
            .map((row, index) => ({ type: "action", row, first: index === 0 })),
          total: actionRows.length,
          empty: historyEmpty("actions"),
        };
    }
  };
  const { items, total, empty } = listState();
  // 分页由用户点「Load more」触发（取代触底自动加载）；TabBarSpacer 恒在最末。
  const listFooter = (
    <>
      <LoadMoreButton
        testID="staking-load-more"
        remaining={total - visibleCount}
        onPress={() => setVisibleCount((count) => count + STAKING_PAGE_SIZE)}
      />
      <TabBarSpacer />
    </>
  );

  const controls = (): ReactElement => {
    switch (view) {
      case "validators": {
        const bucketLabel = bucketLabels[bucket];
        return (
          <>
            <View className="mb-2.5 flex-row gap-2">
              {sortButton<ValidatorSortKey>({
                id: "validator",
                choice: "validatorSort",
                sort: validatorSort,
                labels: validatorSortLabels,
              })}
              <Chip
                testID="staking-bucket-trigger"
                rightIcon="chevron-down"
                accessibilityLabel={i18n._(
                  msg({ message: `Statistics window: ${ph({ bucketLabel })}` }),
                )}
                onPress={() => void choiceSheet.present("bucket")}
              >
                {i18n._(msg({ message: `APR ${ph({ bucketLabel })}` }))}
              </Chip>
            </View>
            <ValidatorColumnHeader
              aprLabel={validatorSortLabels.apr}
              stakeLabel={validatorSortLabels.stake}
            />
          </>
        );
      }
      case "rewards":
        return (
          <View className="mb-2 flex-row items-center justify-between">
            {sortButton<RewardSortKey>({
              id: "reward",
              choice: "rewardSort",
              sort: rewardSort,
              labels: rewardSortLabels,
            })}
            <CsvExportButton
              testID="staking-rewards-export"
              variant="icon"
              disabled={rewardRows.length === 0}
              request={{
                build: () => rewardTable.csv.build(i18n.locale),
                fileName: rewardTable.csv.fileName,
              }}
            />
          </View>
        );
      case "actions":
        return (
          <View className="mb-2 flex-row items-center justify-between">
            {sortButton<ActionSortKey>({
              id: "action",
              choice: "actionSort",
              sort: actionSort,
              labels: actionSortLabels,
            })}
            <CsvExportButton
              testID="staking-actions-export"
              variant="icon"
              disabled={actionRows.length === 0}
              request={{
                build: () => actionTable.csv.build(i18n.locale),
                fileName: actionTable.csv.fileName,
              }}
            />
          </View>
        );
    }
  };

  const listHeader = (
    <View className="pt-3.5">
      <StakingOverviewCard
        balances={balances}
        spotAvailableKnown={spotHype !== null}
        networkStakeText={headline.networkStakeText}
        yourStakeText={headline.yourStakeText}
        accountError={!guest && overview === undefined && overviewQuery.isError}
        onRetryAccount={retryOverview}
      />
      <StakingActionBar entry={writeEntry} hasStake={hasStake} />
      <View className="mb-3">
        <LineTabs
          testID="staking-view"
          value={view}
          onChange={(next) => {
            setView(next);
            resetPaging();
          }}
          options={[
            { value: "validators", label: t`Validators` },
            { value: "rewards", label: t`Reward History` },
            { value: "actions", label: t`Action History` },
          ]}
        />
      </View>
      {/* 🔒 SIGLA-715：validator 列表是**落盘可恢复**的公共读，冷启首帧画的可能是最长 24h 前的
          stake / APR。恢复后必然有一次 background refetch，这期间 `isFetching` 为真——必须标出来，
          不得让陈旧数据看起来是实时的。 */}
      {view === "validators" && validators !== undefined && validatorsQuery.isFetching && (
        <Text
          testID="staking-validators-updating"
          className="font-normal mb-1.5 px-1 text-caption text-muted-foreground"
        >
          {t`Updating…`}
        </Text>
      )}
      {controls()}
    </View>
  );

  const renderItem = ({ item }: { item: StakingListItem }) => {
    switch (item.type) {
      case "validator":
        return (
          <ValidatorRowView
            row={item.row}
            first={item.first}
            onPress={() => void openValidator(item.row)}
          />
        );
      case "reward":
        return <StakingRewardRowView row={item.row} id={item.id} first={item.first} />;
      case "action":
        return <StakingActionRowView row={item.row} first={item.first} />;
    }
  };

  return (
    <>
      <FlashList
        testID="staking-list"
        data={items}
        keyExtractor={itemKey}
        getItemType={(item) => item.type}
        renderItem={renderItem}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={empty}
        ListFooterComponent={listFooter}
        contentContainerClassName="px-gutter pb-6"
        maintainVisibleContentPosition={{ disabled: true }}
        // 下拉刷新：validators 只有 staleTime 无 refetchInterval，overview 跟着一起重取
        // （两者同屏说一件事，只刷一半会让页头卡与列表错帧，SIGLA-642）。
        refreshControl={
          <PullRefreshControl
            refreshing={validatorsQuery.isRefetching || overviewQuery.isRefetching}
            onRefresh={() => {
              void Promise.allSettled([validatorsQuery.refetch(), overviewQuery.refetch()]);
            }}
          />
        }
      />
      <Sheet controller={validatorSheet.controller} testID="staking-validator-native-sheet">
        {validatorSheet.subject !== null && (
          <ValidatorDetailSheet
            row={validatorSheet.subject}
            bucketLabel={bucketLabels[bucket]}
            showYourStake={!guest}
            onWrite={validatorSheet.controller.confirm}
          />
        )}
      </Sheet>
      <Sheet controller={choiceSheet.controller} testID="staking-choice-native-sheet">
        {choiceSheet.subject !== null && renderChoice(choiceSheet.subject)}
      </Sheet>
      <StakingWriteSheet sheet={writeEntry.sheet} />
    </>
  );
}
