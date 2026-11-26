import type { TerminalReference } from "@sigo/terminals/contract";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { HomeTabs, type HomeTab } from "../home-tabs.tsx";
import type { InboxVerification } from "../inbox/inbox-screen.tsx";
import { Button, Callout, FormScrollView, LoadingPanel } from "../ui/index.ts";
import { ComputersScreen, WelcomeScreen } from "./account-screens.tsx";
import { ComputerScreen } from "./computer-screen.tsx";
import { DeviceConfirmScreen } from "./device-confirm.tsx";
import { serviceProblemText, ServiceSwitch } from "./service-switch.tsx";
import { useAccount } from "./use-account.ts";
import type { Computer } from "./use-computers.ts";

/** 打开着的电脑：列表里点开的，或扫码添加后直接打开的。 */
export type OpenedComputer = Pick<Computer, "id" | "name">;

/**
 * 首页：未登录显示欢迎与登录；登录后是 Inbox / Spaces 两个底部标签。Spaces 是「我的电脑」，
 * 点开在线的电脑列出终端；Inbox 汇总账号下所有电脑的 agent。
 */
export function AccountHome({
  service,
  active,
  tab,
  onTab,
  verification,
  initialComputer,
  onOpenTerminal,
  onChangeService,
  onScan,
}: {
  service: URL;
  /** App 在前台。 */
  active: boolean;
  tab: HomeTab;
  onTab: (tab: HomeTab) => void;
  /** 点按推送带来、要先核对的请求。 */
  verification: InboxVerification | undefined;
  /** 扫码添加完成后直接打开的那台电脑。 */
  initialComputer?: OpenedComputer | undefined;
  /** `viaInbox`：从 Inbox 打开，终端页提示先核对请求。 */
  onOpenTerminal: (reference: TerminalReference, viaInbox: boolean) => void;
  onChangeService: (service: URL) => void;
  /** 欢迎页「扫描电脑上的二维码」。 */
  onScan: () => void;
}) {
  const account = useAccount(service);
  const [computer, setComputer] = useState<OpenedComputer | undefined>(initialComputer);
  const [confirmingDevice, setConfirmingDevice] = useState(false);

  const { state } = account;
  if (state.kind === "loading") return <LoadingPanel label="正在读取账号" />;
  if (state.kind === "unavailable")
    return (
      <FormScrollView className="bg-grouped-background" contentContainerClassName="p-4 gap-3">
        <Callout
          tone="destructive"
          alert
          testID="service-unavailable"
          action={{ label: "重试", onPress: account.reload }}
        >
          {service.host}：{serviceProblemText(state.problem)}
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
      active={active}
      tab={tab}
      onTab={onTab}
      verification={verification}
      openTerminal={(reference) => onOpenTerminal(reference, true)}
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
          <View style={styles.screen}>
            <View style={styles.back}>
              <Button size="small" variant="secondary" onPress={() => setConfirmingDevice(false)}>
                我的电脑
              </Button>
            </View>
            <DeviceConfirmScreen
              service={service}
              accountName={state.name}
              onDone={() => setConfirmingDevice(false)}
            />
          </View>
        ) : computer ? (
          <View style={styles.screen}>
            <View style={styles.back}>
              <Button size="small" variant="secondary" onPress={() => setComputer(undefined)}>
                我的电脑
              </Button>
            </View>
            <ComputerScreen
              service={service}
              environmentId={computer.id}
              computerName={computer.name}
              onLeave={() => setComputer(undefined)}
              onOpenTerminal={(reference) => onOpenTerminal(reference, false)}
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
  back: { flexDirection: "row", paddingHorizontal: 16, paddingBottom: 8 },
});
