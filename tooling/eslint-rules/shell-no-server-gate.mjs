// shell-no-server-gate.mjs — web / mobile 壳的生产代码不吃 `@sigla/<pkg>/server`（ADR-0323 §5 落地注，SIG-111）。
//
// 背景：`/server` 是 Worker 消费的门（ADR-0083 D4），门后可以有 D1 / KV / SIWE 服务端校验等 Worker 实现。
// SIG-111 收窄包根时，壳的非渲染代码一度把要的值改从 `/server` 取，两个包合计 140+ 个壳文件，等于把胖包根
// 挪到了 `/server`，还把 Worker 实现拖进 mobile 的类型检查与 bundle。裁定：
//   - 渲染期派生走 `.` 门 hook；
//   - 壳的非渲染代码（boot 装配、事件回调里的纯函数、错误类）走 `/shell` 门（无 React、无 Worker 实现）；
//   - `/server` 只给 Worker 壳与其它 context 的 infrastructure。
//
// 罩面：`apps/web/src/**`、`apps/mobile/src/**` 的非测试文件（测试 / fixture 放行，测试摆设优先走 `/testing`）。
// apps/desktop 的 Electron main / 执行器是 node 运行时，合法消费 Worker 门，不罩。
//
// 为什么是本地插件而不是 `no-restricted-imports`：该 key 在本仓多块按路径覆写，新块必顶掉某份禁列；
// 独立 ruleId 还让捕获率红绿环（scripts/arch-rule-fixtures.mjs）能精确断言是哪条咬的。
import path from "node:path";
import { fileURLToPath } from "node:url";

const toPosix = (p) => p.split(path.sep).join("/");
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const SHELL_NO_SERVER_GATE_FILES = [
  "apps/web/src/**/*.{ts,tsx,mts,cts}",
  "apps/mobile/src/**/*.{ts,tsx,mts,cts}",
];

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|\.fixture\.[cm]?[jt]sx?$|\/__mocks__\//;
const SERVER_GATE = /^@sigla\/[^/]+\/server$/;

function exempt(filename) {
  const rel = toPosix(path.relative(REPO_ROOT, filename));
  return TEST_FILE.test(rel);
}

const noServerGate = {
  meta: {
    type: "problem",
    docs: { description: "web / mobile 壳生产代码禁 import `@sigla/<pkg>/server`（ADR-0323 §5）" },
    schema: [],
    messages: {
      serverGate:
        "壳生产代码不吃 `{{source}}`（ADR-0323 §5 落地注 SIG-111）：`/server` 只给 Worker 与其它 context 的 infrastructure。" +
        "渲染期要的派生改由 `.` 门 hook 返回已算好的值；boot 装配 / 事件回调里的纯函数 / 错误类改从该包 `/shell` 门取（没有就开门）。",
    },
  },
  create(context) {
    if (exempt(context.filename)) return {};
    const check = (node, source) => {
      if (
        source?.type === "Literal" &&
        typeof source.value === "string" &&
        SERVER_GATE.test(source.value)
      )
        context.report({ node, messageId: "serverGate", data: { source: source.value } });
    };
    return {
      ImportDeclaration: (node) => check(node, node.source),
      ExportNamedDeclaration: (node) => check(node, node.source),
      ExportAllDeclaration: (node) => check(node, node.source),
      ImportExpression: (node) => check(node, node.source),
    };
  },
};

export const shellNoServerGate = { rules: { "no-server-gate": noServerGate } };
