// 视图测试的服务端命令（Node 里跑，vitest.config.ts 登记）：每个测试会话一个终端 Host 原生差分器（真实
// libghostty-vt + 差分编码，与桌面 Host 同一个 .node），浏览器把 VT 文本交过来，拿回差分帧喂给屏幕镜像。
// SIGO-187 起视图不再本地解析 VT，测试里「写一段输出」就是走这条路。
import type { TerminalKeyEvent, TerminalSelectEvent } from "@sigo/terminal-host/contract";
import {
  loadTerminalHost,
  readSearchResult,
  readSelectResult,
  type HostSearchResult,
  type HostSelectResult,
} from "@sigo/terminal-host/node";
import type { BrowserCommand } from "vitest/node";

type Differ = ReturnType<
  Extract<ReturnType<typeof loadTerminalHost>, { kind: "loaded" }>["native"]["createScreenDiffer"]
>;

const sessions = new Map<string, Differ>();

export const vtEncodeKeys: BrowserCommand<
  [session: string, events: readonly TerminalKeyEvent[]],
  string[]
> = (_context, session, events) => {
  const differ = sessions.get(session);
  if (!differ) throw new Error("会话不存在");
  const decoder = new TextDecoder();
  return events.map((event) => decoder.decode(differ.encodeKey(event)));
};

/** 一次写入的结果：差分帧（base64），或拿不到原生模块的原因。 */
export type VtFrames =
  | { readonly kind: "frames"; readonly frames: readonly string[] }
  | { readonly kind: "unavailable"; readonly reason: string };

/** 往会话的差分器写一段 VT 文本（第一次调用时按 cols×rows 建），返回这次写入产生的帧。 */
export const vtFrames: BrowserCommand<
  [session: string, text: string, cols: number, rows: number],
  VtFrames
> = (_context, session, text, cols, rows) => {
  let differ = sessions.get(session);
  if (!differ) {
    const host = loadTerminalHost();
    if (host.kind !== "loaded") return { kind: "unavailable", reason: host.reason };
    differ = host.native.createScreenDiffer(cols, rows);
    // 与线上订阅一致要附加内容（SIGO-193）：帧带 OSC 8 链接区段、kitty 图片帧。
    differ.enableExtras();
    differ.setCell(10, 20);
    sessions.set(session, differ);
  }
  if (text) differ.write(new TextEncoder().encode(text));
  return {
    kind: "frames",
    frames: differ.frames().map((frame) => Buffer.from(frame).toString("base64")),
  };
};

/** 按顺序写多段 VT 文本，每段写完取一次帧：返回每段对应的帧（测试在浏览器里按自己的节奏回放）。 */
export const vtFramesBatch: BrowserCommand<
  [session: string, texts: readonly string[], cols: number, rows: number],
  VtFrames[]
> = (context, session, texts, cols, rows) =>
  texts.map((text) => vtFrames(context, session, text, cols, rows) as VtFrames);

/** 改会话的网格尺寸（像 PTY 改尺寸），返回之后的帧。 */
export const vtResize: BrowserCommand<[session: string, cols: number, rows: number], VtFrames> = (
  _context,
  session,
  cols,
  rows,
) => {
  const differ = sessions.get(session);
  if (!differ) return { kind: "unavailable", reason: "会话不存在" };
  differ.resize(cols, rows);
  return {
    kind: "frames",
    frames: differ.frames().map((frame) => Buffer.from(frame).toString("base64")),
  };
};

/** 结束会话（测试清理）。 */
export const vtClose: BrowserCommand<[session: string], void> = (_context, session) => {
  sessions.delete(session);
};

/** 选区手势（SIGO-192）：交给会话差分器那份 VT（与桌面 Host 同一套 libghostty-vt 手势），行是 Host 历史序号。 */
export const vtSelect: BrowserCommand<
  [session: string, event: TerminalSelectEvent],
  HostSelectResult | null
> = (_context, session, event) => {
  const differ = sessions.get(session);
  return differ?.select ? readSelectResult(differ.select(event)) : null;
};

/** 回看搜索（SIGO-192）：在会话差分器那份 VT 里搜。 */
export const vtSearch: BrowserCommand<
  [session: string, query: string, caseSensitive?: boolean],
  HostSearchResult | null
> = (_context, session, query, caseSensitive) => {
  const differ = sessions.get(session);
  const result = differ?.search?.(query, caseSensitive);
  return result == null ? null : readSearchResult(result);
};
