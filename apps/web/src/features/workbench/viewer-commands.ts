import {
  MAX_TERMINAL_INPUT_BYTES,
  type ControlReceipt,
  type TerminalCommand,
  type TerminalControlEvent,
} from "@sigo/terminals/contract";
import { HTTPError } from "ky";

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

export function enqueueCommand(viewer: ViewerCommands, command: TerminalCommand) {
  const control = viewer.control;
  const receipt = viewer.receipt;
  if (!control || !receipt || !canWrite(viewer) || viewer.queued >= 64)
    return Promise.resolve<CommandResult>("unsent");
  viewer.queued++;
  const result = viewer.tail.then(async (): Promise<CommandResult> => {
    if (!canWrite(viewer) || viewer.control?.generation !== control.generation) return "unsent";
    try {
      await sendTerminalCommand(viewer.client, { ...control, ...receipt }, command, viewer.signal);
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
  viewer.tail = result.then(() => {
    viewer.queued--;
  });
  return result;
}

export function dataCommand(value: string): TerminalCommand | undefined {
  const bytes = new TextEncoder().encode(value);
  if (!bytes.length || bytes.length > MAX_TERMINAL_INPUT_BYTES) return undefined;
  return { kind: "data", data: btoa(String.fromCharCode(...bytes)) };
}
