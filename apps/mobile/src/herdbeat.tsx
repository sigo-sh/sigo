import type { InboxTarget } from "@herdbeat/notifications/contract";
import { terminalHref } from "@herdbeat/terminals/contract";
import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  DEFAULT_ACTION_IDENTIFIER,
  getLastNotificationResponse,
  type NotificationResponse,
} from "expo-notifications";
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
import { InboxScreen } from "./inbox";
import { decodePush } from "./push-notifications";
import { TerminalObserver } from "./terminal-observer";
import { openTerminalLink, type TerminalLink } from "./terminal-link";

function TerminalScreen({
  link,
  active,
  resume,
  fromInbox,
}: {
  link: TerminalLink;
  active: boolean;
  resume: number;
  fromInbox: boolean;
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
    <>
      {fromInbox && (
        <Text style={styles.inboxHint}>请在终端核对请求，再接管回复。</Text>
      )}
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
    </>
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
  const [fromInbox, setFromInbox] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [inbox, setInbox] = useState<{
    origin: string;
    target?: InboxTarget;
  }>();
  const [pushError, setPushError] = useState(false);
  const [pushResponse, setPushResponse] = useState<NotificationResponse>();
  const [foreground, setForeground] = useState({
    active:
      AppState.currentState !== "background" &&
      AppState.currentState !== "inactive",
    resume: 0,
  });

  const selected = useRef(false);
  const savingLink = useRef(Promise.resolve());

  function selectLink(next: TerminalLink | undefined, viaInbox = false) {
    selected.current = true;
    setLink(next);
    setFromInbox(viaInbox);
    setInbox(undefined);
    setPushError(false);
    setPushResponse(undefined);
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
    let lastResponse: string | undefined;
    function queuePush(response: NotificationResponse) {
      const { identifier } = response.notification.request;
      if (
        response.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER ||
        lastResponse === identifier
      )
        return;
      lastResponse = identifier;
      setPushResponse(response);
    }
    const notifications = addNotificationResponseReceivedListener(queuePush);
    const initialPush = getLastNotificationResponse();
    if (initialPush) queuePush(initialPush);
    async function restoreLink() {
      const url = await Linking.getInitialURL();
      if (!current || selected.current) return;
      if (url && !initialPush) {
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
      notifications.remove();
      appState.remove();
      keyboardShown.remove();
      keyboardHidden.remove();
    };
  }, []);

  useEffect(() => {
    if (!foreground.active || !pushResponse) return;
    let current = true;
    const { data } = pushResponse.notification.request.content;
    void decodePush(data)
      .then(
        (decoded) => {
          if (!current) return;
          setPushError(false);
          setInbox(decoded);
        },
        () => {
          if (current) setPushError(true);
        },
      )
      .finally(() => {
        if (!current) return;
        clearLastNotificationResponse();
        setPushResponse(undefined);
      });
    return () => {
      current = false;
    };
  }, [foreground.active, pushResponse]);

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        {(!link || inbox || width <= height || !keyboardVisible) && (
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.heading}>
              {inbox ? "待处理事项" : (link?.reference.address ?? "Herdbeat")}
            </Text>
            {inbox ? (
              <Button title="返回" onPress={() => setInbox(undefined)} />
            ) : (
              link && (
                <View>
                  <Button
                    title="待处理事项"
                    onPress={() => setInbox({ origin: link.origin })}
                  />
                  <Button
                    title="打开其他链接"
                    onPress={() => selectLink(undefined)}
                  />
                </View>
              )
            )}
          </View>
        )}
        {pushError && (
          <Text accessibilityRole="alert">
            无法解密此提醒。请打开环境查看待处理事项。
          </Text>
        )}
        {link && (
          <View style={inbox ? styles.hidden : styles.screen}>
            <TerminalScreen
              key={link.href}
              link={link}
              active={foreground.active && !inbox && !pushResponse}
              resume={foreground.resume}
              fromInbox={fromInbox}
            />
          </View>
        )}
        {inbox ? (
          <InboxScreen
            key={JSON.stringify(inbox)}
            origin={inbox.origin}
            {...(inbox.target && { initialTarget: inbox.target })}
            active={foreground.active}
            openTerminal={(reference) =>
              selectLink(
                {
                  origin: inbox.origin,
                  reference,
                  href: inbox.origin + terminalHref(reference),
                },
                true,
              )
            }
          />
        ) : (
          !link && (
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
          )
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
  hidden: { display: "none" },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  inboxHint: { paddingHorizontal: 16, paddingBottom: 4, color: "#172033" },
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
