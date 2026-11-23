#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";

const REPO_ROOT = join(import.meta.dirname, "..");
const SCOPES = ["apps/web/src/", "apps/mobile/src/", "apps/mobile/app/"];
const VISIBLE_PROPS = new Set([
  "accessibilityLabel",
  "aria-label",
  "description",
  "emptyText",
  "label",
  "note",
  "placeholder",
  "text",
  "title",
]);
const LINGUI_ELEMENTS = new Set(["Trans", "Plural", "Select", "SelectOrdinal"]);
const VISIBLE_CALLS = new Set(["notify", "setError", "toast", "toast.error", "toast.success"]);
// 末项 https URL：示例地址（如自定义端点 Base URL 的 placeholder）不随语言变化，不进 catalog（SIGLA-1996）。
const NON_TRANSLATABLE =
  /^(?:[\d\s.,:+%×/≈~—·•#()$+\-−→▲▼|▾¢]+|\$\d+k|\d+x|[%$] \([A-Z]+\)|x|0x(?:\.\.\.|…)|pUSD|[A-Z][A-Z0-9.-]{1,9}|(?:[A-Z][A-Z0-9.-]*)(?:\s*[·/]\s*[A-Z][A-Z0-9.-]*)+|Arbitrum|MAX:|Pro|Size Skew|30d|Sigla|Esc|⌘K|[↑↓↵↗]|https:\/\/\S+)$/;

/** ADR-0099 卡面豁免清单：两壳各一个**卡面**文件，卡外控件不在内。 */
const SHARE_CARD_FACES = new Set([
  "apps/web/src/account/components/account-activity/performance-share/PerformanceShareCard.tsx",
  "apps/mobile/src/screens/trade/positions/share/PositionShareCard.tsx",
]);

function sourceFiles() {
  return (
    execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "--", "*.ts", "*.tsx"],
      { cwd: REPO_ROOT, encoding: "utf8" },
    )
      .trim()
      .split("\n")
      // `git ls-files --cached` 仍会列出工作区中已删除、尚未 staged 的文件；本地闸应扫描当前文件系统。
      .filter((file) => existsSync(join(REPO_ROOT, file)))
      .filter((file) => SCOPES.some((scope) => file.startsWith(scope)))
      .filter((file) => !/\.(?:test|stories)\.tsx?$/.test(file))
      // Boot Fallback 必须在 catalog 加载前渲染，该文件头注明确禁止 i18n 依赖（硬约束 1）。
      .filter((file) => file !== "apps/web/src/platform/shell/BootFallback.tsx")
      // Root Error Fallback 同理：expo-router ErrorBoundary 契约兜的是 RootLayout（含 provider 树）
      // 渲染期抛出，抛出点可能早于 Lingui provider 挂载（SIGLA-713），此时 useLingui 不存在。
      .filter((file) => file !== "apps/mobile/src/platform/errors/RootErrorFallback.tsx")
      // 密钥金库 dev-only 自检页（SIGLA-1479）：无 UI 入口、只经深链 `sigla://dev/key-vault` 打开，
      // 自检套件只进 Debug 包——读者是开发者 / agent-device，不是用户，文案恒定英文、不进 catalog。
      // 豁免只罩这一个文件；别扩成 `screens/dev/**`，新增 dev 页要各自说清理由。
      .filter((file) => file !== "apps/mobile/src/screens/dev/KeyVaultSelfTestScreen.tsx")
      // mobile 组件 Gallery（ADR-0185 决策 7）：`*.gallery.tsx` 是 web `*.stories.tsx` 的同类，
      // 连同其两张壳屏只进 testnet 构建（mainnet 常量折叠剔除），读者是设计师 / 开发者，
      // demo 文案恒定英文、不进 catalog。Preferences 里的入口行是普通应用 UI，照常受本闸约束。
      .filter((file) => !/\.gallery\.tsx$/.test(file))
      .filter((file) => !file.startsWith("apps/mobile/src/screens/dev/ui-gallery/"))
      // 分享卡**卡面**是对外发布物、不是应用 UI：读者是站外时间线上的陌生人，故恒定英文、
      // 串不进 catalog（ADR-0099 决策 2——ADR-0095「谁渲染归谁的壳」的刻意例外面，判据换成
      // 「谁**阅读**」）。豁免**只罩两壳各自的卡面文件**：围绕它们的弹窗/sheet 控件
      //（`PerformanceShareDialog` / `PositionShareSheet` 及其按钮、反馈）是普通应用 UI，
      // 照常受本闸约束——边界画在「卡内 / 卡外」，别扩大。
      .filter((file) => !SHARE_CARD_FACES.has(file))
  );
}

function elementName(openingElement) {
  const name = openingElement.tagName;
  return ts.isIdentifier(name) ? name.text : "";
}

function isInsideLingui(node) {
  let current = node.parent;
  while (current) {
    if (ts.isJsxElement(current) && LINGUI_ELEMENTS.has(elementName(current.openingElement))) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

function isInsideReactFunction(node) {
  let current = node.parent;
  while (current) {
    if (ts.isFunctionDeclaration(current) && current.name) {
      if (/^(?:[A-Z]|use[A-Z])/.test(current.name.text)) return true;
    }
    if (
      (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) &&
      ts.isVariableDeclaration(current.parent) &&
      ts.isIdentifier(current.parent.name)
    ) {
      if (/^(?:[A-Z]|use[A-Z])/.test(current.parent.name.text)) return true;
    }
    current = current.parent;
  }
  return false;
}

function normalized(value) {
  return value.replace(/\s+/g, " ").trim();
}

function isCopy(value) {
  const text = normalized(value);
  return text.length > 0 && !NON_TRANSLATABLE.test(text);
}

function visibleLiterals(node, found) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    if (isCopy(node.text)) found.push(node);
    return;
  }
  if (ts.isConditionalExpression(node)) {
    visibleLiterals(node.whenTrue, found);
    visibleLiterals(node.whenFalse, found);
    return;
  }
  if (ts.isParenthesizedExpression(node)) {
    visibleLiterals(node.expression, found);
    return;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    visibleLiterals(node.left, found);
    visibleLiterals(node.right, found);
  }
}

function scan(file, content = readFileSync(join(REPO_ROOT, file), "utf8")) {
  const source = ts.createSourceFile(
    file,
    content,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const offenders = [];
  const report = (node, value) => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    offenders.push({ file, line: line + 1, column: character + 1, value: normalized(value) });
  };

  function visit(node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(source);
      if (VISIBLE_CALLS.has(callee)) {
        const literals = [];
        // `notify(message, severity)` 第二参是 FeedbackSeverity 机器枚举（同一值穿全部 locale），
        // 不是用户可见文案——只扫第一个实参（apps/mobile/src/platform/feedback/feedback.tsx，SIGLA-623）。
        const copyArgs = callee === "notify" ? node.arguments.slice(0, 1) : node.arguments;
        for (const argument of copyArgs) visibleLiterals(argument, literals);
        for (const literal of literals) report(literal, literal.text);
        for (const argument of node.arguments) {
          if (/^(?:err|error|e)\.message$/.test(argument.getText(source))) {
            report(argument, `${argument.getText(source)}（上游原文不得直接展示）`);
          }
        }
      }
      // `i18n._("copy")` 会被 Lingui 当 explicit ID；source-text-as-id 必须传带 message/comment 的 descriptor。
      if (callee.endsWith("._") && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        report(node.arguments[0], node.arguments[0].text);
      }
    }

    if (
      ts.isTaggedTemplateExpression(node) &&
      ["t", "msg"].includes(node.tag.getText(source)) &&
      ts.isTemplateExpression(node.template) &&
      isInsideReactFunction(node)
    ) {
      report(
        node,
        `${node.tag.getText(source)}\`…\${…}…\`（React Compiler 不支持带插值的 tagged template）`,
      );
    }

    if (ts.isJsxText(node) && !isInsideLingui(node) && isCopy(node.text)) report(node, node.text);

    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      !ts.isJsxAttribute(node.parent) &&
      !isInsideLingui(node)
    ) {
      const literals = [];
      visibleLiterals(node.expression, literals);
      for (const literal of literals) {
        report(literal, literal.text);
      }
    }

    if (ts.isJsxAttribute(node) && VISIBLE_PROPS.has(node.name.getText(source))) {
      if (
        node.initializer &&
        ts.isStringLiteral(node.initializer) &&
        isCopy(node.initializer.text)
      ) {
        report(node.initializer, node.initializer.text);
      } else if (
        node.initializer &&
        ts.isJsxExpression(node.initializer) &&
        node.initializer.expression
      ) {
        const literals = [];
        visibleLiterals(node.initializer.expression, literals);
        for (const literal of literals) report(literal, literal.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return offenders;
}

function selfTest() {
  const bad = scan(
    "fixture.tsx",
    `function Demo(){ notify("Visible error"); return <Text>{"Visible"}</Text> }`,
  );
  const good = scan(
    "fixture.tsx",
    `function Demo(){ notify(i18n._({id:"Visible error",message:"Visible error",comment:"Recovery"})); return <Text><Trans>Visible</Trans></Text> }`,
  );
  if (bad.length !== 2 || good.length !== 0) {
    throw new Error(`[i18n-visible-source] 自测失败：bad=${bad.length}, good=${good.length}`);
  }
}

selfTest();
const offenders = sourceFiles().flatMap((file) => scan(file));
if (offenders.length === 0) {
  process.stdout.write("✓ [i18n-visible-source] 用户可见 TSX 文案全部经 Lingui 管理。\n");
  process.exit(0);
}

console.error(`✗ [i18n-visible-source] 发现 ${offenders.length} 条未本地化的用户可见文案：`);
for (const item of offenders) {
  console.error(`  ${item.file}:${item.line}:${item.column}  ${JSON.stringify(item.value)}`);
}
console.error(
  "\n修复：JSX 使用 <Trans>，字符串属性使用 useLingui；动态插值使用 <Trans> 或 msg + i18n._。",
);
process.exit(1);
