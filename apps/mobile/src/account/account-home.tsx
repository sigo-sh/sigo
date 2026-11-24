import type { TerminalReference } from "@herdbeat/terminals/contract";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Button, Callout, FormScrollView, LoadingPanel } from "../ui/index.ts";
import { ComputersScreen, WelcomeScreen, type Computer } from "./account-screens.tsx";
import { ComputerScreen } from "./computer-screen.tsx";
import { DeviceConfirmScreen } from "./device-confirm.tsx";
import { serviceProblemText, ServiceSwitch } from "./service-switch.tsx";
import { useAccount } from "./use-account.ts";

/**
 * 没有打开终端时的首页：未登录显示欢迎与登录，登录后是「我的电脑」，点开在线的电脑列出终端。
 */
export function AccountHome({
  service,
  onOpenTerminal,
  onChangeService,
}: {
  service: URL;
  onOpenTerminal: (computer: Computer, reference: TerminalReference) => void;
  onChangeService: (service: URL) => void;
}) {
  const account = useAccount(service);
  const [computer, setComputer] = useState<Computer>();
  const [confirmingDevice, setConfirmingDevice] = useState(false);

  const { state } = account;
  if (state.kind === "loading") return <LoadingPanel label="正在读取账号" />;
  if (state.kind === "unavailable")
    return (
      <FormScrollView contentContainerClassName="p-4 gap-3">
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
      />
    );
  if (confirmingDevice)
    return (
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
    );
  if (computer)
    return (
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
          onOpenTerminal={(reference) => onOpenTerminal(computer, reference)}
        />
      </View>
    );
  return (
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
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  back: { flexDirection: "row", paddingHorizontal: 16, paddingBottom: 8 },
});
