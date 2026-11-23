// vi-mock-path.mjs — `vi.mock` / `vi.doMock` 的本地路径必须指向真实存在的模块。
//
// 指向不存在文件的 `vi.mock("../orderFeedbackText", …)` 不报错、也不生效：替身没挂上，测试走真实现，
// 断言靠偶然通过。typecheck 看不见（vi.mock 第一参只是字符串），review 才撞上（SIG-53 复盘）。
// 文件搬家 / 改名后最容易出现，合并别人分支时尤甚。
//
// 罩：相对路径（`./` `../`）与 `@/`（离文件最近的 package.json 所在目录下的 `src/`，web / ops 的 tsconfig paths）。
// 包名说明符（`@sigla/perps`、`react-native`）归模块解析，不在本规则内。
// 解析口径同 vite / metro：补扩展名、`.js` 写法对 `.ts` 源、RN 平台后缀、目录 index；`?query` 去掉再查。
import fs from "node:fs";
import path from "node:path";

const MOCK_METHODS = new Set(["mock", "doMock"]);
const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const PLATFORMS = ["", ".ios", ".android", ".native", ".web"];
/** TS ESM 写法：源码里写 `.js`，磁盘上是 `.ts`。 */
const JS_TO_TS = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };

/** `vi.mock` 第一参里的静态说明符；动态拼的返回 null。 */
function mockedSpecifier(argument) {
  if (!argument) return null;
  if (argument.type === "Literal" && typeof argument.value === "string") return argument.value;
  if (argument.type === "TemplateLiteral" && argument.expressions.length === 0)
    return argument.quasis[0]?.value.cooked ?? null;
  if (argument.type === "ImportExpression") return mockedSpecifier(argument.source);
  return null;
}

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/** 不带扩展名的基路径能否落到某个文件（补扩展名 + 平台后缀）。 */
function resolvesBare(base) {
  return PLATFORMS.some((platform) => EXTENSIONS.some((ext) => isFile(base + platform + ext)));
}

/** 绝对路径（不含 query）是否能解析到模块。 */
export function resolvesModule(target) {
  if (isFile(target)) return true;
  const ext = path.extname(target);
  if (JS_TO_TS[ext]) {
    const stem = target.slice(0, -ext.length);
    if (JS_TO_TS[ext].some((tsExt) => isFile(stem + tsExt))) return true;
  }
  return resolvesBare(target) || resolvesBare(path.join(target, "index"));
}

const pkgDirCache = new Map();

/** 离文件最近的 package.json 所在目录。 */
function packageDir(dir) {
  if (pkgDirCache.has(dir)) return pkgDirCache.get(dir);
  const parent = path.dirname(dir);
  const found = fs.existsSync(path.join(dir, "package.json"))
    ? dir
    : parent === dir
      ? null
      : packageDir(parent);
  pkgDirCache.set(dir, found);
  return found;
}

/** 说明符 → 绝对路径；不归本规则管的返回 null。 */
export function targetOf(specifier, filename) {
  const bare = specifier.split("?")[0];
  const dir = path.dirname(filename);
  if (bare.startsWith("./") || bare.startsWith("../")) return path.resolve(dir, bare);
  if (bare.startsWith("@/")) {
    const pkg = packageDir(dir);
    return pkg ? path.join(pkg, "src", bare.slice(2)) : null;
  }
  return null;
}

const resolvable = {
  meta: {
    type: "problem",
    docs: { description: "vi.mock / vi.doMock 的本地路径必须指向真实存在的模块" },
    schema: [],
    messages: {
      missing:
        '`vi.{{method}}("{{specifier}}")` 指向的模块不存在：替身挂不上，测试实际走真实现。' +
        "改成被测代码现在 import 的那条路径（文件搬家 / 改名后常见）；模块已删就删掉这条 mock。",
    },
  },
  create(context) {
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
        )
          return;
        const specifier = mockedSpecifier(node.arguments[0]);
        if (specifier === null) return;
        const target = targetOf(specifier, context.filename);
        if (target === null || resolvesModule(target)) return;
        context.report({
          node: node.arguments[0],
          messageId: "missing",
          data: { method: callee.property.name, specifier },
        });
      },
    };
  },
};

export const viMockPath = {
  meta: { name: "vi-mock-path" },
  rules: { resolvable },
};
