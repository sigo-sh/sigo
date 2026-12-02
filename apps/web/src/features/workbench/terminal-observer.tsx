import type {
  ControlHolder,
  InboxEntry,
  TerminalGrid,
  TerminalReference,
} from "@sigo/terminals/contract";
import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { use, useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from "react";

import { Alert, AlertDescription, Button, Separator } from "../../ui/index.ts";
import { useEnvironmentRenewing } from "../environment/use-environment.ts";
import { useSeenAgent } from "../inbox/use-seen-agent.ts";
import { useAppearance, useResolvedTheme } from "../settings/appearance.ts";
import { terminalFontFamily, terminalLook } from "../settings/terminal-appearance.ts";
import { resolvePaneStreamScope } from "./connection-scopes.ts";
import { useCoreLink } from "./core-link.ts";
import { PaneControl, PaneGrid, PaneLostBar, TakeoverBanner } from "./pane-chrome.tsx";
import { PausedSceneObservation } from "./scene-hints.ts";
import { useShortcutHint } from "./shortcuts.ts";
import { TerminalKeyboardGuide } from "./terminal-keyboard-guide.tsx";
import { TerminalSearchBar } from "./terminal-search-bar.tsx";
import type {
  TakeoverNotice,
  TerminalChrome,
  ViewerConnection,
  ViewStatus,
} from "./terminal-session-types.ts";
import { PreparingScene } from "./use-space-switch.ts";
import { useTerminalAppearance } from "./use-terminal-appearance.ts";
import { useTerminalClipboard } from "./use-terminal-clipboard.ts";
import { useTerminalConnection } from "./use-terminal-connection.ts";
import { useTerminalFocus } from "./use-terminal-focus.ts";
import { useTerminalKeyboardAccess } from "./use-terminal-keyboard-access.ts";
import { useTerminalSearch } from "./use-terminal-search.ts";
import { useTerminalViewport } from "./use-terminal-viewport.tsx";
import { WindowSceneRole } from "./window-scene.ts";
import { useComputerClient } from "./workbench-context.ts";
import { workbenchLink } from "./workbench-links.ts";
import type { PanePosition } from "./workspace-position.ts";

export type { TerminalChrome } from "./terminal-session-types.ts";

/** 单机器目标故障范围（SIGO-259）：仅暂停该目标窗格并保留最后一帧，不触发全局失联。 */
export interface TargetLoss {
  readonly scope: "machine_target";
  readonly name: string;
  readonly state: string;
  readonly since: number | null;
  readonly message: string;
  readonly allowRetry: boolean;
  readonly retrying?: boolean | undefined;
  readonly retry: () => void;
}

/**
 * 终端观察窗格：连接与输入经 use-terminal-connection → terminal-session.ts，这里只管 React 状态、焦点与窗格框。
 * 单个终端页与布局窗格共用；`frame` 给定时把标题栏尺寸与控制提示交给调用方。
 */
export function TerminalObserver({
  reference,
  title,
  inboxEntry,
  coreName,
  onConnectionEnd,
  viewportKey,
  paneFontSize,
  frame,
  keyboardToolbar,
  cardFocused,
  exited = false,
  pane,
  onViewers,
  visible: paneVisible = true,
  sizeAuthority = true,
  retainCanvas = true,
  discardHidden,
  targetLoss,
  recovered = false,
}: {
  reference: TerminalReference;
  title: string;
  inboxEntry?: InboxEntry | undefined;
  /** 终端页标题下的 core 展示名；一台电脑上只有一个 core 时不给。界面不显示 coreId。 */
  coreName?: string | undefined;
  onConnectionEnd: () => void;
  /** 布局窗格：滚动位置按这个键存在本机；单个终端页没有。 */
  viewportKey?: string;
  /** 窗格自己的字号（窗格菜单里调）；没有时跟随外观偏好。 */
  paneFontSize?: number | undefined;
  /** 布局窗格把尺寸和控制提示放进自己的标题栏；没有时（单个终端页）放在终端上方一行。 */
  frame?: (chrome: TerminalChrome, view: ReactNode) => ReactNode;
  keyboardToolbar?: ReactNode;
  /**
   * 外层窗格卡片是否焦点（决策 0023）：终端默认底色跟随卡片表面，焦点切换时整卡一起变亮。
   * 单个终端页没有卡片，不传。
   */
  cardFocused?: boolean;
  /**
   * 进程已退出（目录里的终端已结束）：不再连接，保留看着它退出时的最后一帧，不显示控制提示和断线提示；
   * 退出条由窗格给出。
   */
  exited?: boolean;
  /** 焦点请求按共享布局中的窗格位置交给终端。 */
  pane?: PanePosition;
  /** 在场投影（SIGO-115）：除了本机这一方，此刻还有谁开着这个终端；断开或卸下时报空。 */
  onViewers?: (viewers: readonly ControlHolder[]) => void;
  visible?: boolean;
  /** 同一 PTY 的其它可见窗格跟随权威网格，仍然绘制、支持滚动和选区。 */
  sizeAuthority?: boolean;
  /** 隐藏时是否保留画布像素；后台预算装不下时只留仿真状态和查看流。 */
  retainCanvas?: boolean;
  discardHidden?: (() => void) | undefined;
  /** 单机器目标故障：仅暂停该窗格并保留最后一帧，不牵连本机和其他目标。 */
  targetLoss?: TargetLoss | undefined;
  /** 由单机器目标恢复触发的重连附着：遵循首帧与输入权门控及接管仲裁。 */
  recovered?: boolean | undefined;
}) {
  const { environmentId, address } = reference;
  const client = useComputerClient(environmentId);
  const headingId = useId();
  const historyKey = viewportKey && `${viewportKey}:history`;
  const appearance = useAppearance();
  const fontSize = paneFontSize ?? appearance.terminalFontSize;
  const fontFamily = terminalFontFamily(appearance.terminalFont);
  const hasKeyboardToolbar = Boolean(keyboardToolbar);
  const toolbar = useRef<HTMLElement | null>(null);
  const connection = useRef<ViewerConnection | null>(null);
  const [status, setStatus] = useState<ViewStatus>("connecting");
  const [attempt, setAttempt] = useState(0);
  const [recoveryGated, setRecoveryGated] = useState(false);
  // core 实际的行列：来自终端流的 resize 事件，不按本地画布推算。
  const [grid, setGrid] = useState<TerminalGrid>();
  const [operationError, setOperationError] = useState("");
  // 别的设备刚输入过：标题栏写「<设备名> 刚输入过」，本机持有输入时再挂一条提示。10 秒或本机输入后收起。
  const [notice, setNotice] = useState<TakeoverNotice>();
  // 最近一次没送达的可见输入；被接管的那一刻往往先于控制事件到达，所以单独记。
  const [undelivered, setUndelivered] = useState<string>();
  // 本机 core 断开：保留最后一帧（由工作台调暗），不显示本窗格的断线提示。恢复后由上层换 key 重新挂载、重连终端流。
  const coreLink = useCoreLink();

  const reportViewers = useEffectEvent((viewers: readonly ControlHolder[]) => onViewers?.(viewers));

  // 视口在画面出来前是隐藏的（聚焦不上），焦点请求留到开始查看后再兑现。
  const windowRole = use(WindowSceneRole);
  const visible = paneVisible && windowRole === "active";
  const paused = use(PausedSceneObservation);
  const preparing = (use(PreparingScene) || (paneVisible && windowRole !== "active")) && !paused;
  const hostDown =
    client.target.via === "local" &&
    (coreLink.hostStatus === "restarting" || coreLink.hostStatus === "unavailable");
  const pausedByLoss = coreLink.lost || Boolean(targetLoss) || hostDown;
  const viewing = status === "viewing";
  useSeenAgent(inboxEntry, viewing && visible && !preparing && !coreLink.computer && !targetLoss);
  const actionTarget = JSON.stringify([environmentId, reference.coreId, address, viewportKey]);
  const activeTerminal =
    viewing && visible && sizeAuthority && !exited && !targetLoss && (cardFocused ?? true);
  const {
    host,
    viewport,
    attach,
    controls: viewportControls,
  } = useTerminalViewport(hasKeyboardToolbar, activeTerminal, actionTarget);
  const keyboard = useTerminalKeyboardAccess(
    connection,
    viewport,
    toolbar,
    visible && !exited && !targetLoss,
    viewing,
  );
  const search = useTerminalSearch({
    target: actionTarget,
    active: activeTerminal,
    focusOutput: keyboard.focusOutput,
  });
  const searchHint = useShortcutHint("terminal-search", keyboard.desktop);
  const attachClipboard = useTerminalClipboard(connection, viewport, {
    target: actionTarget,
    active: activeTerminal,
    inputEnabled: keyboard.enabled,
    report: setOperationError,
  });
  const attachViewport = useEffectEvent<typeof attach>((view, historyRows, ownsGrid) => {
    view.setInputEnabled(keyboard.enabled);
    const detachViewport = attach(view, historyRows, ownsGrid);
    const detachClipboard = attachClipboard(view);
    const detachSearch = search.attach(view);
    return {
      rememberReflow: (cols) => detachViewport?.rememberReflow(cols),
      commitGrid(original) {
        detachViewport?.commitGrid(original);
      },
      dispose() {
        detachSearch();
        detachClipboard();
        detachViewport?.dispose();
      },
    };
  });
  const { focusHandlers, focusRequested } = useTerminalFocus({
    enterInput: keyboard.enter,
    reference,
    viewportKey,
    viewport,
    pane,
    viewing,
    visible: visible && !preparing,
  });

  const session = useTerminalConnection({
    preparing: preparing || (visible && !sizeAuthority),
    client,
    reference,
    host,
    viewport,
    connection,
    visible: visible && sizeAuthority,
    coreLost: pausedByLoss,
    companionRestarts: coreLink.companionRestarts ?? 0,
    recovery: coreLink.recoveries > 0 || recovered || attempt > 0,
    retainCanvas,
    fontSize,
    fontFamily,
    exited,
    attempt,
    historyKey,
    viewportKey,
    setAttempt,
    setStatus,
    setGrid,
    setError: setOperationError,
    setUndelivered,
    setNotice,
    setRecoveryGated,
    reportViewers,
    onFrame: coreLink.reportFrame,
    attachViewport,
    onConnectionEnd,
    discardHidden,
  });

  // 环境在重读（终端流断开后经中继重新接入）时，点「重新连接终端」先排队，读完再连：
  // 否则这次连接还带着已失效的会话，第一次必然打不开（SIGO-97 B12）。
  const renewing = useEnvironmentRenewing();
  const [retryQueued, setRetryQueued] = useState(false);
  if (retryQueued && !renewing) {
    setRetryQueued(false);
    setAttempt(attempt + 1);
  }

  function retry() {
    setStatus("connecting");
    if (renewing) setRetryQueued(true);
    else setAttempt((value) => value + 1);
  }

  const look = terminalLook(appearance, useResolvedTheme());
  useTerminalAppearance({
    session,
    connection,
    viewport,
    visible: visible || preparing,
    fontSize,
    fontFamily,
    cardFocused,
    look,
    retry,
  });

  // 远端电脑失联、单机器目标掉线/身份失配或单窗格断流：保留最后一帧并仅在受影响窗格标出范围，不牵连其他窗格。
  const computer = coreLink.computer;
  const machineLostFrame = Boolean(targetLoss) && !exited;
  const computerLostFrame = Boolean(computer) && (status === "error" || status === "closed");
  const lostFrame = machineLostFrame || computerLostFrame;
  const paneScope = resolvePaneStreamScope({
    status,
    pausedByLoss: coreLink.lost || Boolean(targetLoss),
    exited,
    hostUnavailable: hostDown || operationError.startsWith("终端 Host 不可用"),
  });
  // 别的设备刚输入过：提示 10 秒后收起；本机再输入也会立刻收起。
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      setNotice(undefined);
      setUndelivered(undefined);
    }, 10_000);
    return () => clearTimeout(timer);
  }, [notice]);
  const banner = notice?.banner && !exited && !lostFrame && (
    <TakeoverBanner holder={notice.holder} undelivered={undelivered} />
  );
  const chrome: TerminalChrome = {
    grid: grid && <PaneGrid grid={grid} />,
    banner,
    footer:
      machineLostFrame && targetLoss ? (
        <PaneLostBar
          computer={targetLoss.name}
          since={targetLoss.since ?? 0}
          retrying={Boolean(targetLoss.retrying)}
          onRetry={targetLoss.retry}
          message={targetLoss.message}
          allowRetry={targetLoss.allowRetry}
          scope={targetLoss.scope}
          target={targetLoss.name}
          state={targetLoss.state}
        />
      ) : (
        computerLostFrame &&
        computer && (
          <PaneLostBar
            computer={computer.name}
            since={computer.since}
            retrying={computer.retrying}
            onRetry={computer.retry}
            scope={computer.scope}
            state={computer.state}
            message={computer.message}
          />
        )
      ),
    control: !exited && !lostFrame && (
      <PaneControl connection={status} otherInput={notice} onRetry={retry} />
    ),
  };

  const view = (
    <section
      className="terminal-view"
      data-focus-requested={focusRequested ? "true" : undefined}
      {...(viewportKey ? { "aria-label": title } : { "aria-labelledby": headingId })}
      {...focusHandlers}
    >
      {!viewportKey && (
        <>
          <Link {...workbenchLink(environmentId)}>全部终端</Link>
          <h1 id={headingId}>{title}</h1>
          <div className="core flex items-center gap-2">
            <code>{address}</code>
            {coreName && (
              <>
                <Separator orientation="vertical" className="h-3!" />
                <span>{coreName}</span>
              </>
            )}
          </div>
        </>
      )}
      {!frame && (
        <div className="terminal-control">
          {chrome.control}
          {chrome.grid}
        </div>
      )}
      {!frame && banner}
      {exited && status === "connecting" && (
        <p role="status" className="text-label text-fg-subtle">
          进程在打开前已退出，没有保留画面。
        </p>
      )}
      {hostDown && !coreLink.lost && !exited && (
        <Alert
          variant="destructive"
          data-slot="pane-host-status"
          data-scope="pane_stream"
          data-state="host_unavailable"
        >
          <AlertDescription>
            {coreLink.hostStatus === "restarting"
              ? "终端 Host 正在重启，画面与输入恢复后将自动重连。"
              : "终端 Host 不可用，仅影响本机终端画面与输入。"}
          </AlertDescription>
        </Alert>
      )}
      {status === "unavailable" && !pausedByLoss && !exited && (
        <Alert variant="destructive">
          <AlertDescription>终端链接已失效。</AlertDescription>
        </Alert>
      )}
      {status === "closed" && !pausedByLoss && !exited && (
        <Alert
          variant="destructive"
          data-slot="pane-stream-lost"
          data-scope="pane_stream"
          data-state={paneScope}
        >
          <AlertDescription>终端连接已断开。</AlertDescription>
        </Alert>
      )}
      {status === "error" && !pausedByLoss && !exited && (
        <Alert
          variant="destructive"
          data-slot="pane-stream-lost"
          data-scope="pane_stream"
          data-state={paneScope}
        >
          <AlertDescription>打不开这个终端，确认电脑在线后重试。</AlertDescription>
        </Alert>
      )}
      {operationError && (
        <Alert
          variant="destructive"
          dismissLabel="关闭提示"
          onDismiss={() => setOperationError("")}
        >
          <AlertDescription>{operationError}</AlertDescription>
        </Alert>
      )}
      <div className="terminal-presentation">
        <div
          ref={viewport}
          inert={windowRole === "source"}
          className="terminal-viewport focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:ring-inset"
          data-scene-address={address}
          data-scene-look={look}
          data-scene-font-size={fontSize}
          data-scene-font-family={fontFamily}
          data-scene-mirror={sizeAuthority ? undefined : true}
          data-lost={
            lostFrame ||
            paneScope === "disconnected" ||
            paneScope === "host_unavailable" ||
            undefined
          }
          data-pane-scope={paneScope}
          data-recovery-gated={recoveryGated || undefined}
          data-terminal-input-active={keyboard.inputActive || undefined}
          role="region"
          aria-label="终端画面"
          aria-describedby={!exited ? keyboard.guideId : undefined}
          tabIndex={0}
          {...keyboard.viewportHandlers}
          onClick={(event) => {
            // 适配后的画布可能比视口小。鼠标点到留白时也把输入交给终端，键盘聚焦视口仍可滚动回看。
            const target = event.target;
            if (
              event.detail > 0 &&
              document.activeElement === event.currentTarget &&
              target instanceof Element &&
              !target.closest("[data-terminal-view]")
            )
              keyboard.enter();
          }}
        >
          {/* 链接的 ⌘ / Ctrl + 点击交给视图打开：视图只开白名单协议、不带 opener（故事 25）。 */}
          <div className="terminal-scroll-content">
            <div className="terminal-scroll-anchor">
              <div ref={host} className="terminal-canvas-host" />
            </div>
          </div>
        </div>
        {keyboardToolbar && (
          <nav ref={toolbar} aria-label="终端工具栏" className="flex h-6 shrink-0 justify-end px-2">
            {keyboardToolbar}
          </nav>
        )}
        {activeTerminal && !search.opened && (
          <Button
            type="button"
            size="small"
            iconOnly
            className="absolute top-2 right-2 z-10"
            aria-label="搜索当前终端"
            title={searchHint ? `搜索当前终端（${searchHint}）` : "搜索当前终端"}
            onClick={search.open}
          >
            <Search aria-hidden="true" />
          </Button>
        )}
        {search.opened && (
          <TerminalSearchBar
            available={search.available}
            query={search.query}
            caseSensitive={search.caseSensitive}
            canStep={search.canStep}
            result={search.result}
            close={search.close}
            changeCase={search.changeCase}
            search={search.search}
            setQuery={search.setQuery}
            step={search.step}
            retryPage={search.retryPage}
          />
        )}
        {viewportControls}
      </div>
      {!exited && (
        <TerminalKeyboardGuide
          id={keyboard.guideId}
          exitLabel={keyboard.exitLabel}
          preferenceError={keyboard.preferenceError}
          desktop={keyboard.desktop}
          ready={viewing && keyboard.enabled}
          visible={visible && !preparing}
          inputActive={keyboard.inputActive}
          hasToolbar={hasKeyboardToolbar}
          onEnter={keyboard.enter}
          onReturn={keyboard.focusOutput}
        />
      )}
      {!frame && chrome.footer}
    </section>
  );
  return frame ? frame(chrome, view) : view;
}
