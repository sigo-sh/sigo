import { readAddDeviceLink, type AddDeviceCode } from "@sigo/access/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getLastNotificationResponse } from "expo-notifications";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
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
import {
  useForeground,
  useKeyboardVisible,
  usePushResponses,
  type PushInbox,
} from "./app-signals.ts";
import type { AccessRefusal } from "./environment/join.ts";
import { relayConnectionFor } from "./environment/relay.ts";
import type { HomeTab } from "./home-tabs.tsx";
import { isInboxLink } from "./inbox/inbox-link.ts";
import type { InboxVerification } from "./inbox/inbox-screen.tsx";
import { useAppFonts } from "./platform/theme/fonts.ts";
import { ThemeProvider } from "./platform/theme/ThemeProvider.tsx";
import { useThemeColors } from "./platform/theme/useThemeColors.ts";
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

const LAST_TERMINAL_LINK = "sigo.last-terminal-link";

function MobileScreen() {
  const { width, height } = useWindowDimensions();
  const keyboardVisible = useKeyboardVisible();
  const foreground = useForeground();
  const [link, setLink] = useState<TerminalLink>();
  const [fromInbox, setFromInbox] = useState(false);
  /** 打开着终端时，首页（Inbox / Spaces）盖在终端上；终端保持挂载，草稿不丢。 */
  const [overlay, setOverlay] = useState(false);
  const [tab, setTab] = useState<HomeTab>("inbox");
  const [verification, setVerification] = useState<InboxVerification>();
  const push = usePushResponses(foreground.active, openPush);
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
    setTab("spaces");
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
    setOverlay(false);
    setVerification(undefined);
    push.dismiss();
    // 顺序写入，避免快速打开另一个链接时还原到旧引用。
    savingLink.current = savingLink.current
      .then(() =>
        next ? setItemAsync(LAST_TERMINAL_LINK, next.href) : deleteItemAsync(LAST_TERMINAL_LINK),
      )
      .catch(() => undefined);
  }

  /** 点按推送：切到推送所属的服务，进 Inbox 并先核对那项请求。 */
  function openPush({ service: pushService, environmentId, target, reply }: PushInbox) {
    if (service?.origin !== pushService.origin) serviceChoice.choose(pushService);
    setTab("inbox");
    setOverlay(true);
    setVerification(target && { environmentId, target, ...(reply && { reply }) });
  }

  function open(input: string, current: URL | undefined = service) {
    // 锁屏实时活动点开：进 Inbox（开着终端时盖在终端上）。
    if (isInboxLink(input)) {
      selected.current = true;
      setTab("inbox");
      setOverlay(true);
      return;
    }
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

  // 深链：运行中收到的直接打开；冷启动时打开启动链接，没有则恢复上次的终端（点推送启动时让给推送）。
  useEffect(() => {
    let current = true;
    const urls = Linking.addEventListener("url", ({ url }) => openIncoming(url));
    const initialPush = getLastNotificationResponse();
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
    return () => {
      current = false;
      urls.remove();
    };
  }, []);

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
        {link && (overlay || width <= height || !keyboardVisible) && (
          <Header
            title={overlay ? "" : link.reference.address}
            {...(overlay
              ? {
                  left: (
                    <Button size="small" variant="secondary" onPress={() => setOverlay(false)}>
                      返回终端
                    </Button>
                  ),
                }
              : {
                  right: (
                    <View style={styles.headerActions}>
                      <Button
                        size="small"
                        variant="secondary"
                        onPress={() => {
                          setTab("inbox");
                          setOverlay(true);
                        }}
                      >
                        Inbox
                      </Button>
                      <Button
                        size="small"
                        variant="ghost"
                        onPress={() =>
                          confirmDestructive({
                            title: "关闭终端？",
                            message: "当前终端会关闭，可在 Spaces 里重新打开。",
                            confirmLabel: "关闭",
                            onConfirm: () => {
                              selectLink(undefined);
                              setTab("spaces");
                            },
                          })
                        }
                      >
                        Spaces
                      </Button>
                    </View>
                  ),
                })}
          />
        )}
        {push.failed && (
          <View style={styles.alert}>
            <Callout tone="destructive" alert testID="push-decrypt-error">
              无法解密此提醒。请在 Inbox 里查看。
            </Callout>
          </View>
        )}
        {link && (
          <View style={overlay ? styles.hidden : styles.screen}>
            <TerminalScreen
              key={link.href}
              link={link}
              active={foreground.active && !overlay && !push.pending}
              resume={foreground.resume}
              fromInbox={fromInbox}
            />
          </View>
        )}
        {(!link || overlay) &&
          serviceChoice.ready &&
          (service ? (
            <AccountHome
              key={`${service.origin}:${paired?.nonce ?? 0}`}
              service={service}
              active={foreground.active}
              tab={tab}
              onTab={setTab}
              verification={verification}
              initialComputer={paired?.computer}
              onScan={() => setPairing({})}
              onChangeService={serviceChoice.choose}
              onOpenTerminal={(reference, viaInbox) =>
                selectLink(terminalLink(service, reference.environmentId, reference), viaInbox)
              }
            />
          ) : (
            <View style={styles.screen}>
              <View style={styles.form}>
                <Card className="gap-3">
                  <Text
                    accessibilityRole="header"
                    className="text-title-lg font-semibold text-foreground"
                  >
                    连接 Sigo 服务
                  </Text>
                  <ServiceForm onChoose={serviceChoice.choose} />
                </Card>
              </View>
            </View>
          ))}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** 服务端状态（我的电脑、打开电脑、批准请求）的缓存，与 Web 一样用 React Query。 */
const queryClient = new QueryClient();

export function Sigo() {
  const fontsReady = useAppFonts();
  if (!fontsReady) return null;
  return (
    <GestureHandlerRootView style={styles.root}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <SafeAreaProvider>
            <MobileScreen />
          </SafeAreaProvider>
        </ThemeProvider>
      </QueryClientProvider>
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
  form: { padding: 16, gap: 12 },
});
