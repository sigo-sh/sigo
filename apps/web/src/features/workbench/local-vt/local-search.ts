// 本地 VT 上的终端搜索（ADR-0028，SIGO-287）：关键词交给解析 worker 里的 libghostty（含 SIGO-239 的区分大小写扩展）
// 搜屏幕与本地历史，视图照旧管当前项、高亮和滚到可见。
//
// 坐标：引擎给的是整屏坐标（0 是最旧的历史行），与视图行号（历史 0..长度-1 之后接屏幕行）同一套。新输出只把屏幕
// 顶行推进历史、不改已有行的序号，所以结果在之后几帧里仍然对得上；视图按输出合并重搜（200 ms）跟上改写。
// 程序开着同步输出时 SAB 落后于终端，结果标为待定，视图等画面跟上再搜。
import type { TerminalSearchOutcome, TerminalViewHost } from "@sigo/terminal-view";

import { LOCAL_SEARCH_LIMIT } from "./channel-protocol.ts";
import type { LocalMount } from "./local-channel.ts";
import type { ScreenModel } from "./screen-model.ts";

const PENDING: TerminalSearchOutcome = { total: 0, matches: [], status: "pending" };

export function localSearchHost(
  mount: Pick<LocalMount, "search">,
  model: () => ScreenModel | undefined,
): TerminalViewHost {
  return {
    searchAvailable: () => model() !== undefined,
    async search(query, options, signal) {
      const screen = model();
      // 空串是视图收尾时的清理请求：本地没有要释放的东西。
      if (!query || !screen) return null;
      const buffer = screen.screenStamp().buffer;
      const found = await mount.search(query, {
        caseSensitive: options?.caseSensitive ?? false,
        limit: LOCAL_SEARCH_LIMIT,
      });
      if (signal?.aborted) return null;
      if (found.held) return PENDING;
      screen.catchUp();
      // 解析 worker 重建后换了屏幕缓冲：坐标属于旧终端，等新画面再搜。
      if (screen.screenStamp().buffer !== buffer) return PENDING;
      return {
        total: found.total,
        matches: found.matches.map(({ start, end }) => ({
          start: { row: start.y, col: start.x },
          end: { row: end.y, col: end.x },
          rectangle: false,
        })),
      };
    },
  };
}
