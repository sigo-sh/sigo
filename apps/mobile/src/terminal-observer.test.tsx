import { act, useState, type ReactNode } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EnvironmentError, sendTerminalCommand } from "./environment-api.ts";
import type { EnvironmentConnection } from "./environment/connection.ts";
import { AccessRefused, type AccessRefusal } from "./environment/join.ts";
import { TerminalObserver } from "./terminal-observer.tsx";

const mounts = vi.hoisted(() => ({ count: 0 }));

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
    Button: "Button",
    Callout: "Callout",
    ChatComposer: "ChatComposer",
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
  };
});

import { observeTerminal } from "./environment-api.ts";

type ObserveEvent =
  ReturnType<typeof observeTerminal> extends AsyncGenerator<infer Event, unknown, unknown>
    ? Event
    : never;

const STREAM_ID = "11111111-1111-4111-8111-111111111111";
const GENERATION = "22222222-2222-4222-8222-222222222222";

function controlEvent(): ObserveEvent {
  return { kind: "control", streamId: STREAM_ID, generation: GENERATION, owner: "self" };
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
}

function Harness({
  environment,
  onAccessRequired,
  reconnectToken = 0,
  initialDraft = "kept draft",
}: HarnessProps) {
  const [draft, setDraft] = useState(initialDraft);
  const [replyUnconfirmed, setReplyUnconfirmed] = useState(false);
  return (
    <TerminalObserver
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

describe("TerminalObserver 断线保帧", () => {
  beforeEach(() => {
    mounts.count = 0;
    vi.mocked(sendTerminalCommand).mockReset();
    vi.mocked(observeTerminal).mockReset();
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

  it("终端失效且草稿为空时不渲染「草稿已保留」", async () => {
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
});
