import type { TerminalReference } from "@sigo/terminals/contract";
import { useEffect, useEffectEvent, useState } from "react";
import { StyleSheet, View } from "react-native";

import { HomeTabs, type HomeTab } from "../home-tabs.tsx";
import type { InboxVerification, InlineQuickReply } from "../inbox/inbox-screen.tsx";
import type { TerminalPlace } from "../terminal-link.ts";
import { Button, Callout, FormScrollView, LoadingPanel } from "../ui/index.ts";
import { ComputersScreen } from "./account-screens.tsx";
import { ComputerScreen } from "./computer-screen.tsx";
import { DeviceConfirmScreen } from "./device-confirm.tsx";
import { serviceProblemText, ServiceSwitch } from "./service-switch.tsx";
import { useAccount } from "./use-account.ts";
import type { Computer } from "./use-computers.ts";
import { WelcomeScreen } from "./welcome-screen.tsx";

/** 打开着的电脑：列表里点开的，或扫码添加后直接打开的。 */
export type OpenedComputer = Pick<Computer, "id" | "name">;

/**
 * 首页：未登录显示欢迎与登录；登录后是 Inbox / Spaces 两个底部标签。Spaces 是「我的电脑」，
 * 点开在线的电脑列出终端；Inbox 汇总账号下所有电脑的 agent。
 */
export function AccountHome({
  service,
  split,
  selected,
  viewed,
  onInlineReply,
  active,
  spacesActive,
  networkEpoch = 0,
  spacesOpen,
  onSpacesOpen,
  tab,
  onTab,
  verification,
  initialComputer,
  onOpenTerminal,
  onChangeService,
  onScan,
  onSignedIn,
}: {
  service: URL;
  /** 宽窗口（iPad 双栏）：首页是侧栏，不是底部标签。 */
  split: boolean;
  /** 侧栏高亮的终端。 */
  selected: TerminalReference | undefined;
  viewed: TerminalReference | undefined;
  /** 宽窗口下在右栏内联打开快速回复。 */
  onInlineReply: ((reply: InlineQuickReply) => void) | undefined;
  /** App 在前台。 */
  active: boolean;
  /** Spaces 当前可见且 App 在前台；为 false 时电脑目录投影流和布局停止运行。 */
  spacesActive: boolean;
  /** 网络恢复计数：恢复时触发环境投影流立即重连。 */
  networkEpoch?: number | undefined;
  /** 宽窗口（iPad）Spaces 段的展开状态；由外壳持有，收起后停止轮询（SIGO-195 review A9）。 */
  spacesOpen: boolean;
  onSpacesOpen: (open: boolean) => void;
  tab: HomeTab;
  onTab: (tab: HomeTab) => void;
  /** 点按推送带来、要先核对的请求。 */
  verification: InboxVerification | undefined;
  /** 扫码添加完成后直接打开的那台电脑。 */
  initialComputer?: OpenedComputer | undefined;
  /**
   * `viaInbox`：从 Inbox 打开，终端页提示先核对请求；`title`：已知的终端标题；
   * `place`：真实工作目录与电脑名，终端页副标题用。
   */
  onOpenTerminal: (
    reference: TerminalReference,
    viaInbox: boolean,
    title?: string,
    place?: TerminalPlace,
  ) => void;
  onChangeService: (service: URL) => void;
  /** 欢迎页「扫描电脑上的二维码」。 */
  onScan: () => void;
  /** 登录与否变化时告知外壳：未登录（欢迎、加载、连不上）时 iPad 不分双栏，整屏显示。 */
  onSignedIn: (signedIn: boolean) => void;
}) {
  const account = useAccount(service);
  const [computer, setComputer] = useState<OpenedComputer | undefined>(initialComputer);
  const [confirmingDevice, setConfirmingDevice] = useState(false);

  const { state } = account;
  const signedIn = state.kind === "signed_in";
  const reportSignedIn = useEffectEvent(onSignedIn);
  useEffect(() => {
    reportSignedIn(signedIn);
    return () => reportSignedIn(false);
  }, [signedIn]);
  if (state.kind === "loading") return <LoadingPanel label="Loading account" />;
  if (state.kind === "unavailable")
    return (
      <FormScrollView className="bg-surface-grouped" contentContainerClassName="p-4 gap-3">
        <Callout
          tone="destructive"
          alert
          testID="service-unavailable"
          action={{ label: "Retry", onPress: account.reload }}
        >
          {service.host}: {serviceProblemText(state.problem)}
        </Callout>
        <ServiceSwitch service={service} onChange={onChangeService} />
      </FormScrollView>
    );
  if (state.kind === "signed_out")
    return (
      <WelcomeScreen
        service={service}
        providers={state.providers}
        signingIn={account.signingIn}
        signInFailed={account.signInFailed}
        accountDeleted={account.accountDeleted}
        onSignIn={(provider) => void account.signIn(provider)}
        onChangeService={onChangeService}
        onScan={onScan}
      />
    );
  return (
    <HomeTabs
      service={service}
      split={split}
      selected={selected}
      viewed={viewed}
      onInlineReply={onInlineReply}
      active={active}
      spacesOpen={spacesOpen}
      onSpacesOpen={onSpacesOpen}
      tab={tab}
      onTab={onTab}
      verification={verification}
      openTerminal={(reference, title, place) => onOpenTerminal(reference, true, title, place)}
      showInSpaces={(opened) => {
        setConfirmingDevice(false);
        setComputer(opened);
        onTab("spaces");
      }}
      account={{ name: state.name, email: state.email }}
      onOpenAccount={() => {
        setConfirmingDevice(false);
        setComputer(undefined);
        onTab("spaces");
      }}
      onExpired={account.reload}
      spaces={
        confirmingDevice ? (
          <View style={split ? styles.sidebarScreen : styles.screen}>
            <View style={styles.back}>
              <Button size="small" variant="secondary" onPress={() => setConfirmingDevice(false)}>
                My computers
              </Button>
            </View>
            <DeviceConfirmScreen
              service={service}
              accountName={state.name}
              onDone={() => setConfirmingDevice(false)}
            />
          </View>
        ) : computer ? (
          <View style={split ? styles.sidebarScreen : styles.screen}>
            <View style={styles.back}>
              <Button size="small" variant="secondary" onPress={() => setComputer(undefined)}>
                My computers
              </Button>
            </View>
            <ComputerScreen
              service={service}
              environmentId={computer.id}
              computerName={computer.name}
              active={spacesActive}
              networkEpoch={networkEpoch}
              onLeave={() => setComputer(undefined)}
              onOpenTerminal={(reference, title, place) =>
                onOpenTerminal(reference, false, title, place)
              }
            />
          </View>
        ) : (
          <ComputersScreen
            service={service}
            name={state.name}
            email={state.email}
            onOpen={setComputer}
            onConfirmDevice={() => setConfirmingDevice(true)}
            onSignOut={() => void account.signOut()}
            onDelete={account.deleteAccount}
            onExpired={account.reload}
          />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  sidebarScreen: { flexGrow: 1, flexShrink: 1 },
  back: { flexDirection: "row", paddingHorizontal: 16, paddingBottom: 8 },
});
