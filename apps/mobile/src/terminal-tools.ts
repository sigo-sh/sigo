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
    ...(canRead ? [{ value: "read" as const, label: "读取屏幕文字" }] : []),
    ...(canToggleHistory
      ? [{ value: "history" as const, label: historyOn ? "平移当前画面" : "滚动终端历史" }]
      : []),
    { value: "copy", label: "复制终端链接" },
    ...(canGoSpaces ? [{ value: "spaces" as const, label: "回到 Spaces" }] : []),
  ];
}

/** 菜单信息行：地址与 core 常显；有真实工作目录时再注明它是目录，不是 Space。 */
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
  const lines = [`终端地址 ${address} · core ${coreId}`];
  if (folder) lines.push(`工作目录 ${folder}${computer ? ` · ${computer}` : ""}`);
  return lines.join("\n");
}
