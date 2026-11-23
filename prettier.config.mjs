/**
 * Prettier 3.x 配置（ESM）
 * @see https://prettier.io/docs/en/options
 *
 * @type {import("prettier").Config}
 */
export default {
  // —— 基础格式 ——
  printWidth: 100,
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: false,
  jsxSingleQuote: false,
  quoteProps: "as-needed",
  trailingComma: "all",
  bracketSpacing: true,
  bracketSameLine: false,
  arrowParens: "always",
  endOfLine: "lf",
  proseWrap: "preserve",
  embeddedLanguageFormatting: "auto",
  singleAttributePerLine: false,

  // —— 插件（顺序敏感：tailwindcss 必须放最后，否则与 sort-imports 冲突）——
  plugins: ["@ianvs/prettier-plugin-sort-imports", "prettier-plugin-tailwindcss"],

  // —— @ianvs/prettier-plugin-sort-imports ——
  importOrder: [
    "<BUILTIN_MODULES>",
    "",
    "^react$",
    "^react-dom(/.*)?$",
    "^react-.*$",
    "<THIRD_PARTY_MODULES>",
    "",
    "^@sigla/(.*)$",
    "",
    "^@/(.*)$",
    "^~/(.*)$",
    "",
    "^[./]",
  ],
  importOrderParserPlugins: ["typescript", "jsx", "decorators-legacy"],
  importOrderTypeScriptVersion: "5.0.0",
  importOrderCaseSensitive: false,
};
