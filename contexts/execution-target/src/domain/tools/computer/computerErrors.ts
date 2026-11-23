// 云电脑工具的错误码封闭清单（ADR-0257 §6，规格 `docs/bot/computer.md` §3.4）：形状 `{ error, message }`，作为结果回给模型、
// 不中断本轮。公共码 `invalid_input` / `internal` 同其它 tool。message 只讲模型该怎么做，不带内部细节。

export const COMPUTER_ERROR_CODES = [
  "computer_unavailable",
  "computer_allowance_exhausted",
  "computer_busy",
  "computer_interrupted",
  "computer_reset",
  "command_timeout",
  "path_not_found",
  "edit_conflict",
  "disk_full",
  "artifact_rejected",
  "restricted_content",
  "owner_storage_full",
] as const;
export type ComputerErrorCode = (typeof COMPUTER_ERROR_CODES)[number];

/** 云电脑工具会回的全部码：封闭清单 + 公共码。 */
export type ComputerToolErrorCode = ComputerErrorCode | "invalid_input" | "internal";

const MESSAGES: Readonly<Record<ComputerToolErrorCode, string>> = {
  computer_unavailable:
    "The computer is not available right now, so this step did not run. Answer without it and tell the user the computer is unavailable.",
  computer_allowance_exhausted:
    "Today's platform allowance is used up, so the command did not run. Do not call computer tools again in this reply; tell the user the computer is paused until the allowance resets.",
  computer_busy:
    "The computer is already running as many commands as it can. This did not run; tell the user to try again later.",
  computer_interrupted:
    "The computer stopped unexpectedly while this was running. Files changed since it last went idle may be lost. You may run it again from the start.",
  computer_reset:
    "The user reset the computer while this was running. All files and the environment were cleared.",
  command_timeout:
    "The command hit its time limit and was stopped. The output below is what it printed before that. Split the work, or retry with a larger timeoutSec (max 600).",
  path_not_found: "That path does not exist on the computer.",
  edit_conflict:
    "oldText was not found exactly once in the file. Read the file again and use a longer, unique oldText, or set replaceAll.",
  disk_full: "The workspace is full (5 GB). Delete files you no longer need, then try again.",
  artifact_rejected: "This file cannot be exported: it is too large or its type is not allowed.",
  restricted_content:
    "This conversation contains Google content, which cannot be put on the cloud computer, so this did not run. Tell the user why, and suggest doing the calculation in a new conversation, or downloading the file and uploading it to the computer themselves.",
  owner_storage_full:
    "The user's bot storage is full, so this did not run. Do not call computer tools again in this reply; tell the user to free up space by deleting bots or files they no longer need.",
  invalid_input: "The input is invalid.",
  internal: "Something went wrong on the computer. This step did not complete.",
};

export interface ComputerToolError {
  readonly error: ComputerToolErrorCode;
  readonly message: string;
}

export function computerToolError(
  code: ComputerToolErrorCode,
  message?: string,
): ComputerToolError {
  return { error: code, message: message ?? MESSAGES[code] };
}

/**
 * 不可训练内容不进云电脑（ADR-0300 §4）：本次模型调用的上下文含 `no_training` connector 的内容时，`computer__exec` / `write_file` /
 * `edit_file` / `desktop__copy_to_computer` 不执行、回这个。`connector` = 内容来自哪个 connector（id），`title` 进给模型的说明。
 */
export function restrictedContentError(
  connector: string,
  title: string,
): ComputerToolError & { readonly connector: string } {
  return {
    error: "restricted_content",
    connector,
    message: `This conversation contains ${title} content, which cannot be put on the cloud computer, so this did not run. Tell the user why, and suggest doing the calculation in a new conversation, or downloading the file and uploading it to the computer themselves.`,
  };
}
