// 某 bot 的 Routine 列表（SIGLA-1660 起；SIGLA-1684 照 iOS 时钟 › 闹钟改形，稿 `mobile-bot-routines`）——overlay `/bot-routines?bot=`，
// Bot profile「Routines」入口进入。导航栏右上 + 开新建 sheet；每行 = 名字 + 时间表与下一次 + 上次运行，行尾开关直接生效
// （关时名字转弱）；点行开编辑 sheet（本屏自持一只，ADR-0233），左滑删除（先确认）。没有详情屏：Run 结果在 bot 对话里看。
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useLocalSearchParams } from "expo-router";

import { useBotDesktopNodes } from "@sigla/execution-target";
import { useBotRoutines, useUpdateRoutine, type RoutineView } from "@sigla/routines";
import { routineFailureOf } from "@sigla/routines/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Card,
  EmptyState,
  Header,
  Icon,
  IconButton,
  LoadingPanel,
  Screen,
  Sheet,
  StatePanel,
  SwipeActions,
  Toggle,
} from "../../../ui";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { useOwnerSessionSheet } from "../useOwnerSessionSheet";
import { BotRoutineFormSheet } from "./BotRoutineFormSheet";
import {
  useRoutineFailureMessage,
  useRoutineLastLine,
  useRoutineScheduleLine,
} from "./routineCopy";
import { useConfirmDeleteRoutine } from "./useConfirmDeleteRoutine";

export function BotRoutinesScreen() {
  const { t } = useLingui();
  // `routine`：从对话回执「Generate address」深链进来（ADR-0305 §10），进屏即打开那一条的编辑表单（生成地址在那里）
  const { bot = "", routine: target } = useLocalSearchParams<{ bot?: string; routine?: string }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const routines = useBotRoutines(session, bot, demand);
  const desktopNodes = useBotDesktopNodes(session, demand).data?.nodes ?? [];
  // 进屏那一刻为准：行里只有日与时分，不必逐秒重算
  const [now] = useState(() => Date.now());
  // 新建 / 编辑表单 sheet 归本屏（ADR-0233）：主体（会话 + bot + 被编辑的 Routine）在呈现时冻结，表单在场时新请求 declined；
  // 所有者会话一变即按取消收起（`useOwnerSessionSheet`）。
  const formSheet = useOwnerSessionSheet<RoutineFormSubject>(session);
  const create =
    session == null ? undefined : () => void formSheet.present({ session, botId: bot });
  const edit = (routine: RoutineView) => {
    if (session != null) void formSheet.present({ session, botId: routine.botId, routine });
  };
  // 深链目标只认一次：列表到手后呈现原生 sheet（命令式外部系统）；关掉后不因重拉 / 重渲染再弹
  const openedTarget = useRef<string | null>(null);
  const targetRoutine = routines.data?.find((routine) => routine.routineId === target);
  useEffect(() => {
    if (targetRoutine === undefined || session == null) return;
    if (openedTarget.current === targetRoutine.routineId) return;
    openedTarget.current = targetRoutine.routineId;
    void formSheet.present({ session, botId: targetRoutine.botId, routine: targetRoutine });
  }, [targetRoutine, session, formSheet]);

  return (
    <Screen surface="grouped" underHeader testID="bot-routines-screen">
      <Header
        title={t`Routines`}
        border={false}
        {...(create === undefined
          ? {}
          : {
              right: (
                <IconButton
                  testID="bot-routines-new"
                  name="add"
                  accessibilityLabel={t`New routine`}
                  onPress={create}
                />
              ),
            })}
      />
      {routines.isError ? (
        <StatePanel
          testID="bot-routines-error"
          fill
          tone="short"
          message={t`Couldn’t load routines. Check your connection and try again.`}
          onRetry={() => void routines.refetch()}
        />
      ) : routines.data === undefined || session == null ? (
        <LoadingPanel testID="bot-routines-loading" fill />
      ) : routines.data.length === 0 ? (
        // underHeader：空态也包进 auto-inset 滚动容器，别顶到玻璃栏底下
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="flex-grow"
        >
          <EmptyState
            testID="bot-routines-empty"
            icon="alarm-outline"
            title={t`No routines`}
            text={t`Have this bot report to you on a schedule.`}
            action={{
              label: t`New routine`,
              onPress: () => create?.(),
              testID: "bot-routines-empty-new",
            }}
          />
        </ScrollView>
      ) : (
        // 度量照稿写 px（NativeWind inlineRem=14）
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-[7px] px-gutter pb-10 pt-[8px]"
        >
          <Card pad="none" className="overflow-hidden">
            {routines.data.map((routine, index) => (
              <RoutineRow
                key={routine.routineId}
                session={session}
                routine={routine}
                nodes={desktopNodes}
                now={now}
                last={index === routines.data.length - 1}
                onEdit={() => edit(routine)}
              />
            ))}
          </Card>
          <Text className="px-gutter text-label text-text-3">
            {t`Routines run on Sigla’s servers on schedule, even when the app is closed. Results land in this bot’s conversation.`}
          </Text>
        </ScrollView>
      )}
      {/* large：接近全屏高度（同 CodeSheet / TemplateExample），content 档内容短时顶上留太多列表 */}
      <Sheet controller={formSheet.controller} size="large" testID="bot-routine-form">
        {formSheet.subject !== null && (
          <BotRoutineFormSheet
            session={formSheet.subject.session}
            botId={formSheet.subject.botId}
            {...(formSheet.subject.routine === undefined
              ? {}
              : { routine: formSheet.subject.routine })}
            onDone={() => formSheet.controller.confirm()}
            onCancel={formSheet.controller.cancel}
          />
        )}
      </Sheet>
    </Screen>
  );
}

interface RoutineFormSubject {
  readonly session: UserSessionMetadata;
  readonly botId: string;
  /** 不传 = 新建。 */
  readonly routine?: RoutineView;
}

function RoutineRow({
  session,
  routine,
  nodes,
  now,
  last,
  onEdit,
}: {
  session: UserSessionMetadata;
  routine: RoutineView;
  /** 执行端名单：绑定的电脑名与「已被移除」由它现算（SIGLA-2265）。 */
  nodes: readonly { readonly nodeId: string; readonly name: string }[];
  now: number;
  last: boolean;
  /** 点行开编辑表单（sheet 归列表屏）。 */
  onEdit: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const scheduleLine = useRoutineScheduleLine();
  const lastLine = useRoutineLastLine();
  const failureMessage = useRoutineFailureMessage();
  const update = useUpdateRoutine(session, routine.botId, routine.routineId);
  const { confirmDelete } = useConfirmDeleteRoutine(session, routine.botId);
  const id = routine.routineId;
  const name = routine.name;
  const lastText = lastLine(routine, now);
  const bound =
    routine.desktopNodeId === null
      ? undefined
      : nodes.find((node) => node.nodeId === routine.desktopNodeId);

  const toggle = (enabled: boolean) =>
    update.mutate(
      { enabled },
      // 开启可能被拒（开着的 Routine 已到上限 / 凭证不可用）：开关随列表重拉回到服务端真值，原因提示一次
      { onError: (error) => notify(failureMessage(routineFailureOf(error) ?? "unknown"), "error") },
    );

  return (
    <SwipeActions
      testID={`bot-routine-swipe-${id}`}
      actions={[
        {
          key: "delete",
          label: t`Delete`,
          icon: "trash-outline",
          tone: "short",
          onPress: () => confirmDelete(routine),
        },
      ]}
    >
      {/* 底色压住左滑露出的动作键 */}
      <View
        className={`flex-row items-center gap-[12px] bg-card px-[14px] py-[12px] ${last ? "" : "border-b border-hair"}`}
      >
        <Pressable
          testID={`bot-routine-row-${id}`}
          accessibilityRole="button"
          accessibilityLabel={i18n._(msg({ message: `Edit ${ph({ name })}` }))}
          className="min-w-0 flex-1 gap-[2px]"
          onPress={onEdit}
        >
          <Text
            numberOfLines={1}
            className={`text-title font-semibold ${routine.enabled ? "text-foreground" : "text-text-3"}`}
          >
            {routine.name}
          </Text>
          <Text className="text-body text-muted-foreground">{scheduleLine(routine, now)}</Text>
          {lastText !== null && <Text className="text-label text-text-3">{lastText}</Text>}
          {routine.desktopNodeId !== null && (
            <View testID={`bot-routine-computer-${id}`} className="flex-row items-center gap-1">
              <Icon
                name={bound === undefined ? "warning-outline" : "laptop-outline"}
                size={12}
                color={bound === undefined ? colors.warning : colors.mutedForeground}
              />
              <Text
                className={`text-label ${bound === undefined ? "text-warning" : "text-muted-foreground"}`}
              >
                {bound === undefined ? (
                  t`Its computer was removed`
                ) : (
                  <Trans>Uses {bound.name}</Trans>
                )}
              </Text>
            </View>
          )}
        </Pressable>
        <Toggle
          testID={`bot-routine-toggle-${id}`}
          on={routine.enabled}
          disabled={update.isPending}
          accessibilityLabel={routine.name}
          onChange={toggle}
        />
      </View>
    </SwipeActions>
  );
}
