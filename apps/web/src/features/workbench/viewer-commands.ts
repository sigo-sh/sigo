import {
  MAX_TERMINAL_INPUT_BYTES,
  parseCoreAt,
  TERMINAL_INPUT_CORE_AT_HEADER,
  type ControlReceipt,
  type TerminalCommand,
  type TerminalControlEvent,
} from "@sigo/terminals/contract";
import { HTTPError } from "ky";

import { latencyTracer } from "../dev-hud/dev-hud-runtime.ts";
import { sendTerminalCommand, type EnvironmentClient } from "../environment/environment-api.ts";

export type CommandResult = "accepted" | "unsent" | "unknown";

export interface ViewerCommands {
  /** 终端所在电脑的环境接口。 */
  client: EnvironmentClient;
  signal: AbortSignal;
  control?: TerminalControlEvent;
  receipt?: ControlReceipt;
  tail: Promise<void>;
  queued: number;
}

export function canWrite(viewer: ViewerCommands) {
  return (
    !viewer.signal.aborted &&
    viewer.control?.generation !== undefined &&
    viewer.control.generation === viewer.receipt?.generation
  );
}

/**
 * 输入回执里 core 收到输入的时间，换到本页 `performance.now()` 时基（按键延迟追踪的 `core` 点位）。
 * 只认本机路径：经中继时环境在另一台电脑上，墙钟不可比（SIGO-176 只记总延迟）。
 */
function coreAt(client: EnvironmentClient, response: Response) {
  if (client.target.via !== "local") return undefined;
  const at = parseCoreAt(response.headers.get(TERMINAL_INPUT_CORE_AT_HEADER));
  return at === undefined ? undefined : at - performance.timeOrigin;
}

/** 排队送一条命令；`trace` 是这次按键的延迟追踪 ID（开发面板关闭时为 undefined）。 */
export function enqueueCommand(viewer: ViewerCommands, command: TerminalCommand, trace?: number) {
  const tracer = latencyTracer();
  const control = viewer.control;
  const receipt = viewer.receipt;
  if (!control || !receipt || !canWrite(viewer) || viewer.queued >= 64) {
    tracer.abandon(trace);
    return Promise.resolve<CommandResult>("unsent");
  }
  viewer.queued++;
  const result = viewer.tail.then(async (): Promise<CommandResult> => {
    if (!canWrite(viewer) || viewer.control?.generation !== control.generation) return "unsent";
    try {
      tracer.mark(trace, "send", performance.now());
      const response = await sendTerminalCommand(
        viewer.client,
        { ...control, ...receipt },
        command,
        viewer.signal,
      );
      tracer.settleCore(trace, coreAt(viewer.client, response));
      return "accepted";
    } catch (error) {
      if (error instanceof HTTPError) {
        if ([401, 409].includes(error.response.status)) return "unsent";
        if (error.response.status === 503) {
          const reply: unknown = await error.response.json().catch(() => undefined);
          if (
            typeof reply === "object" &&
            reply &&
            "error" in reply &&
            reply.error === "core_unavailable"
          )
            return "unsent";
        }
      }
      // 结果未知时停止同代队列，后续输入需重新接管。
      if (viewer.receipt === receipt) delete viewer.receipt;
      return "unknown";
    }
  });
  viewer.tail = result.then((outcome) => {
    viewer.queued--;
    if (outcome !== "accepted") tracer.abandon(trace);
  });
  return result;
}

export function dataCommand(value: string): TerminalCommand | undefined {
  const bytes = new TextEncoder().encode(value);
  if (!bytes.length || bytes.length > MAX_TERMINAL_INPUT_BYTES) return undefined;
  return { kind: "data", data: btoa(String.fromCharCode(...bytes)) };
}
