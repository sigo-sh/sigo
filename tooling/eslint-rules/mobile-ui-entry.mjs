// mobile-ui-entry.mjs — apps/mobile 的 `src/ui` 只准从入口进（ADR-0185 决策 2，SIGLA-1590，父票 SIGLA-1582）。
//
// `src/ui` 按五层目录（foundation / primitives / patterns / trading / infra）每组件一个文件夹组织，
// 组件住哪一层哪个文件是 ui 自己的内部结构。消费方知道了路径，挪一次目录就是一次全仓 codemod
// （SIGLA-1589 的目录重组 + 本票的 136 文件收口就是这笔账）。同铁律 1「跨 context 走包根」。
//
// 三道公开门，其余一律 error，**零白名单、不设基线**：
//   · `…/ui`（= `src/ui/index.ts`）——全部消费方
//   · `…/ui/testing`（= `src/ui/testing.ts`）——测试替身 / 取值器，**只准测试文件**（`*.test.*` / `*.spec.*` / `__mocks__/`）
//   · `…/ui/gallery`（= `src/ui/gallery.ts`）——组件 Gallery 故事注册表（ADR-0185 决策 7，SIGLA-1592），
//     **只准 `src/screens/dev/ui-gallery/` 与测试文件**：注册表只该沿 Gallery 屏的 testnet 动态 import 进包，
//     别处静态引它就把全部故事打进 mainnet 产物
// `src/ui/` 内部互引走相对深路径，不受本闸约束（入口在内部 re-import 自己会成环）。
//
// 射程：静态 import / export-from / 动态 `import()` / `require()` / `import x = require()` / 类型位 `import("…")`。
// 只认相对路径：apps/mobile 当前无 tsconfig paths / babel 别名，日后引入别名须同步扩本闸。
// 刻意放行 vitest 的模块寻址 API（`vi.mock` / `vi.doMock` / `vi.unmock` / `vi.importActual` / `vi.importMock`）
// 的路径实参：它们按模块身份打桩，**替身某一个内部模块而入口其余部分保持真身**正需要内部路径——
// 改成 mock 入口会把整个 ui 一起替掉。那是测试对模块图的手术，不是「消费 ui」。
import path from "node:path";

const ADR = "ADR-0185";

const MOBILE_MARKER = `${path.sep}apps${path.sep}mobile${path.sep}`;
const GALLERY_SCREENS = `${path.sep}src${path.sep}screens${path.sep}dev${path.sep}ui-gallery${path.sep}`;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const VI_MODULE_APIS = new Set([
  "mock",
  "doMock",
  "unmock",
  "doUnmock",
  "importActual",
  "importMock",
]);

/** 文件所在 apps/mobile 的 `src/ui` 绝对路径；不在 apps/mobile 内返回 null。 */
function uiDirOf(filename) {
  const i = filename.lastIndexOf(MOBILE_MARKER);
  if (i < 0) return null;
  return path.join(filename.slice(0, i + MOBILE_MARKER.length), "src", "ui");
}

/** 把源码里的 specifier 归类：null = 与 ui 无关 / 合法；否则返回违规种类。 */
function classify(filename, uiDir, spec) {
  if (typeof spec !== "string" || !spec.startsWith(".")) return null;
  const abs = path.resolve(path.dirname(filename), spec).replace(/\.[cm]?[jt]sx?$/, "");
  if (abs === uiDir) return null;
  if (!abs.startsWith(uiDir + path.sep)) return null;
  const rel = path.relative(uiDir, abs).split(path.sep).join("/");
  if (rel === "index") return null;
  const isTest = TEST_FILE.test(filename) || filename.includes(`${path.sep}__mocks__${path.sep}`);
  if (rel === "testing") return isTest ? null : "testingInSource";
  if (rel === "gallery") {
    const isGalleryScreen = filename.startsWith(path.join(uiDir, "..", "..") + GALLERY_SCREENS);
    return isTest || isGalleryScreen ? null : "galleryOutsideDev";
  }
  return "deep";
}

const noDeepUiImport = {
  meta: {
    type: "problem",
    docs: {
      description:
        "apps/mobile 的 src/ui 之外禁止深 import ui 内部文件，只准走 `…/ui` 入口（测试件走 `…/ui/testing`）",
    },
    schema: [],
    messages: {
      deep: `apps/mobile 禁深 import \`{{spec}}\`（${ADR} 决策 2，零白名单）：组件住 ui 的哪一层哪个文件是 ui 的内部结构，消费方只认入口——改成 \`import { … } from "<…>/ui"\`。入口缺这个导出就去 apps/mobile/src/ui/index.ts 对应层的分节补一行（类型导出同理）；测试替身 / 取值器补进 src/ui/testing.ts。测试里要替身某个内部模块用 \`vi.mock("<内部路径>")\`（本闸放行 vi.* 的模块寻址实参）。`,
      galleryOutsideDev: `\`{{spec}}\` 是 ui 的 Gallery 门，只准 \`src/screens/dev/ui-gallery/\` 与测试文件引用（${ADR} 决策 7）：故事注册表要靠 Gallery 屏 testnet 分支的动态 import 才能被 mainnet 产物剔除，别处一引就整份进包。要组件本身从 \`<…>/ui\` 入口拿。`,
      testingInSource: `\`{{spec}}\` 是 ui 的测试件入口，只准 \`*.test.*\` / \`*.spec.*\` / \`__mocks__/\` 引用（${ADR} 决策 2）：业务源码引它会把测试替身打进生产 bundle。改从 \`<…>/ui\` 入口拿真件。`,
    },
  },
  create(context) {
    const filename = context.filename;
    const uiDir = uiDirOf(filename);
    if (uiDir === null || filename.startsWith(uiDir + path.sep)) return {};

    const check = (node, spec) => {
      const kind = classify(filename, uiDir, spec);
      if (kind !== null) context.report({ node, messageId: kind, data: { spec } });
    };
    const checkLiteral = (lit) => {
      if (lit?.type === "Literal") check(lit, lit.value);
      else if (lit?.type === "TemplateLiteral" && lit.expressions.length === 0)
        check(lit, lit.quasis[0].value.cooked);
    };
    /**
     * `vi.importActual<typeof import("…")>("…")` 的类型实参也属于模块寻址，一并放行——只认**类型实参位**：
     * 同一调用的工厂体里写 `null as typeof import("…/ui/…")` 不算寻址，照常报。
     */
    const isViModuleApiCall = (call) => {
      const c = call.callee;
      return (
        c.type === "MemberExpression" &&
        c.object.type === "Identifier" &&
        c.object.name === "vi" &&
        c.property.type === "Identifier" &&
        VI_MODULE_APIS.has(c.property.name)
      );
    };
    const inViTypeArguments = (node) => {
      for (let child = node, p = node.parent; p; child = p, p = p.parent) {
        if (p.type === "CallExpression")
          return (p.typeArguments ?? p.typeParameters) === child && isViModuleApiCall(p);
        if (p.type === "Program" || p.type.endsWith("Statement") || p.type.endsWith("Declaration"))
          return false;
      }
      return false;
    };

    return {
      ImportDeclaration: (node) => checkLiteral(node.source),
      ExportNamedDeclaration: (node) => node.source && checkLiteral(node.source),
      ExportAllDeclaration: (node) => checkLiteral(node.source),
      ImportExpression: (node) => checkLiteral(node.source),
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "require")
          checkLiteral(node.arguments[0]);
      },
      // `import x = require("…")`（TS CommonJS 互操作写法）
      TSImportEqualsDeclaration(node) {
        if (node.moduleReference.type === "TSExternalModuleReference")
          checkLiteral(node.moduleReference.expression);
      },
      TSImportType(node) {
        if (inViTypeArguments(node)) return;
        // typescript-eslint v8：`argument` 是 TSLiteralType 包着 Literal
        checkLiteral(
          node.argument?.type === "TSLiteralType" ? node.argument.literal : node.argument,
        );
      },
    };
  },
};

// ── ui 不依赖业务包（ADR-0331 §5，SIG-152）─────────────────────────────────────────────
// `apps/mobile/src/ui/**` 是按 props 渲染的原语库（对称 web `@sigla/uikit`）：读业务类型 / 数据的件归 `screens/<域>/`。
// 只放行两个「无领域不变量」的底座：`@sigla/design-tokens`（词表 / 刻度）与 `@sigla/shared-kernel`（HL SDK / Money / 地址）。
// 其余 `@sigla/*`（context 包与 trade-settings / asset-branding 这类业务包）一律 error。
// 独立插件 ruleId，不进 `no-restricted-imports`：那个 key 在 12b / 各单门块间逐块整体覆写，塞进去得跟每块重列。
const UI_ALLOWED_SIGLA = new Set(["@sigla/design-tokens", "@sigla/shared-kernel"]);

/** `@sigla/<pkg>[/sub]` 的包名部分；不是 `@sigla/` 说明符返回 null。 */
function siglaPackageOf(spec) {
  if (typeof spec !== "string" || !spec.startsWith("@sigla/")) return null;
  return spec.split("/").slice(0, 2).join("/");
}

const noContextImportInUi = {
  meta: {
    type: "problem",
    docs: {
      description:
        "apps/mobile 的 src/ui/** 禁 import `@sigla/*` 业务包，只放行 design-tokens 与 shared-kernel",
    },
    schema: [],
    messages: {
      context: `\`src/ui\` 禁 import \`{{spec}}\`（ADR-0331 §5，零白名单）：ui 只留按 props 渲染的原语，不认业务 context / 业务包。读业务类型或数据的件搬到 \`src/screens/<域>/components/\`；要的只是类型就在 ui 里声明结构类型，或经 \`src/platform/\` 中转。只放行 \`@sigla/design-tokens\` 与 \`@sigla/shared-kernel\`。`,
    },
  },
  create(context) {
    const filename = context.filename;
    const uiDir = uiDirOf(filename);
    if (uiDir === null || !filename.startsWith(uiDir + path.sep)) return {};
    const isTest = TEST_FILE.test(filename);

    const check = (node, spec) => {
      const pkg = siglaPackageOf(spec);
      if (pkg !== null && !UI_ALLOWED_SIGLA.has(pkg))
        context.report({ node, messageId: "context", data: { spec } });
    };
    const checkLiteral = (lit) => {
      if (lit?.type === "Literal") check(lit, lit.value);
      else if (lit?.type === "TemplateLiteral" && lit.expressions.length === 0)
        check(lit, lit.quasis[0].value.cooked);
    };
    return {
      ImportDeclaration: (node) => checkLiteral(node.source),
      ExportNamedDeclaration: (node) => node.source && checkLiteral(node.source),
      ExportAllDeclaration: (node) => checkLiteral(node.source),
      ImportExpression: (node) => checkLiteral(node.source),
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "require")
          checkLiteral(node.arguments[0]);
      },
      TSImportEqualsDeclaration(node) {
        if (node.moduleReference.type === "TSExternalModuleReference")
          checkLiteral(node.moduleReference.expression);
      },
      // 测试里 `importOriginal<typeof import("…")>()` 是模块寻址（同 vi.mock），不算消费
      TSImportType(node) {
        if (isTest) return;
        checkLiteral(
          node.argument?.type === "TSLiteralType" ? node.argument.literal : node.argument,
        );
      },
    };
  },
};

export const mobileUiEntry = {
  rules: {
    "no-deep-ui-import": noDeepUiImport,
    "no-context-import-in-ui": noContextImportInUi,
  },
};
