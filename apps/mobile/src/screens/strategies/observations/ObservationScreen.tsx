// 自定义观察点详情（SIG-213，spec §14.9）——overlay `/strategy-observation?id=`，观察点库的行进入。主内容是白话说明（不放代码）：
// What it watches（说明 + Gives / Reads）→ Used by（哪些策略的哪一版在用、各钉着哪个修订；策略最新版本落后的行 warning「New version」
// + Update，确认 sheet 写明存成新版本、在跑的部署不动）。右上 ⋯ → View code（只读 sheet）；底栏 Edit with AI 回存它的那个 Bot。
// 存成新版本后屏顶一条成功提示。稿 `mobile-observation` 只当参考（ADR-0359）。
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import { formatDate } from "@sigla/shared-kernel";
import {
  useCustomObservations,
  type CustomObservationListItem,
  type CustomObservationUse,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import {
  canUpdateObservationUse,
  givesLabel,
  observationStrategyCount,
  readsLabel,
  savedByText,
  usageLine,
} from "@sigla/strategy/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  ActionMenu,
  BottomActionBar,
  Button,
  Callout,
  Card,
  Header,
  Icon,
  LoadingPanel,
  Row,
  Screen,
  StatePanel,
  Tag,
  useSheetWith,
} from "../../../ui";
import { useBotOwnerSession } from "../../bot/useBotOwnerSession";
import { SectionHeader } from "../StrategyInfo";
import { UsedByCount } from "./ObservationParts";
import {
  ObservationCodeSheet,
  UpdateObservationSheet,
  type UpdateObservationSubject,
} from "./ObservationSheets";

export function ObservationScreen() {
  const { t } = useLingui();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  // 详情读库列表里的那一条（列表已带说明、Reads 与 Used by），代码只在 View code 时按修订去取
  const observations = useCustomObservations(session, demand);
  const item = observations.data?.find((candidate) => candidate.id === id);

  if (session !== undefined && session !== null && item !== undefined) {
    return <ObservationBody session={session} item={item} />;
  }
  // 未登录、或库里已没有这一条（被删 / 链接过期）：一句话；否则在加载或加载失败
  const missing = session === null || (observations.data !== undefined && item === undefined);
  return (
    <Screen surface="grouped" underHeader testID="observation-screen">
      <Header title="" border={false} />
      {missing ? (
        <StatePanel
          testID="observation-missing"
          fill
          message={t`This observation is no longer in your library.`}
        />
      ) : observations.isError ? (
        <StatePanel
          testID="observation-error"
          fill
          tone="short"
          message={t`Couldn’t load this observation. Check your connection and try again.`}
          onRetry={() => void observations.refetch()}
        />
      ) : (
        <LoadingPanel />
      )}
    </Screen>
  );
}

function ObservationBody({
  session,
  item,
}: {
  readonly session: StrategyOwnerSession;
  readonly item: CustomObservationListItem;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const demand = useScreenDemand();
  const bots = useBots(session, demand);
  const codeSheet = useSheetWith<CustomObservationListItem>();
  const updateSheet = useSheetWith<UpdateObservationSubject, number>();
  const [saved, setSaved] = useState<{ strategy: string; number: number } | null>(null);
  const botsById = new Map((bots.data ?? []).map((bot) => [bot.botId, bot]));
  const editWithAi = () => {
    const provenance = item.provenance;
    if (provenance?.kind === "bot" && botsById.has(provenance.botId)) {
      router.push({
        pathname: "/bot-chat",
        params: {
          bot: provenance.botId,
          // 末尾空格留在代码里拼：译文里尾随空白会被 i18n 质量闸判错
          draft: `${i18n._(
            msg({ message: `Let’s improve my observation “${ph({ name: item.name })}”:` }),
          )} `,
        },
      });
    } else {
      router.navigate("/bot");
    }
  };
  const update = (use: CustomObservationUse) =>
    void updateSheet.present({ observation: item, use }).then((outcome) => {
      if (outcome.status === "confirmed") {
        setSaved({ strategy: use.scriptName, number: outcome.value });
      }
    });

  return (
    <Screen surface="grouped" underHeader testID="observation-screen">
      <Header
        title=""
        border={false}
        right={
          <ActionMenu
            title={t`More`}
            testID="observation-more"
            accessibilityLabel={t`More`}
            actions={[
              {
                key: "view-code",
                label: t`View code`,
                systemImage: "chevron.left.forwardslash.chevron.right" as const,
              },
            ]}
            onAction={() => void codeSheet.present(item)}
          >
            <View className="h-9 w-9 items-center justify-center">
              <Icon name="ellipsis-horizontal" size={20} color={colors.foreground} />
            </View>
          </ActionMenu>
        }
      />
      <ScrollView
        testID="observation-scroll"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="px-gutter pb-10 pt-[4px]"
      >
        <View className="gap-[6px]">
          <View className="flex-row items-center gap-[8px]">
            <Text className="shrink text-display font-bold text-foreground">{item.name}</Text>
            <Tag>{t`Custom`}</Tag>
          </View>
          <Text className="text-label text-text-3">
            {`v${item.revision} · ${savedByText(i18n, item.provenance, (id) => botsById.get(id)?.name ?? null)} · ${formatDate(item.updatedAt, i18n.locale)}`}
          </Text>
        </View>

        {saved === null ? null : (
          <Callout tone="info" className="mt-[16px]" testID="observation-saved">
            {i18n._(
              msg({
                message: `Saved ${ph({ strategy: saved.strategy })} as v${ph({ number: saved.number })}. Backtest it before you switch a deployment to it.`,
              }),
            )}
          </Callout>
        )}

        <SectionHeader title={t`What it watches`} />
        <Card pad="none" className="px-[14px] pt-[12px] pb-[4px]">
          <Text className="mb-[10px] text-body text-foreground">{item.description}</Text>
          <Row label={t`Gives`} value={givesLabel(i18n, item.output)} divider />
          <Row label={t`Reads`} value={readsLabel(i18n, item.reads)} divider />
        </Card>

        <SectionHeader
          title={t`Used by`}
          trailing={<UsedByCount count={observationStrategyCount(item)} />}
        />
        {item.usedBy.length === 0 ? (
          <Card pad="row">
            <Text className="text-body text-muted-foreground">{t`No strategy uses it yet.`}</Text>
          </Card>
        ) : (
          <Card pad="none" className="overflow-hidden">
            {item.usedBy.map((use, index) => (
              <UsedByRow
                key={use.versionId}
                use={use}
                observation={item}
                divider={index < item.usedBy.length - 1}
                onUpdate={() => update(use)}
              />
            ))}
          </Card>
        )}
      </ScrollView>
      <BottomActionBar testID="observation-actions">
        <Button
          variant="primary"
          size="large"
          full
          leftIcon="sparkles-outline"
          onPress={editWithAi}
          testID="observation-edit-with-ai"
        >
          {t`Edit with AI`}
        </Button>
      </BottomActionBar>
      <ObservationCodeSheet sheet={codeSheet} session={session} onEditWithAi={editWithAi} />
      <UpdateObservationSheet sheet={updateSheet} session={session} />
    </Screen>
  );
}

function UsedByRow({
  use,
  observation,
  divider,
  onUpdate,
}: {
  readonly use: CustomObservationUse;
  readonly observation: CustomObservationListItem;
  readonly divider: boolean;
  readonly onUpdate: () => void;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  return (
    <View
      className={`flex-row items-center gap-[10px] px-[14px] py-[11px] ${divider ? "border-b border-hair" : ""}`}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: "/strategy", params: { id: use.scriptId } })}
        className="min-w-0 flex-1 gap-[2px]"
        testID={`observation-used-by-${use.versionId}`}
      >
        <View className="flex-row items-center gap-[6px]">
          <Text numberOfLines={1} className="shrink text-body font-semibold text-foreground">
            {use.scriptName}
          </Text>
          {use.behind ? <Tag tone="warning">{t`New version`}</Tag> : <Tag>{t`Latest`}</Tag>}
        </View>
        <Text className="text-label text-muted-foreground">{usageLine(i18n, use)}</Text>
      </Pressable>
      {canUpdateObservationUse(use) ? (
        <Button
          variant="secondary"
          size="small"
          onPress={onUpdate}
          accessibilityLabel={i18n._(
            msg({
              message: `Update ${ph({ strategy: use.scriptName })} to ${ph({ observation: observation.name })} v${ph({ revision: observation.revision })}`,
            }),
          )}
          testID="observation-update"
        >
          {t`Update`}
        </Button>
      ) : null}
    </View>
  );
}
