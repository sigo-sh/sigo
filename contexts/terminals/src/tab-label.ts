import type { TerminalProgram } from "./programs.ts";

// 标签显示名：与 herdr-app `defaults/mods/tabs/main.js` 的 `label()` 同一套规则。
// 有人起过名就用名字；没起名（或名字就是程序名）时跟随主窗格：
// agent 的实时标题有信息就显示它，否则显示程序名，认不出程序时显示 `Terminal`。

/** 标签条要用到的终端事实；不在目录里的终端按没有程序、没有标题处理。 */
export interface TabLabelTerminal {
  address: string;
  title: string;
  program?: TerminalProgram | undefined;
}

const SPINNER = "⠀-⣿·✢✳✶✻✽◐-◓";
const isSpinner = (char: string) => new RegExp(`[${SPINNER}]`, "u").test(char);
const isBraille = (word: string) => word !== "" && /^[⠀-⣿]+$/u.test(word);

/** 去掉 agent 转圈的帧（herdr-app `terminal::shown_title`）：盲文点、Claude Code 的星和半圆。 */
export function shownTitle(title: string): string {
  const rest = title.replace(new RegExp(`^[\\s${SPINNER}]+`, "u"), "");
  const led = title.slice(0, title.length - rest.length);
  if (rest !== "" && Array.from(led).some(isSpinner) && /\s$/u.test(led)) return rest;
  const [prefix, frame, ...others] = title.split(" ");
  if (
    prefix !== undefined &&
    frame !== undefined &&
    prefix !== "" &&
    Array.from(prefix).length <= 3 &&
    !isBraille(prefix) &&
    isBraille(frame)
  ) {
    const tail = others.join(" ").trimStart();
    return tail ? `${prefix} ${tail}` : prefix;
  }
  return title;
}

/** 去掉开头的状态符号，保留开头的括号或引号（herdr-app agents / tabs mod 的 `clean`）。 */
function clean(title: string): string {
  return title
    .replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "")
    .replace(/^\[ [!.] \] /, "")
    .trim();
}

/** 标签的主窗格终端：第一个由 agent 上报的，没有就是第一个窗格的。 */
function leadTerminal(
  panes: readonly string[],
  terminals: readonly TabLabelTerminal[],
): TabLabelTerminal | undefined {
  const shown = panes.map(
    (address) =>
      terminals.find((terminal) => terminal.address === address) ?? { address, title: "" },
  );
  return shown.find((pane) => pane.program?.agent) ?? shown[0];
}

/**
 * 标签显示名。`panes` 是标签里各窗格的终端地址（布局顺序，由 layout 的 `nodeTerminals` 给出），
 * `terminals` 是同一 core 的终端目录。`zoomed` 为真时（这个标签里有窗格放大）追加 ` Z`，同 herdr-app；
 * Sigo 的放大是窗口本地状态，只有当前标签可能为真。
 */
export function tabLabel(
  tab: { name?: string | null | undefined; panes: readonly string[] },
  terminals: readonly TabLabelTerminal[],
  zoomed = false,
): string {
  // 与 herdr-app 一样按原始字符串判断：非空即算起过名，和程序名逐字比较。
  const name = tab.name ?? "";
  const named = name !== "";
  const lead = leadTerminal(tab.panes, terminals);
  const program = lead?.program;
  const base = named ? name : (program?.name ?? "Terminal");
  let label = base;
  if (lead && program?.agent && (!named || name === program.name)) {
    const title = shownTitle(lead.title);
    const live = clean(title);
    // clean() 会去掉路径开头的 ~ 或 /：只去状态符号后再判断是不是路径。
    const path = /^[~/]|^[A-Za-z]:\\/.test(title.replace(/^[^\p{L}\p{N}~/]+/u, ""));
    const telling =
      live !== "" &&
      live !== lead.address &&
      live !== program.name &&
      !path &&
      !live.includes("@") &&
      live.toLowerCase() !== program.key;
    if (telling) label = live;
  }
  return zoomed ? `${label} Z` : label;
}
