import { useEffect, useState } from "react";
import {
  AppState,
  Button,
  Linking,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { EnvironmentError, pairDevice } from "./environment-api";
import { TerminalObserver } from "./terminal-observer";
import { openTerminalLink, type TerminalLink } from "./terminal-link";

function TerminalScreen({
  link,
  active,
}: {
  link: TerminalLink;
  active: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [needsPairing, setNeedsPairing] = useState(false);
  const [invitation, setInvitation] = useState("");
  const [pairing, setPairing] = useState<AbortController>();
  const [error, setError] = useState("");

  useEffect(() => () => pairing?.abort(), [pairing]);
  useEffect(() => {
    if (!active) pairing?.abort();
  }, [active, pairing]);

  async function pair() {
    if (pairing) return;
    const controller = new AbortController();
    setPairing(controller);
    setError("");
    try {
      await pairDevice(link.origin, invitation.trim(), controller.signal);
      if (controller.signal.aborted) return;
      setInvitation("");
      setNeedsPairing(false);
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof EnvironmentError && cause.status === 403
            ? "邀请码无效或已过期。"
            : "无法配对，请检查环境连接后重试。",
        );
    } finally {
      setPairing(undefined);
    }
  }

  if (needsPairing) {
    return (
      <View style={styles.form}>
        <Text style={styles.heading}>配对此环境</Text>
        <Text selectable>{link.origin}</Text>
        <TextInput
          accessibilityLabel="邀请码"
          placeholder="邀请码"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          value={invitation}
          onChangeText={setInvitation}
          style={styles.field}
        />
        <Button
          title="配对并查看"
          disabled={!active || !!pairing || !invitation.trim()}
          onPress={() => void pair()}
        />
        {error && <Text accessibilityRole="alert">{error}</Text>}
        {!pairing && (
          <Button
            title="已配对？重新连接"
            onPress={() => setNeedsPairing(false)}
          />
        )}
      </View>
    );
  }

  return active ? (
    <TerminalObserver
      key={attempt}
      link={link}
      onPairingRequired={() => setNeedsPairing(true)}
      onRetry={() => setAttempt((current) => current + 1)}
    />
  ) : (
    <Text style={styles.form}>返回应用后恢复终端画面。</Text>
  );
}

function MobileScreen() {
  const [address, setAddress] = useState("");
  const [link, setLink] = useState<TerminalLink>();
  const [invalid, setInvalid] = useState(false);
  const [active, setActive] = useState(
    AppState.currentState !== "background" &&
      AppState.currentState !== "inactive",
  );

  function open(input: string) {
    const parsed = openTerminalLink(input);
    setInvalid(!parsed);
    setLink(parsed);
  }

  useEffect(() => {
    let current = true;
    let opened = false;
    const urls = Linking.addEventListener("url", ({ url }) => {
      opened = true;
      open(url);
    });
    void Linking.getInitialURL()
      .then((url) => {
        if (url && current && !opened) open(url);
      })
      .catch(() => undefined);
    const appState = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );
    return () => {
      current = false;
      urls.remove();
      appState.remove();
    };
  }, []);

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.heading}>
          {link ? link.reference.address : "Herdbeat"}
        </Text>
        {link && (
          <Button title="打开其他链接" onPress={() => setLink(undefined)} />
        )}
      </View>
      {link ? (
        <TerminalScreen key={link.href} link={link} active={active} />
      ) : (
        <View style={styles.form}>
          <TextInput
            accessibilityLabel="终端链接"
            placeholder="粘贴终端链接"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            value={address}
            onChangeText={setAddress}
            onSubmitEditing={() => open(address)}
            style={styles.field}
          />
          <Button
            title="打开终端"
            disabled={!address.trim()}
            onPress={() => open(address)}
          />
          {invalid && (
            <Text accessibilityRole="alert">终端链接无效，请检查后重试。</Text>
          )}
        </View>
      )}
    </SafeAreaView>
  );
}

export function Herdbeat() {
  return (
    <SafeAreaProvider>
      <MobileScreen />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#f5f7fa" },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  heading: { color: "#172033", fontSize: 20, fontWeight: "600" },
  form: { padding: 16, gap: 12 },
  field: {
    color: "#172033",
    backgroundColor: "#fff",
    borderColor: "#8993a5",
    borderWidth: 1,
    borderRadius: 6,
    padding: 12,
  },
});
