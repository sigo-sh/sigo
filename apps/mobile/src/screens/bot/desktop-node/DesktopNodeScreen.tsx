// 一台电脑的详情（SIGLA-2261，对齐 web `DesktopNodeDetail`；规格 §10.1，ADR-0262 §3）——overlay `/bot-computer?node=<id>`。
// 远程只能收紧：「允许 Bot 使用这台电脑」只能关（打开只能在电脑上），「信任这台电脑」只能关（打开只能在电脑上经加固确认窗，
// SIGLA-2251）、审批手机只能删（添加只能在电脑上扫码，SIGLA-2252）、后台命令都能停（SIGLA-2256）、改名（SIGLA-2258）、移除；
// 最近活动只读（SIGLA-2260）。
// 关开关 / 关信任 / 删手机 / 移除都二次确认；停后台命令不确认（收紧）。开关与信任的状态只认 DO 镜像，关完随列表重拉翻过来。
import { ScrollView, Text } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import {
  useBotDesktopNodes,
  useDisableDesktopNode,
  useRemoveDesktopNode,
  useRemoveDesktopNodeApprover,
  useRevokeDesktopNodeTrust,
  type DesktopNodeView,
} from "@sigla/execution-target";
import { desktopBackgroundDisplay } from "@sigla/execution-target/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Button,
  Header,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  Sheet,
  StatePanel,
  Toggle,
  useConfirmDestructive,
} from "../../../ui";
import {
  useBackgroundStatusLine,
  useNodePresence,
  useStopBackgroundCommand,
} from "../desktopNodeCopy";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { useOwnerSessionSheet } from "../useOwnerSessionSheet";
import { DesktopNodeActivityGroup } from "./DesktopNodeActivityGroup";
import { RenameDesktopNodeForm } from "./RenameDesktopNodeForm";

export function DesktopNodeScreen() {
  const { t } = useLingui();
  const { node: nodeId = "" } = useLocalSearchParams<{ node?: string }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const nodes = useBotDesktopNodes(session, demand);
  const node = nodes.data?.nodes.find((item) => item.nodeId === nodeId);

  return (
    <Screen surface="grouped" underHeader testID="bot-computer-screen">
      <Header title={node?.name ?? t`Computer`} border={false} />
      {node !== undefined ? (
        <NodeDetail session={session} node={node} />
      ) : (
        // 非详情态也放进滚动容器：透明头下的内容区要靠 automatic inset 让出导航栏
        <ScrollView contentInsetAdjustmentBehavior="automatic">
          {nodes.data !== undefined ? (
            // 被别处移除了（或深链里的 id 已失效）：列表里没有它
            <StatePanel testID="bot-computer-gone" message={t`This computer was removed.`} />
          ) : nodes.isError ? (
            <StatePanel
              testID="bot-computer-error"
              message={t`Couldn’t load your computers.`}
              onRetry={() => void nodes.refetch()}
            />
          ) : (
            <LoadingPanel testID="bot-computer-loading" />
          )}
        </ScrollView>
      )}
    </Screen>
  );
}

function NodeDetail({
  session,
  node,
}: {
  session: ReturnType<typeof useBotOwnerSession>;
  node: DesktopNodeView;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const presence = useNodePresence();
  const confirmDestructive = useConfirmDestructive();
  const disable = useDisableDesktopNode(session);
  const untrust = useRevokeDesktopNodeTrust(session);
  const remove = useRemoveDesktopNode(session);
  const removeApprover = useRemoveDesktopNodeApprover(session);
  const stop = useStopBackgroundCommand(session);
  const statusLine = useBackgroundStatusLine();
  const rename = useOwnerSessionSheet<DesktopNodeView>(session);
  const busy =
    disable.isPending || untrust.isPending || remove.isPending || removeApprover.isPending;
  const name = node.name;

  const turnOff = () => {
    if (busy) return;
    confirmDestructive({
      title: i18n._(msg({ message: `Turn off “${ph({ name })}”?` })),
      message: t`Your bots stop using this computer right away. You can only turn it back on from the computer itself.`,
      confirmLabel: t`Turn off`,
      onConfirm: () =>
        disable.mutate(node.nodeId, {
          onSuccess: () => notify(t`Turned off.`, "success"),
          onError: () => notify(t`Couldn’t turn it off. Please try again.`, "error"),
        }),
    });
  };

  const turnOffTrust = () => {
    if (busy) return;
    confirmDestructive({
      title: i18n._(msg({ message: `Turn off trust on “${ph({ name })}”?` })),
      message: t`Bots will ask you before every action on this computer from now on. You can turn trust back on only from the computer itself.`,
      confirmLabel: t`Turn off trust`,
      onConfirm: () =>
        untrust.mutate(node.nodeId, {
          onSuccess: () => notify(t`Trust turned off.`, "success"),
          // 离线 = 409 NODE_OFFLINE：本机 main 是权威，离线改不了，让用户到电脑上关
          onError: () =>
            notify(
              t`Couldn’t turn it off. If the computer is offline, turn it off there instead.`,
              "error",
            ),
        }),
    });
  };

  const removeNode = () => {
    if (busy) return;
    confirmDestructive({
      title: i18n._(msg({ message: `Remove “${ph({ name })}”?` })),
      message: t`Your bots can no longer use this computer, and anything it was doing for them stops. To add it again, turn it on from the computer. Its local activity log is kept.`,
      confirmLabel: t`Remove`,
      onConfirm: () =>
        remove.mutate(node.nodeId, {
          onSuccess: () => {
            notify(t`Computer removed.`, "success");
            router.back();
          },
          onError: () => notify(t`Couldn’t remove the computer. Please try again.`, "error"),
        }),
    });
  };

  const removePhone = (approver: DesktopNodeView["approvers"][number]) => {
    if (busy) return;
    const phone = approver.deviceName;
    confirmDestructive({
      title: i18n._(msg({ message: `Remove “${ph({ name: phone })}” as an approval phone?` })),
      message: t`It can no longer approve actions on this computer. To add it again, scan a new code on the computer.`,
      confirmLabel: t`Remove`,
      onConfirm: () =>
        removeApprover.mutate(
          { nodeId: node.nodeId, approverId: approver.approverId },
          {
            onSuccess: () => notify(t`Approval phone removed.`, "success"),
            onError: () => notify(t`Couldn’t remove the phone. Please try again.`, "error"),
          },
        ),
    });
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
    >
      <SettingsGroup
        footer={t`Your bots use this name to pick this computer, and every card from it shows it.`}
      >
        <SettingsRow testID="bot-computer-presence" label={t`Status`} value={presence(node)} />
        <SettingsRow
          testID="bot-computer-rename"
          label={t`Name`}
          value={node.name}
          chevron
          accessibilityRole="button"
          last
          onPress={() => {
            if (!busy) void rename.present(node);
          }}
        />
      </SettingsGroup>

      <SettingsGroup
        footer={
          node.enabled
            ? t`You can turn this off here. Turning it on only works on the computer itself.`
            : t`Off. Turn it on from the computer itself.`
        }
      >
        <SettingsRow
          label={t`Allow Bot to use this computer`}
          last
          control={
            <Toggle
              testID="bot-computer-enabled"
              accessibilityLabel={t`Allow Bot to use this computer`}
              on={node.enabled}
              // 远程只能关：已关时整个开关不可点，开着时只接受「关」
              disabled={!node.enabled || busy}
              onChange={(next) => {
                if (!next) turnOff();
              }}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup
        footer={
          node.trusted
            ? t`Bots act on it without asking first. You can turn this off here; turning it on only works on the computer itself.`
            : t`Bots ask you before every action on it.`
        }
      >
        <SettingsRow
          label={t`Trust this computer`}
          last
          control={
            <Toggle
              testID="bot-computer-trust"
              accessibilityLabel={t`Trust this computer`}
              on={node.trusted}
              // 远程只能关：未信任时整个开关不可点，已信任时只接受「关」
              disabled={!node.trusted || busy}
              onChange={(next) => {
                if (!next) turnOffTrust();
              }}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup
        caption={t`Approval phones`}
        footer={
          node.approvers.length === 0
            ? t`None yet. Add a phone from the computer itself.`
            : t`These phones can approve actions on this computer. To add one, scan a code on the computer itself.`
        }
      >
        {node.approvers.length === 0 ? (
          <SettingsRow testID="bot-computer-approvers-empty" label={t`None`} last />
        ) : (
          node.approvers.map((approver, index) => (
            <SettingsRow
              key={approver.approverId}
              testID={`bot-computer-approver-${approver.approverId}`}
              label={approver.deviceName}
              last={index === node.approvers.length - 1}
              control={
                <Button
                  testID={`bot-computer-approver-remove-${approver.approverId}`}
                  variant="ghost"
                  size="small"
                  disabled={busy}
                  onPress={() => removePhone(approver)}
                >
                  {t`Remove`}
                </Button>
              }
            />
          ))
        )}
      </SettingsGroup>

      <SettingsGroup
        caption={t`Background commands`}
        footer={
          node.commands.length === 0
            ? t`None in the last 24 hours. Bots can start long jobs here, like a coding agent, and report back when they finish.`
            : t`Running and finished in the last 24 hours. Stopping ends the whole command.`
        }
      >
        {node.commands.length === 0 ? (
          <SettingsRow testID="bot-computer-commands-empty" label={t`None`} last />
        ) : (
          node.commands.map((command, index) => {
            const display = desktopBackgroundDisplay(command.startedAt, command);
            return (
              <SettingsRow
                key={command.commandId}
                testID={`bot-computer-command-${command.commandId}`}
                label={
                  <Text className="font-mono text-label text-foreground" numberOfLines={2}>
                    {command.summary}
                  </Text>
                }
                sub={statusLine(display)}
                last={index === node.commands.length - 1}
                {...(display.phase === "running"
                  ? {
                      control: (
                        <Button
                          testID={`bot-computer-command-stop-${command.commandId}`}
                          variant="secondary"
                          size="small"
                          leftIcon="stop"
                          disabled={stop.pending}
                          onPress={() => stop.run(node.nodeId, command.commandId)}
                        >
                          {t`Stop`}
                        </Button>
                      ),
                    }
                  : {})}
              />
            );
          })
        )}
      </SettingsGroup>

      <DesktopNodeActivityGroup activity={node.activity} />

      <SettingsGroup>
        <SettingsRow
          testID="bot-computer-remove"
          label={t`Remove this computer`}
          destructive
          accessibilityRole="button"
          last
          onPress={removeNode}
        />
      </SettingsGroup>

      <Sheet controller={rename.controller} testID="bot-computer-rename-sheet">
        {rename.subject !== null && (
          <RenameDesktopNodeForm
            session={session}
            node={rename.subject}
            onDone={() => rename.controller.confirm()}
          />
        )}
      </Sheet>
    </ScrollView>
  );
}
