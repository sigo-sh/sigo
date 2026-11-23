// shell-context-root-mock.mjs — 壳测试禁 mock context 包根与 `/shell` 门（ADR-0323 §5，SIG-104 / SIG-114）。
//
// `vi.mock("@sigla/perps")` 把整个包根换成手搓替身：替身跟着包根导出名长，包根就收不窄（ADR-0323 背景 7：
// 落地时 `apps/` 下 288 个测试文件这么写）。改法是经 context 的 `/testing` 门拿 fake runtime、绑到 registry
// （`bindRuntime(<slot>, createTest…Runtime())`），壳测试只摆输入，不替换模块。
// `/shell` 门同理（SIG-114 扩罩）：门后是壳非渲染代码要的纯函数 / 常量 / 错误类，测试用真实现摆输入，
// 替身会让测试与真实判据脱钩，也让 `/shell` 收不窄。
//
// 罩面：`apps/**` 全部 TS 源（不只 `*.test.*`）——`vi.mock` 只在测试运行期生效，测试 helper（`*.fixture.tsx`、
// `klineChartTestMarket.ts` 之类）里写的同样是壳测试的 mock，按文件名切会漏。
// 命中：`vi.mock(...)` / `vi.doMock(...)` 第一参是 context 包根或其 `/shell` 门字面量（字符串 / 无插值模板 /
// `import("…")`）。`/testing` / `/server` 等其它子门、非 context 包（`@sigla/shared-kernel`）不咬。
//
// 无 baseline（SIG-114 收口删除）。确实只能 mock 的个案进 {@link SHELL_MOCK_EXEMPTIONS}，逐条写理由；
// 条目不再命中即过期，由 scripts/arch-root-gate.mjs 对账（规则自己看不到别的文件）。
//
// 为什么是本地插件而不是 ADR 写的 `no-restricted-syntax`：该 key 在本仓已被多处覆写（flat config 同 key 后者
// 整体替换前者），且要按文件豁免个案，选择器表达不了。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const toPosix = (p) => p.split(path.sep).join("/");

/** 仓库根由本文件位置推出，不用 `context.cwd`（turbo 逐包跑 lint，cwd 是 `apps/web` 之类）。 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** 被咬的子门：context 包根之外，只有壳非渲染代码的 `/shell` 门（ADR-0341 决定 1）。 */
const GUARDED_SUBPATHS = ["/shell"];

/**
 * 豁免白名单：`{ "<仓库相对路径>": [{ specifier, reason }] }`。裁定过的长期例外，必须逐条写理由；
 * 每个说明符（包根 / `/shell` 门）全仓 cap = SHELL_MOCK_EXEMPTION_CAP。过期 / 超 cap / 缺理由由
 * scripts/arch-root-gate.mjs 对账。
 */
export const SHELL_MOCK_EXEMPTIONS = {};
export const SHELL_MOCK_EXEMPTION_CAP = 5;

/** `contexts/*` 各包 `package.json` 的 `name`：context 包根的全集，随目录增删自动跟上。 */
export function contextPackageNames(repoRoot = REPO_ROOT) {
  const dir = path.join(repoRoot, "contexts");
  if (!fs.existsSync(dir)) return [];
  const names = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = path.join(dir, entry.name, "package.json");
    if (!fs.existsSync(manifest)) continue;
    const { name } = JSON.parse(fs.readFileSync(manifest, "utf8"));
    if (typeof name === "string") names.push(name);
  }
  return names.sort();
}

const MOCK_METHODS = new Set(["mock", "doMock"]);

/** `vi.mock` 第一参里的模块说明符；不是静态字面量返回 null（动态拼的说明符不在本闸守备内）。 */
function mockedSpecifier(argument) {
  if (!argument) return null;
  if (argument.type === "Literal" && typeof argument.value === "string") return argument.value;
  if (argument.type === "TemplateLiteral" && argument.expressions.length === 0) {
    return argument.quasis[0]?.value.cooked ?? null;
  }
  if (argument.type === "ImportExpression") return mockedSpecifier(argument.source);
  return null;
}

const contextsCache = new Map();

/** 修法文案。导出供 scripts/arch-root-gate.mjs 复用（两份必漂）。 */
export const SHELL_MOCK_FIX_GUIDE =
  "修法：从该 context 的 `/testing` 门取 fake runtime，在测试里 `bindRuntime(<slot>, createTest…Runtime(...))` 绑到 " +
  "registry，只摆输入不替换模块；`/shell` 门后的纯函数 / 常量 / 错误类直接用真实现、摆真输入；" +
  "壳要的派生值改由 headless controller / 读模型 hook 返回。确属例外的进 tooling/eslint-rules/" +
  "shell-context-root-mock.mjs 的 SHELL_MOCK_EXEMPTIONS（逐条理由）。裁定见 " +
  "docs/adr/0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md §5、" +
  "docs/adr/0341-root-gate-landing-shell-gate-mock-plugin-and-signer-agent-address.md。";

/** 说明符是否被咬：context 包根，或其 `/shell` 门。 */
export function isGuardedSpecifier(specifier, contexts) {
  if (contexts.has(specifier)) return true;
  return GUARDED_SUBPATHS.some(
    (sub) => specifier.endsWith(sub) && contexts.has(specifier.slice(0, -sub.length)),
  );
}

const noContextRootMock = {
  meta: {
    type: "problem",
    docs: { description: "壳测试禁 vi.mock context 包根与 /shell 门（ADR-0323 §5）" },
    schema: [
      {
        type: "object",
        properties: {
          // 显式 context 包名单（红绿环用）；缺省读仓库 `contexts/*/package.json`。
          contexts: { type: "array", items: { type: "string" } },
          // "off" = 不读豁免、报出全部命中（arch-root-gate 拿全量真值对账豁免用）。
          exemptions: { type: "string", enum: ["off"] },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      rootMock: `禁 \`vi.{{method}}("{{specifier}}")\`：壳测试不得 mock context 包根 / \`/shell\` 门（ADR-0323 §5）。${SHELL_MOCK_FIX_GUIDE}`,
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const contextsKey = options.contexts ? options.contexts.join(",") : REPO_ROOT;
    if (!contextsCache.has(contextsKey)) {
      contextsCache.set(contextsKey, new Set(options.contexts ?? contextPackageNames()));
    }
    const contexts = contextsCache.get(contextsKey);

    const rel = toPosix(path.relative(REPO_ROOT, context.filename));
    const allowed =
      options.exemptions === "off"
        ? []
        : (SHELL_MOCK_EXEMPTIONS[rel] ?? []).map((entry) => entry.specifier);

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type !== "MemberExpression" ||
          callee.computed ||
          callee.object.type !== "Identifier" ||
          callee.object.name !== "vi" ||
          callee.property.type !== "Identifier" ||
          !MOCK_METHODS.has(callee.property.name)
        ) {
          return;
        }
        const specifier = mockedSpecifier(node.arguments[0]);
        if (specifier === null || !isGuardedSpecifier(specifier, contexts)) return;
        if (allowed.includes(specifier)) return;
        context.report({
          node: node.arguments[0],
          messageId: "rootMock",
          data: { method: callee.property.name, specifier },
        });
      },
    };
  },
};

export const shellContextRootMock = {
  meta: { name: "shell-context-root-mock" },
  rules: { "no-context-root-mock": noContextRootMock },
};
