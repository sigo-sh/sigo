import { readAddDeviceLink, type AddDeviceCode } from "@herdbeat/access/contract";
import type { InboxTarget } from "@herdbeat/notifications/contract";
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

import { AccountHome, type OpenedComputer } from "./account/account-home.tsx";
import { addThisPhone } from "./account/add-device.ts";
import { refusalMessages } from "./account/computer-screen.tsx";
import { PairScreen } from "./account/pair-screen.tsx";
import { loadServiceChoice } from "./account/service-choice.ts";
import { ServiceForm } from "./account/service-switch.tsx";
import { useServiceChoice } from "./account/use-service-choice.ts";
import type { AccessRefusal } from "./environment/join.ts";
import { relayConnectionFor } from "./environment/relay.ts";
import { InboxScreen } from "./inbox.tsx";
import { useAppFonts } from "./platform/theme/fonts.ts";
import { ThemeProvider } from "./platform/theme/ThemeProvider.tsx";
import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { decodePush } from "./push-notifications.ts";
import { openTerminalLink, terminalLink, type TerminalLink } from "./terminal-link.ts";
import { TerminalObserver } from "./terminal-observer.tsx";
import {
  Button,
  Callout,
  Card,
  FormScrollView,
  Header,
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
  const [refusal, setRefusal] = useState<AccessRefusal>();
  const [draft, setDraft] = useState("");
  const [replyUnconfirmed, setReplyUnconfirmed] = useState(false);
  const colors = useThemeColors();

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
        environment={relayConnectionFor(link.service, link.environmentId)}
        draft={draft}
        setDraft={setDraft}
        replyUnconfirmed={replyUnconfirmed}
        setReplyUnconfirmed={setReplyUnconfirmed}
        // 电脑由账号代签接入；被拒时说明原因。
        onAccessRequired={(reason) => setRefusal(reason ?? "grant_rejected")}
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
  const [link, setLink] = useState<TerminalLink>();
  const [fromInbox, setFromInbox] = useState(false);
  const [inbox, setInbox] = useState<{
    service: URL;
    environmentId: string;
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
  /** 扫码页：undefined 表示没打开；code 是系统相机经深链带进来的二维码内容。 */
  const [pairing, setPairing] = useState<{ code?: AddDeviceCode }>();
  /** 扫码添加后直接打开的电脑；nonce 让「我的电脑」重新挂载并打开它。 */
  const [paired, setPaired] = useState<{ computer: OpenedComputer; nonce: number }>();

  /** 登录并连接：二维码属于别的服务时先切过去，再登录、核对公钥、兑换 ticket。 */
  async function confirmPairing(code: AddDeviceCode) {
    const target = new URL(code.service);
    if (service?.origin !== target.origin) serviceChoice.choose(target);
    await addThisPhone(code, AbortSignal.timeout(60_000));
    selectLink(undefined);
    setPairing(undefined);
    setPaired((current) => ({
      computer: { id: code.environmentId, name: code.computer },
      nonce: (current?.nonce ?? 0) + 1,
    }));
  }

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
    // 系统相机扫到桌面「添加手机」的二维码：打开扫码确认页（服务以二维码为准，确认时再切换）。
    const code = readAddDeviceLink(input);
    if (code) {
      selected.current = true;
      setPairing({ code });
      return;
    }
    // 深链不属于当前服务或不完整时不打开，保持当前页面。
    const parsed = openTerminalLink(input, current);
    if (parsed) selectLink(parsed);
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

  if (pairing)
    return (
      <PairScreen
        initialCode={pairing.code}
        onClose={() => setPairing(undefined)}
        onConfirm={confirmPairing}
      />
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
                      <Button
                        size="small"
                        variant="secondary"
                        onPress={() =>
                          setInbox({ service: link.service, environmentId: link.environmentId })
                        }
                      >
                        待处理事项
                      </Button>
                      <Button
                        size="small"
                        variant="ghost"
                        onPress={() =>
                          confirmDestructive({
                            title: "返回我的电脑？",
                            message: "当前终端会关闭，可在我的电脑里重新打开。",
                            confirmLabel: "返回",
                            onConfirm: () => selectLink(undefined),
                          })
                        }
                      >
                        我的电脑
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
              无法解密此提醒。请打开这台电脑查看待处理事项。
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
            key={JSON.stringify({ ...inbox, service: inbox.service.origin })}
            service={inbox.service}
            environmentId={inbox.environmentId}
            {...(inbox.target && { initialTarget: inbox.target })}
            active={foreground.active}
            openTerminal={(reference) =>
              selectLink(terminalLink(inbox.service, inbox.environmentId, reference), true)
            }
          />
        ) : (
          !link &&
          serviceChoice.ready &&
          (service ? (
            <AccountHome
              key={`${service.origin}:${paired?.nonce ?? 0}`}
              service={service}
              initialComputer={paired?.computer}
              onScan={() => setPairing({})}
              onChangeService={serviceChoice.choose}
              onOpenTerminal={(computer, reference) =>
                selectLink(terminalLink(service, computer.id, reference))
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
