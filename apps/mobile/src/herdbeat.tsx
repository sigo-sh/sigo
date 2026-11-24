import { useEffect, useEffectEvent, useRef, useState } from "react";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";
import {
  AppState,
  Button,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { EnvironmentError, pairDevice } from "./environment-api";
import { TerminalObserver } from "./terminal-observer";
import { openTerminalLink, type TerminalLink } from "./terminal-link";

function TerminalScreen({
  link,
  active,
  resume,
}: {
  link: TerminalLink;
  active: boolean;
  resume: number;
}) {
  const [attempt, setAttempt] = useState(0);
  const [needsPairing, setNeedsPairing] = useState(false);
  const [invitation, setInvitation] = useState("");
  const [pairing, setPairing] = useState<AbortController>();
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [replyUnconfirmed, setReplyUnconfirmed] = useState(false);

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
      key={`${resume}:${attempt}`}
      link={link}
      draft={draft}
      setDraft={setDraft}
      replyUnconfirmed={replyUnconfirmed}
      setReplyUnconfirmed={setReplyUnconfirmed}
      onPairingRequired={() => setNeedsPairing(true)}
      onRetry={() => setAttempt((current) => current + 1)}
    />
  ) : (
    <Text style={styles.form}>返回应用后恢复终端画面。</Text>
  );
}

const LAST_TERMINAL_LINK = "herdbeat.last-terminal-link";

function MobileScreen() {
  const { width, height } = useWindowDimensions();
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [address, setAddress] = useState("");
  const [link, setLink] = useState<TerminalLink>();
  const [invalid, setInvalid] = useState(false);
  const [foreground, setForeground] = useState({
    active:
      AppState.currentState !== "background" &&
      AppState.currentState !== "inactive",
    resume: 0,
  });

  const selected = useRef(false);
  const savingLink = useRef(Promise.resolve());

  function selectLink(next: TerminalLink | undefined) {
    selected.current = true;
    setLink(next);
    // 顺序写入，避免快速打开另一个链接时还原到旧引用。
    savingLink.current = savingLink.current
      .then(() =>
        next
          ? setItemAsync(LAST_TERMINAL_LINK, next.href)
          : deleteItemAsync(LAST_TERMINAL_LINK),
      )
      .catch(() => undefined);
  }

  function open(input: string) {
    const parsed = openTerminalLink(input);
    setInvalid(!parsed);
    selectLink(parsed);
  }

  const openIncoming = useEffectEvent(open);

  useEffect(() => {
    let current = true;
    const urls = Linking.addEventListener("url", ({ url }) =>
      openIncoming(url),
    );
    async function restoreLink() {
      const url = await Linking.getInitialURL();
      if (!current || selected.current) return;
      if (url) {
        openIncoming(url);
        return;
      }
      const stored = await getItemAsync(LAST_TERMINAL_LINK);
      if (current && !selected.current && stored)
        setLink(openTerminalLink(stored));
    }
    void restoreLink().catch(() => undefined);
    const appState = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      setForeground((current) =>
        current.active === active
          ? current
          : { active, resume: current.resume + Number(active) },
      );
    });
    const keyboardShown = Keyboard.addListener("keyboardDidShow", () =>
      setKeyboardVisible(true),
    );
    const keyboardHidden = Keyboard.addListener("keyboardDidHide", () =>
      setKeyboardVisible(false),
    );
    return () => {
      current = false;
      urls.remove();
      appState.remove();
      keyboardShown.remove();
      keyboardHidden.remove();
    };
  }, []);

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        {!(link && width > height && keyboardVisible) && (
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.heading}>
              {link ? link.reference.address : "Herdbeat"}
            </Text>
            {link && (
              <Button
                title="打开其他链接"
                onPress={() => selectLink(undefined)}
              />
            )}
          </View>
        )}
        {link ? (
          <TerminalScreen
            key={link.href}
            link={link}
            active={foreground.active}
            resume={foreground.resume}
          />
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
              <Text accessibilityRole="alert">
                终端链接无效，请检查后重试。
              </Text>
            )}
          </View>
        )}
      </KeyboardAvoidingView>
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
  screen: { flex: 1 },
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
