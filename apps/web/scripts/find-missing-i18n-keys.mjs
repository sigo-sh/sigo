/* eslint-disable no-console */
/**
 * 扫描代码中用到的多语言 key，检查是否在 ./src/locales/en-US.json 中。打印不存在的key/value
 * 在根目录 使用 `node ./scripts/find-missing-i18n-keys.mjs` 运行
 * 扫描规则 1. t('key') 2. multiLanguage('key') 3. <Trans key="key">default English translation</Trans>
 */
import fs from "fs";
import { sync } from "glob";
import { simple, base } from "acorn-walk";
import { Parser } from "acorn";
import jsx from "acorn-jsx";

const walk = (ast, visitor) => {
  return simple(ast, visitor, {
    ...base,
    JSXElement: (node, st, c) => {
      if (node.children) for (const arg of node.children) c(arg, st, arg.type);
      if (node?.openingElement?.attributes) for (const arg of node?.openingElement?.attributes) c(arg, st, arg.type);
    },
    JSXAttribute: (node, st, c) => {
      node?.value && node?.value?.type && c(node.value, st, node?.value?.type);
    },
    JSXExpressionContainer: (node, st, c) => {
      node?.expression && node?.expression?.type && c(node?.expression, st, node?.expression?.type);
    },
    JSXText: (node, st, c) => {},
    JSXEmptyExpression: (node, st, c) => {},
    JSXFragment: (node, st, c) => {
      if (node.children) for (const arg of node.children) c(arg, st, arg.type);
    },
    JSXSpreadAttribute: (node, st, c) => {
      node.argument?.test && c(node.argument.test, st, node.argument.test.type);
      node.argument?.consequent && c(node.argument.consequent, st, node.argument.consequent.type);
      node.argument?.alternate && c(node.argument.alternate, st, node.argument.alternate.type);
    },
  });
};
const MyParser = Parser.extend(jsx());
const extract = (code) => {
  const keys = [];
  const ast = MyParser.parse(code, { ecmaVersion: "2024", sourceType: "module" });

  walk(ast, {
    CallExpression(node) {
      if (node?.callee?.name == "t" || node?.callee?.name == "multiLanguage" || node?.callee?.name == "onErrorHandler" || node?.callee?.name == "errorHandler") {
        const key = node.arguments?.[0]?.value;
        if (key) {
          keys.push([key, ""]);
        } else if (node?.arguments?.[0]?.type == "ConditionalExpression") {
          node.arguments[0]?.consequent.value && keys.push([node.arguments[0]?.consequent.value, ""]);
          node.arguments[0]?.alternate.value && keys.push([node.arguments[0]?.alternate.value, ""]);
        } else {
          // console.log(node);
        }
      }
    },
    JSXElement(node) {
      if (node?.openingElement?.name?.name == "Trans") {
        if (node?.openingElement?.attributes?.[0]?.value?.value) {
          const realValue = node?.children
            ?.map((n, i) => {
              return n.type == "JSXText" ? n.value : `<${i + 1}></${i + 1}>`;
            })
            .map((s) => s.trim())
            .filter(Boolean)
            .join("");
          keys.push([node?.openingElement?.attributes?.[0]?.value?.value, realValue]);
        }
      }
    },
  });

  return keys;
};

// extract all i18n keys
const jsFiles = sync(`./src/**/*.{js,jsx}`).filter((f) => {
  if (f.startsWith("repo/public/")) return false;
  if (f.startsWith("repo/src/assets/js/tradingview/")) return false;
  if (f.startsWith("repo/src/components/trade/starkex-lib/")) return false;
  return true;
});

const i18nKeys = [];

jsFiles.forEach((f) => {
  // console.log("scanning", f);
  const fileKeys = extract(fs.readFileSync(f, "utf-8"));
  fileKeys.forEach(([key, value]) => {
    if (!i18nKeys.find(([k2]) => k2 == key)) {
      i18nKeys.push([key, value]);
    }
  });
});

const existingKeys = JSON.parse(fs.readFileSync("./src/locales/en-US.json", "utf-8"));

// find missing keys
const missingKeys = i18nKeys.filter(([key]) => !existingKeys[key]);

console.log(JSON.stringify(Object.fromEntries(missingKeys), false, 2));
