import { readAddDeviceLink, type AddDeviceCode } from "@sigo/access/contract";
import { sameTerminalReference, type TerminalReference } from "@sigo/terminals/contract";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
import { spacesPollingActive } from "./account/spaces-activity.ts";
import { useServiceChoice } from "./account/use-service-choice.ts";
import {
  useForeground,
  useKeyboardVisible,
  useNetworkReconnect,
  usePushResponses,
  type PushInbox,
} from "./app-signals.ts";
import { useEnvironmentProjection } from "./environment/environment-projection.ts";
import type { AccessRefusal } from "./environment/join.ts";
import { relayConnectionFor } from "./environment/relay.ts";
import type { HomeTab } from "./home-tabs.tsx";
import { isInboxLink } from "./inbox/inbox-link.ts";
import { useNow, type InboxVerification, type InlineQuickReply } from "./inbox/inbox-screen.tsx";
import { terminalPlace } from "./inbox/inbox-view.ts";
import { QuickReply } from "./inbox/quick-reply.tsx";
import { useMobileBack } from "./mobile-back.ts";
import { useAppFonts } from "./platform/theme/fonts.ts";
import { ThemeProvider } from "./platform/theme/ThemeProvider.tsx";
import { SplitShell } from "./split/split-shell.tsx";
import { NoTerminalSelected, TerminalDetailHeader } from "./split/terminal-detail-header.tsx";
import { useSplitLayout } from "./split/use-split-layout.ts";
import type { TerminalClipboardOperation } from "./terminal-clipboard-operation.ts";
import {
  openTerminalLink,
  reuseTerminalLink,
  terminalLink,
  terminalPlaceSubtitle,
  type TerminalLink,
  type TerminalPlace,
} from "./terminal-link.ts";
import { TerminalObserver } from "./terminal-observer.tsx";
import { Button, Callout, Card, FormScrollView, Header } from "./ui/index.ts";

function TerminalScreen({
  link,
  title,
  place,
  active,
  resume,
  networkEpoch,
  fromInbox,
  tablet,
  headerHidden,
  visible,
  onInbox,
  onSpaces,
  onViewing,
  keyboardInput,
}: {
  link: TerminalLink;
  title: string;
  place: TerminalPlace | undefined;
  active: boolean;
  resume: number;
  networkEpoch: number;
  fromInbox: boolean;
  /** iPad 双栏：页头左对齐、没有返回键。 */
  tablet: boolean;
  /** 手机横屏且键盘弹出时收起页头。 */
  headerHidden: boolean;
  visible: boolean;
  onInbox: () => void;
  onSpaces: () => void;
  onViewing: (viewing: boolean) => void;
  /** iPad 双栏：终端视图直接收硬件键盘，第一次按键即隐式接管。 */
  keyboardInput: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [refusal, setRefusal] = useState<AccessRefusal>();
  const [draft, setDraft] = useState("");
  const [replyUnconfirmed, setReplyUnconfirmed] = useState(false);
  const environment = relayConnectionFor(link.service, link.environmentId);
  const projection = useEnvironmentProjection(environment, active && !refusal, networkEpoch);
  // 终端页按链接挂载；粘贴操作和提示留在终端页，跨断线与前后台切回保留反馈。
  const latestPaste = useRef<TerminalClipboardOperation | undefined>(undefined);
  const [pasteNotice, setPasteNotice] = useState("");

  if (refusal)
    return (
      <View style={styles.screen}>
        <TerminalDetailHeader
          layout={tablet ? "tablet" : "phone"}
          title={title}
          subtitle={terminalPlaceSubtitle(place, link.reference.address, link.reference.coreId)}
          onBack={tablet ? undefined : onInbox}
        />
        <FormScrollView contentContainerClassName="p-4 gap-3">
          <Callout tone="destructive" alert testID="terminal-refused">
            {refusalMessages[refusal]}
          </Callout>
          {pasteNotice && (
            <Callout tone="warning" alert testID="terminal-paste-notice">
              {pasteNotice}
            </Callout>
          )}
          <Button
            variant="ghost"
            onPress={() => {
              setRefusal(undefined);
              projection.retry();
              setAttempt((current) => current + 1);
            }}
          >
            Reconnect
          </Button>
        </FormScrollView>
      </View>
    );

  return (
    <TerminalObserver
      // 进后台和重连都不换 key、不卸载：保留原生终端里的最后一帧，直到新代次首帧就绪。
      active={active}
      link={link}
      environment={environment}
      environmentState={projection.state}
      title={title}
      place={place}
      hint={fromInbox ? "Check the request in the terminal before sending a reply." : undefined}
      draft={draft}
      setDraft={setDraft}
      replyUnconfirmed={replyUnconfirmed}
      setReplyUnconfirmed={setReplyUnconfirmed}
      clipboardFeedback={{
        pasteNotice,
        setPasteNotice,
        isCurrentPaste: (paste) => latestPaste.current === paste,
        rememberPaste: (paste) => {
          latestPaste.current = paste;
        },
      }}
      onInbox={onInbox}
      onSpaces={onSpaces}
      onViewing={onViewing}
      tablet={tablet}
      headerHidden={headerHidden}
      visible={visible}
      // 电脑由账号代签接入；被拒时说明原因。
      onAccessRequired={(reason) => setRefusal(reason ?? "grant_rejected")}
      onRetry={() => {
        projection.reconnectNow();
        setAttempt((current) => current + 1);
      }}
      reconnectToken={attempt + resume + networkEpoch}
      keyboardInput={keyboardInput}
    />
  );
}

const LAST_TERMINAL_LINK = "sigo.last-terminal-link";

/** iPad 双栏右栏里内联的快速回复（宽窗口下 Inbox 长按不弹页）。 */
function InlineReplyPanel({
  service,
  reply,
  onClose,
  onOpenTerminal,
}: {
  service: URL;
  reply: InlineQuickReply;
  onClose: () => void;
  onOpenTerminal: () => void;
}) {
  const now = useNow();
  return (
    <QuickReply
      key={JSON.stringify(reply.request)}
      inline
      service={service}
      feed={reply.feed}
      entry={reply.entry}
      request={reply.request}
      computerName={reply.computerName}
      now={now}
      onClose={onClose}
      onOpenTerminal={onOpenTerminal}
      onMark={reply.onMark}
      onShowInSpaces={() => {
        onClose();
        reply.onShowInSpaces();
      }}
    />
  );
}

function MobileScreen() {
  const { width, height } = useWindowDimensions();
  const windowLayout = useSplitLayout();
  /** 登录后才分双栏：欢迎、登录、连不上服务这些页整屏显示。 */
  const [signedIn, setSignedIn] = useState(false);
  const layout = signedIn ? windowLayout : ({ split: false } as const);
  const keyboardVisible = useKeyboardVisible();
  const foreground = useForeground();
  const network = useNetworkReconnect();
  // RN 没有浏览器的 visibilitychange；把前后台信号交给 React Query，后台不跑 focus 触发的重读（reviewer N7）。
  useEffect(() => {
    focusManager.setFocused(foreground.active);
  }, [foreground.active]);
  const [link, setLink] = useState<TerminalLink>();
  /** 打开时已知的终端标题；深链和冷启动恢复没有标题，用地址。 */
  const [linkTitle, setLinkTitle] = useState<string>();
  /** 打开时已知的工作目录与电脑名；没有时页头副标题回落地址 · core。 */
  const [linkPlace, setLinkPlace] = useState<TerminalPlace>();
  /** iPad 右栏里内联打开的快速回复。 */
  const [inlineReply, setInlineReply] = useState<InlineQuickReply>();
  const [fromInbox, setFromInbox] = useState(false);
  const [viewed, setViewed] = useState<TerminalReference>();
  /** 打开着终端时，首页（Inbox / Spaces）盖在终端上；终端保持挂载，草稿不丢。 */
  const [overlay, setOverlay] = useState(false);
  const [tab, setTab] = useState<HomeTab>("inbox");
  /** 宽窗口（iPad）Spaces 段的展开状态；收起后停止布局轮询（SIGO-195 review A9）。 */
  const [spacesOpen, setSpacesOpen] = useState(true);
  const [verification, setVerification] = useState<InboxVerification>();
  const push = usePushResponses(foreground.active, openPush);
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

  function selectLink(
    next: TerminalLink | undefined,
    viaInbox = false,
    title?: string,
    place?: TerminalPlace,
  ) {
    selected.current = true;
    // 同 href 复用现有 link 对象：观察流和接管回执不因重开同一终端而重建（SIGO-202 A3）。
    setLink((current) => reuseTerminalLink(current, next));
    setLinkTitle(title);
    setLinkPlace(place);
    setInlineReply(undefined);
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

  // 手机硬件返回由首页外壳处理：扫码页 → 盖层退回终端 → 终端回 Inbox → 交系统。
  // 终端页不再注册返回，避免首页盖在它上面时被它吞掉（SIGO-202 A1）。
  useMobileBack({
    enabled: !layout.split,
    pairing: pairing !== undefined,
    hasTerminal: link !== undefined,
    overlay,
    onClosePairing: () => setPairing(undefined),
    onCloseOverlay: () => setOverlay(false),
    onOpenInbox: () => {
      setTab("inbox");
      setOverlay(true);
    },
  });

  if (pairing)
    return (
      <PairScreen
        initialCode={pairing.code}
        onClose={() => setPairing(undefined)}
        onConfirm={confirmPairing}
      />
    );

  // 窄窗口：打开着终端时首页（Inbox / Spaces）盖在终端上；双栏时两栏同时可见，没有「盖住」这一说。
  const showHome = !link || overlay;
  const terminalVisible = layout.split ? !inlineReply : !overlay;
  // 双栏里内联回复只盖住终端视图，终端流和输入状态保持；窄窗口被首页盖住时才停流。
  const terminalActive = layout.split || terminalVisible;
  // Spaces 停靠时展开才可见；窄窗口只在 Spaces 标签盖住终端时轮询（reviewer N7、SIGO-195 review A9）。
  const spacesActive = spacesPollingActive({
    foreground: foreground.active,
    split: layout.split,
    spacesOpen,
    tab,
    showHome,
  });

  const home =
    serviceChoice.ready &&
    (service ? (
      <AccountHome
        key={`${service.origin}:${paired?.nonce ?? 0}`}
        service={service}
        split={layout.split}
        selected={layout.split ? link?.reference : undefined}
        viewed={
          terminalVisible && link && viewed && sameTerminalReference(link.reference, viewed)
            ? viewed
            : undefined
        }
        onInlineReply={layout.split ? setInlineReply : undefined}
        active={foreground.active}
        spacesActive={spacesActive}
        networkEpoch={network.reconnectEpoch}
        spacesOpen={spacesOpen}
        onSpacesOpen={setSpacesOpen}
        tab={tab}
        onTab={setTab}
        verification={verification}
        initialComputer={paired?.computer}
        onScan={() => setPairing({})}
        onChangeService={serviceChoice.choose}
        onSignedIn={setSignedIn}
        onOpenTerminal={(reference, viaInbox, title, place) =>
          selectLink(
            terminalLink(service, reference.environmentId, reference),
            viaInbox,
            title,
            place,
          )
        }
      />
    ) : (
      <View style={styles.screen}>
        <View style={styles.form}>
          <Card className="gap-3">
            <Text accessibilityRole="header" className="text-title-lg font-semibold text-fg">
              Connect to a Sigo service
            </Text>
            <ServiceForm onChoose={serviceChoice.choose} />
          </Card>
        </View>
      </View>
    ));

  return (
    <SafeAreaView
      style={styles.root}
      edges={
        showHome && !layout.split && signedIn
          ? ["top", "left", "right"]
          : ["top", "bottom", "left", "right"]
      }
    >
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        {push.failed && (
          <View style={styles.alert}>
            <Callout tone="destructive" alert testID="push-decrypt-error">
              Unable to decrypt this notification. Check Inbox to view it.
            </Callout>
          </View>
        )}
        <SplitShell
          layout={layout}
          showSidebar={showHome}
          sidebar={
            <>
              {!layout.split && link && overlay && (
                <Header
                  title=""
                  left={
                    <Button size="small" variant="secondary" onPress={() => setOverlay(false)}>
                      Back to terminal
                    </Button>
                  }
                />
              )}
              {home}
            </>
          }
          detail={
            <>
              {link && (
                <View style={terminalVisible ? styles.screen : styles.hidden}>
                  <TerminalScreen
                    key={link.href}
                    link={link}
                    title={linkTitle ?? link.reference.address}
                    place={linkPlace}
                    active={foreground.active && terminalActive && !push.pending}
                    resume={foreground.resume}
                    networkEpoch={network.reconnectEpoch}
                    fromInbox={fromInbox}
                    onViewing={(viewing) =>
                      setViewed((previous) =>
                        viewing
                          ? link.reference
                          : previous && sameTerminalReference(link.reference, previous)
                            ? undefined
                            : previous,
                      )
                    }
                    tablet={layout.split}
                    headerHidden={!layout.split && width > height && keyboardVisible}
                    visible={terminalVisible}
                    onInbox={() => {
                      setTab("inbox");
                      setOverlay(true);
                    }}
                    onSpaces={() => {
                      setTab("spaces");
                      setOverlay(true);
                    }}
                    keyboardInput={layout.split && terminalVisible}
                  />
                </View>
              )}
              {layout.split && inlineReply && service && (
                <InlineReplyPanel
                  service={service}
                  reply={inlineReply}
                  onClose={() => setInlineReply(undefined)}
                  onOpenTerminal={() =>
                    selectLink(
                      terminalLink(
                        service,
                        inlineReply.entry.reference.environmentId,
                        inlineReply.entry.reference,
                      ),
                      true,
                      inlineReply.entry.title,
                      terminalPlace(inlineReply.entry, inlineReply.computerName),
                    )
                  }
                />
              )}
              {layout.split && !link && !inlineReply && <NoTerminalSelected />}
            </>
          }
        />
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
  form: { padding: 16, gap: 12 },
});
