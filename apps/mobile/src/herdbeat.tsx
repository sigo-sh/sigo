import type { InboxTarget } from "@herdbeat/notifications/contract";
import { terminalHref } from "@herdbeat/terminals/contract";
import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  DEFAULT_ACTION_IDENTIFIER,
  getLastNotificationResponse,
  type NotificationResponse,
} from "expo-notifications";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AccountHome } from "./account/account-home.tsx";
import { refusalMessages } from "./account/computer-screen.tsx";
import { loadServiceChoice } from "./account/service-choice.ts";
import { ServiceForm } from "./account/service-switch.tsx";
import { useServiceChoice } from "./account/use-service-choice.ts";
import { EnvironmentError, pairDevice } from "./environment-api.ts";
import { connectionForLink } from "./environment/for-link.ts";
import type { AccessRefusal } from "./environment/join.ts";
import { InboxScreen } from "./inbox.tsx";
import { useAppFonts } from "./platform/theme/fonts.ts";
import { ThemeProvider } from "./platform/theme/ThemeProvider.tsx";
import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { decodePush } from "./push-notifications.ts";
import { openTerminalLink, relayTerminalHref, type TerminalLink } from "./terminal-link.ts";
import { TerminalObserver } from "./terminal-observer.tsx";
import {
  Button,
  Callout,
  Card,
  Divider,
  Field,
  FieldError,
  FormScrollView,
  Header,
  Tag,
  useConfirmDestructive,
} from "./ui/index.ts";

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
  const [refusal, setRefusal] = useState<AccessRefusal>();
  const [invitation, setInvitation] = useState("");
  const [pairing, setPairing] = useState<AbortController>();
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [replyUnconfirmed, setReplyUnconfirmed] = useState(false);
  const colors = useThemeColors();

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
      if (link.kind !== "direct") return;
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

  if (refusal)
    return (
      <FormScrollView contentContainerClassName="p-4 gap-3">
        <Callout tone="destructive" alert testID="terminal-refused">
          {refusalMessages[refusal]}
        </Callout>
        <Button variant="ghost" onPress={() => setRefusal(undefined)}>
          重新连接
        </Button>
      </FormScrollView>
    );

  if (needsPairing && link.kind === "direct") {
    return (
      <FormScrollView contentContainerClassName="p-4 gap-3">
        <Card className="gap-3">
          <View className="flex-row items-center justify-between">
            <Text accessibilityRole="header" style={[styles.heading, { color: colors.foreground }]}>
              配对此环境
            </Text>
            <Tag tone="warning">未配对</Tag>
          </View>
          <Text selectable style={{ color: colors.mutedForeground }}>
            {link.origin}
          </Text>
          <Field
            label="邀请码"
            accessibilityLabel="邀请码"
            secure
            autoCapitalize="none"
            autoCorrect={false}
            value={invitation}
            onChangeText={setInvitation}
          />
          <Button
            loading={!!pairing}
            disabled={!active || !invitation.trim()}
            onPress={() => void pair()}
          >
            配对并查看
          </Button>
          {error && <FieldError testID="pairing-error">{error}</FieldError>}
          <Divider />
          <Button variant="ghost" size="regular" onPress={() => setNeedsPairing(false)}>
            已配对？重新连接
          </Button>
        </Card>
      </FormScrollView>
    );
  }

  return active ? (
    <>
      {fromInbox && (
        <Text style={[styles.inboxHint, { color: colors.mutedForeground }]}>
          请在终端核对请求，再接管回复。
        </Text>
      )}
      <TerminalObserver
        key={`${resume}:${attempt}`}
        link={link}
        environment={connectionForLink(link)}
        draft={draft}
        setDraft={setDraft}
        replyUnconfirmed={replyUnconfirmed}
        setReplyUnconfirmed={setReplyUnconfirmed}
        onAccessRequired={(reason) => {
          // 经中继的电脑由账号代签，不需要邀请码；被拒时说明原因。
          if (link.kind === "relay") setRefusal(reason ?? "grant_rejected");
          else setNeedsPairing(true);
        }}
        onRetry={() => setAttempt((current) => current + 1)}
      />
    </>
  ) : (
    <View style={styles.form}>
      <Text style={{ color: colors.mutedForeground }}>返回应用后恢复终端画面。</Text>
    </View>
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
    active: AppState.currentState !== "background" && AppState.currentState !== "inactive",
    resume: 0,
  });
  const colors = useThemeColors();
  const confirmDestructive = useConfirmDestructive();
  const selected = useRef(false);
  const savingLink = useRef(Promise.resolve());
  const serviceChoice = useServiceChoice();
  const service = serviceChoice.service;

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
        next ? setItemAsync(LAST_TERMINAL_LINK, next.href) : deleteItemAsync(LAST_TERMINAL_LINK),
      )
      .catch(() => undefined);
  }

  function open(input: string, current: URL | undefined = service) {
    const parsed = openTerminalLink(input, current);
    setInvalid(!parsed);
    selectLink(parsed);
  }

  const openIncoming = useEffectEvent(open);

  useEffect(() => {
    let current = true;
    const urls = Linking.addEventListener("url", ({ url }) => openIncoming(url));
    let lastResponse: string | undefined;
    function queuePush(response: NotificationResponse) {
      const { identifier } = response.notification.request;
      if (response.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER || lastResponse === identifier)
        return;
      lastResponse = identifier;
      setPushResponse(response);
    }
    const notifications = addNotificationResponseReceivedListener(queuePush);
    const initialPush = getLastNotificationResponse();
    if (initialPush) queuePush(initialPush);
    async function restoreLink() {
      // 中继链接只接受当前服务；启动时服务选择可能还没读完，这里自己读一次。
      const [url, chosen] = await Promise.all([Linking.getInitialURL(), loadServiceChoice()]);
      if (!current || selected.current) return;
      if (url && !initialPush) {
        openIncoming(url, chosen);
        return;
      }
      const stored = await getItemAsync(LAST_TERMINAL_LINK);
      if (current && !selected.current && stored) setLink(openTerminalLink(stored, chosen));
    }
    void restoreLink().catch(() => undefined);
    const appState = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      setForeground((current) =>
        current.active === active ? current : { active, resume: current.resume + Number(active) },
      );
    });
    const keyboardShown = Keyboard.addListener("keyboardDidShow", () => setKeyboardVisible(true));
    const keyboardHidden = Keyboard.addListener("keyboardDidHide", () => setKeyboardVisible(false));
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

  const linkForm = (
    <FormScrollView contentContainerClassName="p-4 gap-3">
      <Card className="gap-3">
        <Text accessibilityRole="header" style={[styles.heading, { color: colors.foreground }]}>
          打开终端
        </Text>
        <Field
          label="终端链接"
          accessibilityLabel="终端链接"
          mono={false}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={address}
          onChangeText={setAddress}
          onSubmitEditing={() => open(address)}
        />
        <Button disabled={!address.trim()} onPress={() => open(address)}>
          打开终端
        </Button>
        {invalid && (
          <FieldError testID="terminal-link-invalid">终端链接无效，请检查后重试。</FieldError>
        )}
      </Card>
    </FormScrollView>
  );

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        {(!link || inbox || width <= height || !keyboardVisible) && (
          <Header
            title={inbox ? "待处理事项" : (link?.reference.address ?? "Herdbeat")}
            {...(inbox
              ? {
                  left: (
                    <Button size="small" variant="secondary" onPress={() => setInbox(undefined)}>
                      返回
                    </Button>
                  ),
                }
              : {})}
            {...(!inbox && link
              ? {
                  right: (
                    <View style={styles.headerActions}>
                      {/* 待处理事项与推送暂只走直连环境；经中继的电脑另票（HERD-47）。 */}
                      {link.kind === "direct" && (
                        <Button
                          size="small"
                          variant="secondary"
                          onPress={() => setInbox({ origin: link.origin })}
                        >
                          待处理事项
                        </Button>
                      )}
                      <Button
                        size="small"
                        variant="ghost"
                        onPress={() =>
                          confirmDestructive({
                            title: link.kind === "relay" ? "返回我的电脑？" : "打开其他链接？",
                            message:
                              link.kind === "relay"
                                ? "当前终端会关闭，可在我的电脑里重新打开。"
                                : "当前终端查看链接会关闭，可用原链接重新打开。",
                            confirmLabel: link.kind === "relay" ? "返回" : "打开其他链接",
                            onConfirm: () => selectLink(undefined),
                          })
                        }
                      >
                        {link.kind === "relay" ? "我的电脑" : "打开其他链接"}
                      </Button>
                    </View>
                  ),
                }
              : {})}
          />
        )}
        {pushError && (
          <View style={styles.alert}>
            <Callout tone="destructive" alert testID="push-decrypt-error">
              无法解密此提醒。请打开环境查看待处理事项。
            </Callout>
          </View>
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
                  kind: "direct",
                  origin: inbox.origin,
                  reference,
                  href: inbox.origin + terminalHref(reference),
                },
                true,
              )
            }
          />
        ) : (
          !link &&
          serviceChoice.ready &&
          (service ? (
            <AccountHome
              key={service.origin}
              service={service}
              linkForm={linkForm}
              onChangeService={serviceChoice.choose}
              onOpenTerminal={(computer, reference) =>
                selectLink({
                  kind: "relay",
                  service,
                  environmentId: computer.id,
                  reference,
                  href: relayTerminalHref(service, computer.id, reference),
                })
              }
            />
          ) : (
            <View style={styles.screen}>
              <View style={styles.form}>
                <Card className="gap-3">
                  <Text
                    accessibilityRole="header"
                    style={[styles.heading, { color: colors.foreground }]}
                  >
                    连接 Herdbeat 服务
                  </Text>
                  <ServiceForm onChoose={serviceChoice.choose} />
                </Card>
              </View>
              {linkForm}
            </View>
          ))
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Herdbeat() {
  const fontsReady = useAppFonts();
  if (!fontsReady) return null;
  return (
    <GestureHandlerRootView style={styles.root}>
      <ThemeProvider>
        <SafeAreaProvider>
          <MobileScreen />
        </SafeAreaProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  screen: { flex: 1 },
  hidden: { display: "none" },
  alert: { paddingHorizontal: 16, paddingVertical: 8 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  inboxHint: { paddingHorizontal: 16, paddingBottom: 4 },
  heading: { fontSize: 20, fontWeight: "600" },
  form: { padding: 16, gap: 12 },
});
