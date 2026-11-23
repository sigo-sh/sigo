// eslint-fixture-linter.mjs — 闸的红绿环（*-fixtures.mjs）共用的进程内 ESLint。
//
// 红绿环验的是「自定义规则接进真实配置后咬得动」：规则按**路径**判白名单 / 罩面 / baseline 额度，
// 所以必须用仓库真实的 eslint.config.mjs、真实路径。但被验的规则全是纯语法规则
// （tooling/eslint-rules 无一读类型信息，断言的 core 规则是 no-restricted-imports / -syntax），
// 用不着 TypeScript Program。故这里在真实配置之上追加一段覆盖：关掉 projectService、关掉所有
// 需要类型信息的规则。规则的 files 罩面与严重度仍出自主配置，接线照真。
//
// 为什么不再起 `npx eslint` 子进程、不再往工作树写临时文件：
//   - 每个子进程冷启动 + 为样本所在项目重建 TypeScript Program（单次 1–3 分钟、~3G），
//     五个红绿环累计 ~20 分钟，且 5G runner 里只能串行；
//   - 样本写进真实目录 = 只能串行 + 要挂信号清理 + 崩了留残留（被误 commit 的风险）。
// 现在：一个进程一个 ESLint 实例；造出来的样本走 `lintText(code, { filePath })`（虚拟路径，按路径
// 匹配的配置照样生效，不落盘）；真实文件走 `lintFiles`。
//
// fail-closed：样本被 ignore（罩面外 = 断言无意义）、解析失败（fatal）都直接抛，不读成「零命中」。
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import tseslint from "typescript-eslint";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** typescript-eslint 里需要类型信息的规则 → 全部 off。 */
function typedRulesOff() {
  const off = {};
  for (const [name, rule] of Object.entries(tseslint.plugin.rules ?? {})) {
    if (rule.meta?.docs?.requiresTypeChecking) off[`@typescript-eslint/${name}`] = "off";
  }
  return off;
}

const NO_TYPE_INFO = {
  languageOptions: {
    parserOptions: { projectService: false, project: false },
  },
  rules: typedRulesOff(),
};

/**
 * @typedef {{ ruleId: string | null, severity: 1 | 2, line: number, message: string }} FixtureMessage
 */

export class FixtureLinter {
  #eslint = new ESLint({ cwd: ROOT, overrideConfig: NO_TYPE_INFO });

  /**
   * 对一批目标跑 lint，返回 Map<绝对路径, messages[]>。
   * 目标：`{ file, code }` = 虚拟样本（不落盘）；`{ file }` 或字符串 = 磁盘上的真实文件。
   * @param {Array<string | { file: string, code?: string }>} targets
   * @returns {Promise<Map<string, FixtureMessage[]>>}
   */
  async lint(targets) {
    const byFile = new Map();
    for (const t of targets) {
      const { file, code } = typeof t === "string" ? { file: t } : t;
      const abs = path.resolve(ROOT, file);
      const results =
        code === undefined
          ? await this.#eslint.lintFiles([abs])
          : await this.#eslint.lintText(code, { filePath: abs, warnIgnored: true });
      for (const r of results) {
        const fatal = r.messages.find((m) => m.fatal);
        if (fatal) {
          throw new Error(
            `${path.relative(ROOT, r.filePath)} 被 ESLint 忽略或解析失败：${fatal.message}`,
          );
        }
        const ignored = r.messages.find((m) => m.ruleId === null && /ignore/i.test(m.message));
        if (ignored) {
          throw new Error(
            `${path.relative(ROOT, r.filePath)} 落在 ESLint ignore 里——样本不在罩面内，断言无意义：${ignored.message}`,
          );
        }
        byFile.set(
          path.normalize(r.filePath),
          r.messages.map((m) => ({
            ruleId: m.ruleId,
            severity: m.severity,
            line: m.line,
            message: m.message,
          })),
        );
      }
    }
    return byFile;
  }

  /** 该目标命中的 error 级 ruleId 集合（跨文件合并）。warn 不算：闸都是 error，降级即该红。 */
  async errorRuleIds(targets) {
    const ids = new Set();
    for (const messages of (await this.lint(targets)).values()) {
      for (const m of messages) if (m.ruleId && m.severity === 2) ids.add(m.ruleId);
    }
    return ids;
  }
}
