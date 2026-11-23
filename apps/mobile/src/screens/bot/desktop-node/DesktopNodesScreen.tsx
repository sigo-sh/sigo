// 执行端列表（SIGLA-2261，规格 `docs/bot/desktop-node.md` §10.1，ADR-0262 §3；对齐 web `ExecutionSection`）——overlay
// `/bot-computers`，Bot 设置「Where bots run」行与线程错误卡「Open your computers」进入。云电脑与每台电脑并列成摘要行（名字、
// 在线 / 最后在线、已信任 / 需确认 / 已关），点电脑行进详情 `/bot-computer`；没有电脑时空态是一句安装引导。
// 先用 `src/ui` 现有组件，照稿还原另票。云电脑行只是摘要，它的详情仍是 Bot 设置的「Computer」组。
import { Linking, ScrollView } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useBotComputer, useBotDesktopNodes } from "@sigla/execution-target";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Header, LoadingPanel, Screen, SettingsGroup, SettingsRow, StatePanel } from "../../../ui";
import { MAC_DOWNLOAD_URL, useNodePresence } from "../desktopNodeCopy";
import { useBotOwnerSession } from "../useBotOwnerSession";

export function DesktopNodesScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const nodes = useBotDesktopNodes(session, demand);
  const computer = useBotComputer(session, demand).data;
  const presence = useNodePresence();

  const computerStatus =
    computer === undefined
      ? undefined
      : computer.bannedAt !== null
        ? t`Turned off`
        : computer.status === "none"
          ? t`Not set up`
          : computer.status === "idle"
            ? t`Idle`
            : t`Running`;
  const list = nodes.data?.nodes;

  return (
    <Screen surface="grouped" underHeader testID="bot-computers-screen">
      <Header title={t`Where bots run`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        <SettingsGroup>
          <SettingsRow
            testID="bot-computers-cloud"
            label={t`Cloud computer`}
            sub={t`A clean remote Linux machine, not signed in to anything.`}
            {...(computerStatus === undefined ? {} : { value: computerStatus })}
            last
          />
        </SettingsGroup>
        {list === undefined ? (
          nodes.isError ? (
            <StatePanel
              testID="bot-computers-error"
              message={t`Couldn’t load your computers.`}
              onRetry={() => void nodes.refetch()}
            />
          ) : (
            <LoadingPanel testID="bot-computers-loading" />
          )
        ) : list.length === 0 ? (
          <SettingsGroup
            caption={t`Your computers`}
            footer={t`Install Sigla for Mac and turn on “Allow Bot to use this computer” to let your bots use your own Mac.`}
          >
            <SettingsRow testID="bot-computers-empty" label={t`No computers yet`} />
            <SettingsRow
              testID="bot-computers-get-mac"
              label={t`Get Sigla for Mac`}
              chevron
              accessibilityRole="link"
              last
              onPress={() => void Linking.openURL(MAC_DOWNLOAD_URL)}
            />
          </SettingsGroup>
        ) : (
          <SettingsGroup
            caption={t`Your computers`}
            footer={t`Your bots can read pages, read files and run commands on these. None of them can sign or move funds.`}
          >
            {list.map((node, index) => (
              <SettingsRow
                key={node.nodeId}
                testID={`bot-computers-node-${node.nodeId}`}
                label={node.name}
                sub={presence(node)}
                value={
                  !node.enabled
                    ? t({ message: "Off", context: "toggle-value" })
                    : node.trusted
                      ? t`Trusted`
                      : t`Asks first`
                }
                chevron
                accessibilityRole="button"
                last={index === list.length - 1}
                onPress={() =>
                  router.push({ pathname: "/bot-computer", params: { node: node.nodeId } })
                }
              />
            ))}
          </SettingsGroup>
        )}
      </ScrollView>
    </Screen>
  );
}
