import { terminalImageNotice, type TerminalImageUpload } from "@sigo/terminals/client";
import { act, useRef, useState, type ReactNode } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EnvironmentError, sendTerminalCommand, takeTerminalControl } from "./environment-api.ts";
import type { EnvironmentConnection } from "./environment/connection.ts";
import { AccessRefused, type AccessRefusal } from "./environment/join.ts";
import type { TerminalClipboardOperation } from "./terminal-clipboard-operation.ts";
import { TerminalObserver } from "./terminal-observer.tsx";

const mounts = vi.hoisted(() => ({ count: 0 }));

vi.mock("react-native-quick-base64", () => ({
  toByteArray: (data: string) => Buffer.from(data, "base64"),
}));
vi.mock("./terminal-system-paste.tsx", () => ({ TerminalSystemPaste: "TerminalSystemPaste" }));

vi.mock("expo", async () => {
  const { createElement, forwardRef, useEffect, useImperativeHandle } = await import("react");
  return {
    requireNativeView: () =>
      forwardRef(function NativeTerminal(props: Record<string, unknown>, ref) {
        useEffect(() => {
          mounts.count += 1;
        }, []);
        useImperativeHandle(
          ref,
          () => ({ write: async () => undefined, viewportText: async () => "" }),
          [],
        );
        return createElement("NativeTerminal", { ...props, testID: "native-terminal" });
      }),
  };
});

vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  ActivityIndicator: "ActivityIndicator",
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove: () => undefined }),
  },
  BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles },
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("./platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => new Proxy({}, { get: () => "#000" }),
}));
vi.mock("./environment-api.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./environment-api.ts")>();
  return {
    ...actual,
    observeTerminal: vi.fn(),
    sendTerminalCommand: vi.fn(),
    takeTerminalControl: vi.fn(),
  };
});
vi.mock("./split/terminal-detail-header.tsx", () => ({ TerminalDetailHeader: "Header" }));
vi.mock("./terminal-tools-menu.tsx", () => ({ TerminalToolsMenu: "ToolsMenu" }));
vi.mock("./terminal-other-input.tsx", () => ({
  holderLabel: () => "另一台设备",
  TerminalOtherInput: "OtherInput",
}));
vi.mock("./terminal-link.ts", () => ({ terminalPlaceSubtitle: () => "place" }));
vi.mock("./ui/index.ts", async () => {
  const { createElement } = await import("react");
  return {
    Button: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
      createElement("Text", props, children),
    ChatComposer: ({
      leadingAction,
      ...props
    }: { leadingAction?: ReactNode } & Record<string, unknown>) =>
      createElement("ChatComposer", props, leadingAction),
    createTerminalModeTracker: () => ({
      consume: () => false,
      reset: () => undefined,
      state: { cursorApplication: false, kitty: false },
    }),
    DEFAULT_TERMINAL_MODES: { cursorApplication: false, kitty: false },
    Divider: "Divider",
    Spinner: "Spinner",
    StatePanel: "StatePanel",
    Tag: ({ children }: { children?: ReactNode }) => createElement("Text", null, children),
    TerminalKeyBar: "TerminalKeyBar",
    Callout: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
      createElement("Text", { testID }, children),
  };
});

import { observeTerminal } from "./environment-api.ts";

type ObserveEvent =
  ReturnType<typeof observeTerminal> extends AsyncGenerator<infer Event, unknown, unknown>
    ? Event
    : never;

const STREAM_ID = "11111111-1111-4111-8111-111111111111";
const GENERATION = "22222222-2222-4222-8222-222222222222";

function controlEvent(
  owner: "self" | "other" = "self",
): Extract<ObserveEvent, { kind: "control" }> {
  return {
    kind: "control",
    streamId: STREAM_ID,
    generation: GENERATION,
    owner,
    ...(owner === "other" && { holder: { kind: "computer" as const } }),
  };
}
const resizeEvent: ObserveEvent = { kind: "resize", cols: 20, rows: 8 };
const dataEvent: ObserveEvent = { kind: "data", data: btoa("hello") };

class TerminalStream {
  #queue: ObserveEvent[] = [];
  #ended = false;
  #wake: (() => void) | undefined;

  push(event: ObserveEvent) {
    this.#queue.push(event);
    this.#wake?.();
  }

  end() {
    this.#ended = true;
    this.#wake?.();
  }

  async *events(): AsyncGenerator<ObserveEvent> {
    for (;;) {
      const next = this.#queue.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (this.#ended) return;
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
      this.#wake = undefined;
    }
  }
}

function byTestID(renderer: Root, testID: string): TestInstance {
  const matches = renderer.container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function textOf(node: TestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

interface HarnessProps {
  environment: EnvironmentConnection;
  onAccessRequired: (reason?: AccessRefusal) => void;
  reconnectToken?: number;
  initialDraft?: string;
  tablet?: boolean;
  active?: boolean;
  onInbox?: () => void;
  onSpaces?: () => void;
}

function Harness({
  environment,
  onAccessRequired,
  reconnectToken = 0,
  initialDraft = "kept draft",
  tablet = false,
  active = true,
  onInbox,
  onSpaces,
}: HarnessProps) {
  const [draft, setDraft] = useState(initialDraft);
  const [replyUnconfirmed, setReplyUnconfirmed] = useState(false);
  const latestPaste = useRef<TerminalClipboardOperation | undefined>(undefined);
  const [pasteNotice, setPasteNotice] = useState("");
  if (!active) return null;
  return (
    <TerminalObserver
      clipboardFeedback={{
        pasteNotice,
        setPasteNotice,
        isCurrentPaste: (paste) => latestPaste.current === paste,
        rememberPaste: (paste) => {
          latestPaste.current = paste;
        },
      }}
      link={{
        service: new URL("https://example.test"),
        environmentId: "env",
        reference: { environmentId: "env", coreId: "core", address: "t1" },
        href: "sigo://remote?environment=env&core=core&terminal=t1",
      }}
      environment={environment}
      title="demo"
      draft={draft}
      setDraft={setDraft}
      replyUnconfirmed={replyUnconfirmed}
      setReplyUnconfirmed={setReplyUnconfirmed}
      onAccessRequired={onAccessRequired}
      onRetry={() => undefined}
      reconnectToken={reconnectToken}
      tablet={tablet}
      {...(onInbox && { onInbox })}
      {...(onSpaces && { onSpaces })}
    />
  );
}

function environment() {
  return {
    id: "env",
    post: vi.fn() as unknown as EnvironmentConnection["post"],
    device: vi.fn() as unknown as EnvironmentConnection["device"],
    join: vi.fn().mockResolvedValue(undefined),
  };
}

async function openTerminal(renderer: Root) {
  const native = byTestID(renderer, "native-terminal");
  act(() =>
    native.props.onResize({
      nativeEvent: { cols: 20, rows: 8, cellWidth: 8, cellHeight: 16, pixel: 1 },
    }),
  );
  await flush();
}

/** 给终端画布一个可见尺寸，算出 preferredGrid；隐式接管和发送需要它。 */
function layoutTerminal(renderer: Root) {
  const scroll = renderer.container.queryAll(
    (element) => element.type === "ScrollView" && typeof element.props.onLayout === "function",
  )[0];
  act(() =>
    scroll?.props.onLayout?.({
      nativeEvent: { layout: { x: 0, y: 0, width: 160, height: 128 } },
    }),
  );
}

function header(renderer: Root): TestInstance {
  const matches = renderer.container.queryAll((element) => element.type === "Header");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function toolsMenu(renderer: Root): TestInstance {
  const trailing = header(renderer).props.trailing as TestInstance | undefined;
  expect(trailing?.type).toBe("ToolsMenu");
  return trailing as TestInstance;
}

describe("TerminalObserver 断线保帧", () => {
  beforeEach(() => {
    mounts.count = 0;
    vi.mocked(sendTerminalCommand).mockReset();
    vi.mocked(takeTerminalControl).mockReset();
    vi.mocked(observeTerminal).mockReset();
  });

  it("观察宽终端时，横向滚动和布局变化更新视口提示，不发送接管或尺寸命令", async () => {
    const stream = new TerminalStream();
    vi.mocked(observeTerminal).mockImplementation(() => stream.events());
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(<Harness environment={environment()} onAccessRequired={vi.fn()} />));
    await openTerminal(renderer);
    layoutTerminal(renderer);
    const horizontal = () =>
      renderer.container.queryAll((node) => node.type === "ScrollView" && node.props.horizontal)[0];
    const position = () =>
      renderer.container.queryAll((node) => node.props.testID === "terminal-viewport-position");
    act(() => {
      stream.push(controlEvent("other"));
      stream.push({ kind: "resize", cols: 80, rows: 8 });
      stream.push(dataEvent);
    });
    await flush();
    act(() =>
      byTestID(renderer, "native-terminal").props.onResize({
        nativeEvent: { cols: 80, rows: 8, cellWidth: 8, cellHeight: 16, pixel: 1 },
      }),
    );
    await flush();
    expect(position()).toHaveLength(0);

    act(() => horizontal()?.props.onContentSizeChange?.(644, 136));
    expect(position()[0]?.props.accessibilityLabel).toBe("视口位置：左侧，共 80 列");

    act(() => horizontal()?.props.onScroll?.({ nativeEvent: { contentOffset: { x: 242 } } }));
    expect(position()[0]?.props.accessibilityLabel).toBe("视口位置：中间，共 80 列");
    act(() => horizontal()?.props.onScroll?.({ nativeEvent: { contentOffset: { x: 484 } } }));
    expect(position()[0]?.props.accessibilityLabel).toBe("视口位置：右侧，共 80 列");

    act(() =>
      horizontal()?.props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 642, height: 128 } },
      }),
    );
    expect(position()).toHaveLength(0);
    act(() =>
      horizontal()?.props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 680, height: 128 } },
      }),
    );
    expect(position()).toHaveLength(0);
    layoutTerminal(renderer);
    expect(position()[0]?.props.accessibilityLabel).toBe("视口位置：左侧，共 80 列");

    act(() => stream.push({ kind: "resize", cols: 120, rows: 8 }));
    await flush();
    act(() => {
      byTestID(renderer, "native-terminal").props.onResize({
        nativeEvent: { cols: 120, rows: 8, cellWidth: 8, cellHeight: 16, pixel: 1 },
      });
      horizontal()?.props.onContentSizeChange?.(964, 136);
      horizontal()?.props.onScroll?.({ nativeEvent: { contentOffset: { x: 0 } } });
    });
    await flush();
    expect(position()[0]?.props.accessibilityLabel).toBe("视口位置：左侧，共 120 列");
    expect(takeTerminalControl).not.toHaveBeenCalled();
    expect(sendTerminalCommand).not.toHaveBeenCalled();
    act(() => stream.end());
    await flush();
    expect(position()).toHaveLength(0);
  });

  it("流结束后保留原生终端不重挂，草稿可见且发送禁用，不自动重放", async () => {
    const stream = new TerminalStream();
    vi.mocked(observeTerminal).mockImplementation(() => stream.events());
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const env = environment();
    const onAccessRequired = vi.fn<(reason?: AccessRefusal) => void>();
    act(() => renderer.render(<Harness environment={env} onAccessRequired={onAccessRequired} />));
    await openTerminal(renderer);

    act(() => {
      stream.push(controlEvent());
      stream.push(resizeEvent);
      stream.push(dataEvent);
    });
    await flush();
    act(() => stream.end());
    await flush();

    expect(mounts.count).toBe(1);
    expect(textOf(byTestID(renderer, "terminal-connection-detail"))).toContain("的最后画面");
    const composer = byTestID(renderer, "terminal-composer");
    expect(composer.props.value).toBe("kept draft");
    expect(composer.props.ready).toBe(false);
    expect(composer.props.sendLabel).toBe("发送，连接恢复前不可用");
    act(() => (composer.props.onSend as () => void)());
    expect(sendTerminalCommand).not.toHaveBeenCalled();
    expect(onAccessRequired).not.toHaveBeenCalled();
  });

  it("重连换 token 后仍复用同一个原生终端，且不会自动发送草稿", async () => {
    const first = new TerminalStream();
    let current = first;
    vi.mocked(observeTerminal).mockImplementation(() => current.events());
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const env = environment();
    const onAccessRequired = vi.fn<(reason?: AccessRefusal) => void>();
    act(() => renderer.render(<Harness environment={env} onAccessRequired={onAccessRequired} />));
    await openTerminal(renderer);
    act(() => {
      first.push(controlEvent());
      first.push(resizeEvent);
      first.push(dataEvent);
    });
    await flush();
    act(() => first.end());
    await flush();
    expect(mounts.count).toBe(1);

    const second = new TerminalStream();
    current = second;
    act(() =>
      renderer.render(
        <Harness environment={env} onAccessRequired={onAccessRequired} reconnectToken={1} />,
      ),
    );
    act(() => {
      second.push(controlEvent());
      second.push(resizeEvent);
      second.push(dataEvent);
    });
    await flush();

    expect(mounts.count).toBe(1);
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "terminal-connection-banner",
      ),
    ).toHaveLength(0);
    expect(byTestID(renderer, "terminal-composer").props.sendLabel).toBe("发送");
    expect(sendTerminalCommand).not.toHaveBeenCalled();
  });

  it.each([
    ["AccessRefused", () => new AccessRefused("device_revoked"), ["device_revoked"]],
    ["401", () => new EnvironmentError(401), []],
  ])("流正常结束但访问被拒（%s）交给拒绝页，不当普通断线", async (_label, failure, args) => {
    const stream = new TerminalStream();
    vi.mocked(observeTerminal).mockImplementation(() => stream.events());
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const env = environment();
    env.join.mockRejectedValue(failure());
    const onAccessRequired = vi.fn<(reason?: AccessRefusal) => void>();
    act(() => renderer.render(<Harness environment={env} onAccessRequired={onAccessRequired} />));
    await openTerminal(renderer);
    act(() => {
      stream.push(controlEvent());
      stream.push(resizeEvent);
      stream.push(dataEvent);
    });
    await flush();
    act(() => stream.end());
    await flush();

    expect(onAccessRequired).toHaveBeenCalledTimes(1);
    expect(onAccessRequired.mock.calls[0]).toEqual(args);
  });

  it("终端失效且草稿为空时不渲染草稿提示，也不摆可编辑输入栏", async () => {
    vi.mocked(observeTerminal).mockImplementation(async function* () {
      yield* [];
      throw new EnvironmentError(404);
    });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <Harness environment={environment()} onAccessRequired={vi.fn()} initialDraft="" />,
      ),
    );
    await openTerminal(renderer);

    expect(
      renderer.container.queryAll((element) => element.props.testID === "terminal-draft-notice"),
    ).toHaveLength(0);
    expect(
      renderer.container.queryAll((element) => element.props.testID === "terminal-composer"),
    ).toHaveLength(0);
  });

  it("终端失效时提示条用独立文案，不说「重连后」", async () => {
    vi.mocked(observeTerminal).mockImplementation(async function* () {
      yield* [];
      throw new EnvironmentError(404);
    });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(<Harness environment={environment()} onAccessRequired={vi.fn()} />));
    await openTerminal(renderer);

    const notice = textOf(byTestID(renderer, "terminal-draft-notice"));
    expect(notice).toContain("这个终端已失效");
    expect(notice).not.toContain("重连后");
  });

  it("终端失效但有草稿：保留只读草稿，标明已失效、不会重放", async () => {
    vi.mocked(observeTerminal).mockImplementation(async function* () {
      yield* [];
      throw new EnvironmentError(404);
    });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(<Harness environment={environment()} onAccessRequired={vi.fn()} />));
    await openTerminal(renderer);

    const composer = byTestID(renderer, "terminal-composer");
    expect(composer.props.value).toBe("kept draft");
    expect(composer.props.readOnly).toBe(true);
    expect(composer.props.placeholder).toContain("终端已失效");
    expect(composer.props.sendLabel).toBe("发送，终端已失效");
    expect(textOf(byTestID(renderer, "terminal-draft-notice"))).toContain("草稿不会自动重放");
    act(() => (composer.props.onSend as () => void)());
    expect(sendTerminalCommand).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it("断线后仍能读取保留的最后画面，已打开的文字面板不被收起", async () => {
    const stream = new TerminalStream();
    vi.mocked(observeTerminal).mockImplementation(() => stream.events());
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(<Harness environment={environment()} onAccessRequired={vi.fn()} />));
    await openTerminal(renderer);
    act(() => {
      stream.push(controlEvent());
      stream.push(resizeEvent);
      stream.push(dataEvent);
    });
    await flush();

    expect(toolsMenu(renderer).props.canRead).toBe(true);
    act(() => (toolsMenu(renderer).props.onReadScreen as () => void)());
    await flush();
    expect(
      renderer.container.queryAll((element) => element.props.accessibilityViewIsModal === true),
    ).toHaveLength(1);

    act(() => stream.end());
    await flush();
    // 断线后菜单仍能读屏，面板仍保留，读屏用户可以核对最后画面。
    expect(toolsMenu(renderer).props.canRead).toBe(true);
    expect(
      renderer.container.queryAll((element) => element.props.accessibilityViewIsModal === true),
    ).toHaveLength(1);
  });

  it("同一终端重渲染（新的 link 对象）不重建观察流，也不清接管回执", async () => {
    const stream = new TerminalStream();
    vi.mocked(observeTerminal).mockImplementation(() => stream.events());
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const env = environment();
    act(() => renderer.render(<Harness environment={env} onAccessRequired={vi.fn()} />));
    await openTerminal(renderer);
    layoutTerminal(renderer);
    act(() => {
      stream.push(controlEvent());
      stream.push(resizeEvent);
      stream.push(dataEvent);
    });
    await flush();
    expect(vi.mocked(observeTerminal).mock.calls).toHaveLength(1);

    act(() =>
      renderer.render(
        <Harness environment={env} onAccessRequired={vi.fn()} initialDraft="typed" />,
      ),
    );
    await flush();

    expect(vi.mocked(observeTerminal).mock.calls).toHaveLength(1);
    expect(mounts.count).toBe(1);
    // 仍是可写状态：接管回执没被清掉，不用重新接管。
    expect(byTestID(renderer, "terminal-composer").props.sendLabel).toBe("发送");
  });

  it("按键触发的接管失败丢掉排队草稿，后续控制事件不会补发", async () => {
    const stream = new TerminalStream();
    vi.mocked(observeTerminal).mockImplementation(() => stream.events());
    vi.mocked(takeTerminalControl).mockRejectedValue(new EnvironmentError(409));
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(<Harness environment={environment()} onAccessRequired={vi.fn()} />));
    await openTerminal(renderer);
    layoutTerminal(renderer);
    act(() => {
      stream.push(controlEvent("other"));
      stream.push(resizeEvent);
      stream.push(dataEvent);
    });
    await flush();

    const composer = byTestID(renderer, "terminal-composer");
    act(() => (composer.props.onSend as () => void)());
    await flush();
    expect(takeTerminalControl).toHaveBeenCalledTimes(1);
    expect(sendTerminalCommand).not.toHaveBeenCalled();

    // 下一个控制事件不该重新接管、把草稿补发出去。
    act(() => stream.push(controlEvent("other")));
    await flush();
    expect(takeTerminalControl).toHaveBeenCalledTimes(1);
    expect(sendTerminalCommand).not.toHaveBeenCalled();
  });

  it("手机页头返回 Inbox，iPad 双栏不显示返回键", async () => {
    vi.mocked(observeTerminal).mockImplementation(async function* () {
      yield* [];
    });
    const onInbox = vi.fn();
    const phone = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      phone.render(
        <Harness environment={environment()} onAccessRequired={vi.fn()} onInbox={onInbox} />,
      ),
    );
    expect(header(phone).props.layout).toBe("phone");
    act(() => (header(phone).props.onBack as () => void)());
    expect(onInbox).toHaveBeenCalledTimes(1);
    act(() => phone.unmount());

    const tablet = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      tablet.render(
        <Harness environment={environment()} onAccessRequired={vi.fn()} tablet onInbox={onInbox} />,
      ),
    );
    expect(header(tablet).props.layout).toBe("tablet");
    expect(header(tablet).props.onBack).toBeUndefined();
    act(() => tablet.unmount());
  });
});

function operationGate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("图片粘贴的观察生命周期", () => {
  it.each(["读完分块前断线", "发送完成帧后断线", "发送完成帧后退后台"] as const)(
    "%s根据实际发送阶段保留反馈",
    async (scenario) => {
      const first = new TerminalStream();
      const resumed = new TerminalStream();
      vi.mocked(observeTerminal)
        .mockReset()
        .mockImplementationOnce(() => first.events())
        .mockImplementationOnce(() => resumed.events());
      const renderer = createRoot({ textComponentTypes: ["Text"] });
      const probe = operationGate();
      const server = operationGate();
      const env = {
        ...environment(),
        join: vi.fn(() => probe.promise),
        openImageUpload: vi.fn<NonNullable<EnvironmentConnection["openImageUpload"]>>(
          async () =>
            ({
              post: async () => {
                if (scenario === "读完分块前断线") await server.promise;
              },
              async finish(_command, beforeSend) {
                beforeSend();
                await server.promise;
                throw new Error("连接已关闭");
              },
              close: vi.fn(),
            }) satisfies TerminalImageUpload,
        ),
      };
      const onAccessRequired = vi.fn();
      const render = (active: boolean) => {
        act(() =>
          renderer.render(
            <Harness active={active} environment={env} onAccessRequired={onAccessRequired} />,
          ),
        );
      };
      const startStream = async (stream: TerminalStream) => {
        await openTerminal(renderer);
        layoutTerminal(renderer);
        act(() => {
          stream.push({ ...controlEvent(), imagePaste: true });
          stream.push(resizeEvent);
          stream.push(dataEvent);
        });
        await flush();
      };

      render(true);
      await startStream(first);
      const paste = renderer.container.queryAll((node) => node.type === "TerminalSystemPaste")[0];
      const operation: TerminalClipboardOperation | undefined = paste?.props.onStart();
      if (!operation) throw new Error("终端没有打开粘贴入口。");
      const receipt = operation.complete({ kind: "image", type: "image/png", data: "AAEC" });
      await flush();
      expect(env.openImageUpload).toHaveBeenCalledTimes(1);
      const notices = () =>
        renderer.container.queryAll((element) => element.props.testID === "terminal-paste-notice");

      const background = scenario === "发送完成帧后退后台";
      const expected = scenario === "读完分块前断线" ? [] : [terminalImageNotice.unknown];
      if (background) {
        render(false);
        await flush();
        render(true);
        await startStream(resumed);
      } else {
        act(() => first.end());
        await flush();
      }
      expect(env.join).toHaveBeenCalledTimes(background ? 0 : 1);
      expect(operation.signal.aborted).toBe(true);
      expect(notices().map(textOf)).toEqual(expected);

      await act(async () => {
        server.resolve();
        probe.resolve();
        await receipt;
      });
      expect(env.openImageUpload).toHaveBeenCalledTimes(1);
      expect(notices().map(textOf)).toEqual(expected);
      act(() => {
        first.end();
        resumed.end();
      });
      render(false);
    },
  );
});
