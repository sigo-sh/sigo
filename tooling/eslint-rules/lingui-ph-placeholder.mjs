// Lingui 具名占位一律走 `ph()`（替代 lingui-placeholder.mjs 的 FileContext monkeypatch）。
//
// 写法：`msg({ message: \`Deposit ${{ chain }}\` })` → `msg({ message: \`Deposit ${ph({ chain })}\` })`。
// 两种写法经 @lingui/babel-plugin-lingui-macro 编译后逐字节相同（message id / 占位名 / values 都不变，
// 见 docs/spikes/2026-11-17-oxlint-migration/FINDINGS.md），catalog 零影响；但 `ph()` 的签名返回 `string`，
// `restrict-template-expressions` / `no-base-to-string` 在类型层面就不再误报，不用再从 linter 内部吞报告——
// 那个钩子只在 ESLint 里有，oxlint / tsgolint 没有。
//
// 本规则是纯语法规则（不读类型信息），ESLint 与 oxlint JS 插件都能跑。只认「单键、键为 identifier」的对象占位
// （Lingui macro 真会抽走的那种）；多键 / 变量对象 / 非 Lingui 模板不归本规则，交给上面两条 type-aware 规则照报。
// autofix 包 `ph(…)` 并按需补 `import { ph } from "@lingui/core/macro"`（`@lingui/react/macro` 不导出 ph）。

import { isLinguiObjectPlaceholder } from "./lingui-placeholder.mjs";

const CORE_MACRO = "@lingui/core/macro";

function findVariable(scope, name) {
  for (let current = scope; current; current = current.upper) {
    const found = current.set?.get(name);
    if (found) return found;
  }
  return null;
}

/** 文件里已有的 `ph` 调用名：命名导入（含别名）→ 本地名；namespace 导入 → `ns.ph`。 */
function existingPhCallee(program) {
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration" || statement.source.value !== CORE_MACRO) continue;
    if (statement.importKind === "type") continue;
    for (const specifier of statement.specifiers) {
      if (
        specifier.type === "ImportSpecifier" &&
        specifier.importKind !== "type" &&
        specifier.imported?.type === "Identifier" &&
        specifier.imported.name === "ph"
      ) {
        return specifier.local.name;
      }
      if (specifier.type === "ImportNamespaceSpecifier") return `${specifier.local.name}.ph`;
    }
  }
  return null;
}

/** 补 import 的 fix：优先挂到已有的 core/macro 命名导入上，否则在最后一条 import 后新起一行。 */
function importFix(fixer, program, sourceCode) {
  const imports = program.body.filter((statement) => statement.type === "ImportDeclaration");
  const core = imports.find(
    (statement) =>
      statement.source.value === CORE_MACRO &&
      statement.importKind !== "type" &&
      statement.specifiers.length > 0 &&
      statement.specifiers.every((specifier) => specifier.type === "ImportSpecifier"),
  );
  if (core) {
    const last = core.specifiers.at(-1);
    return fixer.insertTextAfter(last, ", ph");
  }
  const line = `import { ph } from "${CORE_MACRO}";`;
  const lastImport = imports.at(-1);
  if (lastImport) return fixer.insertTextAfter(lastImport, `\n${line}`);
  return fixer.insertTextBefore(sourceCode.ast.body[0] ?? sourceCode.ast, `${line}\n`);
}

const preferPh = {
  meta: {
    type: "problem",
    fixable: "code",
    docs: {
      description: "Lingui message 里的具名占位写成 ph({ name })，不写裸对象 ${{ name }}",
    },
    messages: {
      preferPh:
        'Lingui 具名占位改写成 `${ph({ {{key}} })}`（import { ph } from "@lingui/core/macro"）。模板里直接插对象字面量编译结果相同，但类型是对象，会让 restrict-template-expressions / no-base-to-string 误报；ph() 返回 string。',
    },
    schema: [],
  },
  create(context) {
    const sourceCode = context.sourceCode;
    const program = sourceCode.ast;
    const callee = existingPhCallee(program);
    // 补 import 只挂在本文件第一条可修的报告上：各条报告若都带同一处 import 插入，fix 区间重叠，
    // linter 一轮只会应用其中一条。这样一轮就能修完全部占位。
    let importPlanned = callee != null;
    return {
      "TemplateLiteral > ObjectExpression"(node) {
        if (!isLinguiObjectPlaceholder(node, context)) return;
        const key = node.properties[0].key.name;
        // 本地另有非 Lingui 的 `ph` 绑定时不自动修，免得改出语义不同的调用。
        const shadowed = !callee && findVariable(sourceCode.getScope(node), "ph") != null;
        const withImport = !shadowed && !importPlanned;
        if (withImport) importPlanned = true;
        context.report({
          node,
          messageId: "preferPh",
          data: { key },
          fix: shadowed
            ? null
            : (fixer) => {
                const fixes = [
                  fixer.insertTextBefore(node, `${callee ?? "ph"}(`),
                  fixer.insertTextAfter(node, ")"),
                ];
                if (withImport) fixes.push(importFix(fixer, program, sourceCode));
                return fixes;
              },
        });
      },
    };
  },
};

export const linguiPhPlaceholder = {
  meta: { name: "lingui-ph-placeholder" },
  rules: { "prefer-ph": preferPh },
};
