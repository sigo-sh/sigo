// 终端页「更多」菜单的动作与信息行（纯函数，不进 React）：读取屏幕文字、平移 / 滚动历史、
// 复制链接和回到 Spaces 收进一个可发现入口；地址、core 和工作目录作为菜单信息保留。

export type TerminalToolKey = "read" | "history" | "copy" | "spaces";

export interface TerminalToolOption {
  readonly value: TerminalToolKey;
  readonly label: string;
}

/** 当前可用的终端工具：连接中 / 失败时不列读取和历史，菜单里仍有地址、core 和复制。 */
export function terminalToolOptions({
  canRead,
  canToggleHistory,
  historyOn,
  canGoSpaces,
}: {
  readonly canRead: boolean;
  readonly canToggleHistory: boolean;
  readonly historyOn: boolean;
  readonly canGoSpaces: boolean;
}): TerminalToolOption[] {
  return [
    ...(canRead ? [{ value: "read" as const, label: "Read screen text" }] : []),
    ...(canToggleHistory
      ? [
          {
            value: "history" as const,
            label: historyOn ? "Pan current view" : "Scroll terminal history",
          },
        ]
      : []),
    { value: "copy", label: "Copy terminal link" },
    ...(canGoSpaces ? [{ value: "spaces" as const, label: "Back to Spaces" }] : []),
  ];
}

/** Menu info footer: always shows address and core; adds working directory when known. */
export function terminalToolInfo({
  address,
  coreId,
  folder,
  computer,
}: {
  readonly address: string;
  readonly coreId: string;
  readonly folder: string | undefined;
  readonly computer: string | undefined;
}): string {
  const lines = [`Terminal ${address} · core ${coreId}`];
  if (folder) lines.push(`Working directory ${folder}${computer ? ` · ${computer}` : ""}`);
  return lines.join("\n");
}
