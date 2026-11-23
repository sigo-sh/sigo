import { useStore } from "zustand";

import type { DesktopConfirmationSignal } from "../../domain/calculators/desktop/desktopView";
import type { ComputerMachineStatus } from "../../domain/value-objects/computer/computerOutputProtocol";
import { sideStateFor } from "./threadSideState";

export interface ExecutionTargetThreadState {
  /** 云电脑终端卡已收到的实时尾部输出（按 toolCallId；只给人看）。 */
  readonly computerTails: Readonly<Record<string, string>>;
  readonly computerStatus: ComputerMachineStatus | null;
  /** 桌面动作确认的实时状态（按 toolCallId；只给人看）。 */
  readonly desktopConfirmations: Readonly<Record<string, DesktopConfirmationSignal>>;
}

/** 读一条线程的执行端旁路状态；`thread` = 核心 `useBotChat` 给的线程键。 */
export function useExecutionTargetThreadState(thread: object): ExecutionTargetThreadState {
  const state = useStore(sideStateFor(thread));
  return {
    computerTails: Object.fromEntries(
      Object.entries(state.computerTails).map(([toolCallId, tail]) => [toolCallId, tail.text]),
    ),
    computerStatus: state.computerStatus,
    desktopConfirmations: state.desktopConfirmations,
  };
}
