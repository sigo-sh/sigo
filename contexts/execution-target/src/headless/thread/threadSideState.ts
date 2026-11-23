import { createStore, type StoreApi } from "zustand/vanilla";

import type { ThreadSideFrame } from "@sigla/agent-tooling";

import type { DesktopConfirmationSignal } from "../../domain/calculators/desktop/desktopView";
import {
  COMPUTER_LIVE_TAIL_MAX_CHARS,
  COMPUTER_OUTPUT_FRAME,
  COMPUTER_STATUS_FRAME,
  decodeComputerOutputFrame,
  decodeComputerStatusFrame,
  type ComputerMachineStatus,
  type ComputerOutputChunk,
} from "../../domain/value-objects/computer/computerOutputProtocol";
import {
  decodeDesktopConfirmationFrame,
  DESKTOP_CONFIRMATION_FRAME,
  type DesktopConfirmationFrame,
} from "../../domain/value-objects/desktop/desktopConfirmationProtocol";

// 执行端在线程连接上的旁路帧（SIG-234 从核心的线程 store 迁来）：云电脑实时尾部输出（SIGLA-2197）、云电脑状态行（SIGLA-2199）、桌面动作确认状态
//（SIGLA-2246）。纯展示的短期状态：按线程的会话 store（`thread`，只当键）挂，随会话同生共死；不落副本，断线重连不回放，最终态以线程快照里的
// tool 结果为准。两壳把 {@link EXECUTION_TARGET_SIDE_FRAMES} 交给核心的线程同步，读状态用 `useExecutionTargetThreadState`。

/** 一条 `computer__exec` 已收到的实时尾部：文本 + 已应用的最大帧号（去重 / 丢迟到帧）。 */
interface ComputerTail {
  readonly text: string;
  readonly seq: number;
}

export interface ThreadSideState {
  readonly computerTails: Readonly<Record<string, ComputerTail>>;
  /** 所有者那台云电脑此刻的状态（连上时服务端补发一次，之后随变化推）；没收到过 = null。 */
  readonly computerStatus: ComputerMachineStatus | null;
  /** 按 toolCallId 记的确认状态：线程里的确认卡还在等待时用它把状态切到下一态。 */
  readonly desktopConfirmations: Readonly<Record<string, DesktopConfirmationSignal>>;
}

const EMPTY: ThreadSideState = {
  computerTails: {},
  computerStatus: null,
  desktopConfirmations: {},
};

const sideStates = new WeakMap<object, StoreApi<ThreadSideState>>();

export function sideStateFor(thread: object): StoreApi<ThreadSideState> {
  const existing = sideStates.get(thread);
  if (existing !== undefined) return existing;
  const store = createStore<ThreadSideState>(() => EMPTY);
  sideStates.set(thread, store);
  return store;
}

/**
 * 应用一帧实时输出：只留尾部 {@link COMPUTER_LIVE_TAIL_MAX_CHARS} 字符；`seq` 不大于已应用的即丢（重连 / 迟到帧不重复）。
 */
function appendComputerTail(thread: object, frame: ComputerOutputChunk): void {
  const store = sideStateFor(thread);
  const state = store.getState();
  const current = state.computerTails[frame.toolCallId];
  if (current !== undefined && frame.seq <= current.seq) return;
  const text = `${current?.text ?? ""}${frame.chunk}`.slice(-COMPUTER_LIVE_TAIL_MAX_CHARS);
  store.setState({
    computerTails: { ...state.computerTails, [frame.toolCallId]: { text, seq: frame.seq } },
  });
}

/** 应用一帧确认状态：同一 toolCallId 后到的覆盖先到的（状态只前进）。 */
function applyDesktopConfirmation(thread: object, frame: DesktopConfirmationFrame): void {
  const store = sideStateFor(thread);
  store.setState({
    desktopConfirmations: {
      ...store.getState().desktopConfirmations,
      [frame.toolCallId]: {
        state: frame.state,
        by: frame.by,
        byName: frame.byName,
        nodeId: frame.nodeId,
        nodeName: frame.nodeName,
      },
    },
  });
}

export const EXECUTION_TARGET_SIDE_FRAMES: readonly ThreadSideFrame[] = [
  {
    type: COMPUTER_OUTPUT_FRAME,
    handle: (raw, thread) => {
      const frame = decodeComputerOutputFrame(raw);
      if (frame !== null) appendComputerTail(thread, frame);
    },
  },
  {
    type: COMPUTER_STATUS_FRAME,
    handle: (raw, thread) => {
      const frame = decodeComputerStatusFrame(raw);
      if (frame !== null) sideStateFor(thread).setState({ computerStatus: frame.status });
    },
  },
  {
    type: DESKTOP_CONFIRMATION_FRAME,
    handle: (raw, thread) => {
      const frame = decodeDesktopConfirmationFrame(raw);
      if (frame !== null) applyDesktopConfirmation(thread, frame);
    },
  },
];
