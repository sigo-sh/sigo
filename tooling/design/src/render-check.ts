import type { DesignCheck } from "./check.ts";
import { RenderError, boardLoader, renderBoard } from "./render.ts";
import { FIXED_THEME, renderStates } from "./shots.ts";

/**
 * 每张画板的每个应渲染状态都能在本地展开：脚本能跑、`renderVals()` 返回对象、`<dc-import>`
 * 找得到、模板洞的首段在作用域里。只展开模板不开浏览器，整库一次不到一秒，所以是 error。
 */
export const boardsRender: DesignCheck = {
  name: "render",
  run: ({ root, boards, manifest }) => {
    const problems: string[] = [];
    const load = boardLoader(root);
    for (const board of boards) {
      const missing = new Set<string>();
      for (const shot of renderStates(board, manifest?.entries ?? [])) {
        const state =
          shot.theme === FIXED_THEME ? shot.state : { ...shot.state, theme: shot.theme };
        try {
          for (const name of renderBoard(load, board.name, state).missing) missing.add(name);
        } catch (error) {
          if (!(error instanceof RenderError)) throw error;
          problems.push(`${board.file}（${shot.file}）渲染失败：${error.message}`);
          break;
        }
      }
      if (missing.size > 0) {
        problems.push(
          `${board.file} 的模板引用了作用域里没有的名字：${[...missing].join("、")}；检查拼写，或在 renderVals() 里返回它`,
        );
      }
    }
    return problems;
  },
};
