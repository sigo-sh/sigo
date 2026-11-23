import { HTTPError } from "ky";
import {
  MAX_TERMINAL_INPUT_BYTES,
  type ControlReceipt,
  type TerminalCommand,
  type TerminalControlEvent,
} from "@herdbeat/terminals/contract";
import { sendTerminalCommand } from "./environment-api.js";

export type CommandResult = "accepted" | "unsent" | "unknown";

export interface ViewerCommands {
  signal: AbortSignal;
  control?: TerminalControlEvent;
  receipt?: ControlReceipt;
  tail: Promise<void>;
  queued: number;
}

export function canWrite(viewer: ViewerCommands) {
  return (
    !viewer.signal.aborted &&
    viewer.control?.owner === "self" &&
    viewer.control.generation === viewer.receipt?.generation
  );
}

export function enqueueCommand(
  viewer: ViewerCommands,
  command: TerminalCommand,
) {
  const control = viewer.control;
  const receipt = viewer.receipt;
  if (!control || !receipt || !canWrite(viewer) || viewer.queued >= 64)
    return Promise.resolve<CommandResult>("unsent");
  viewer.queued++;
  const result = viewer.tail.then(async (): Promise<CommandResult> => {
    if (!canWrite(viewer) || viewer.control?.generation !== control.generation)
      return "unsent";
    try {
      await sendTerminalCommand(
        { ...control, ...receipt },
        command,
        viewer.signal,
      );
      return "accepted";
    } catch (error) {
      if (error instanceof HTTPError) {
        if ([401, 409].includes(error.response.status)) return "unsent";
        if (error.response.status === 503) {
          const reply: unknown = await error.response
            .json()
            .catch(() => undefined);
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
  if (!bytes.length || bytes.length > MAX_TERMINAL_INPUT_BYTES)
    return undefined;
  return { kind: "data", data: btoa(String.fromCharCode(...bytes)) };
}
