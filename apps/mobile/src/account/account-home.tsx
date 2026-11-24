import type { TerminalReference } from "@herdbeat/terminals/contract";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Button, Callout, FormScrollView, LoadingPanel } from "../ui/index.ts";
import { ComputersScreen, WelcomeScreen, type Computer } from "./account-screens.tsx";
import { ComputerScreen } from "./computer-screen.tsx";
import { useAccount } from "./use-account.ts";

/**
 * 没有打开终端时的首页：未登录显示欢迎与登录，登录后是「我的电脑」，点开在线的电脑列出终端。
 */
export function AccountHome({
  service,
  onOpenTerminal,
}: {
  service: URL;
  onOpenTerminal: (computer: Computer, reference: TerminalReference) => void;
}) {
  const account = useAccount(service);
  const [computer, setComputer] = useState<Computer>();

  const { state } = account;
  if (state.kind === "loading") return <LoadingPanel label="正在读取账号" />;
  if (state.kind === "unreachable")
    return (
      <FormScrollView contentContainerClassName="p-4 gap-3">
        <Callout tone="destructive" alert action={{ label: "重试", onPress: account.reload }}>
          连不上服务器 {service.host}，请检查网络后重试。
        </Callout>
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
      />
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
