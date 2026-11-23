/**
 * 最小 Lingui 配置 —— 仅供**测试期** babel macro 展开用，不参与 `lingui extract`。
 *
 * 消费包（perps / trade-settings 等）跑自己的 vitest 时 cwd 在包内，向上走找不到任何
 * lingui.config（全仓只有 packages/i18n-catalog 一处，ADR-0332）。预设通过 LINGUI_CONFIG 显式指向本文件，
 * 让 @lingui/babel-plugin-lingui-macro 拿到配置把 <Trans>/useLingui 展开成 @lingui/react 运行时调用。
 * source-text-as-id（ADR-0020）下 catalog 内容无关紧要，空 catalog 时回退源文本本身。
 */
export default {
  sourceLocale: "en-US",
  locales: ["en-US"],
  catalogs: [
    {
      path: "<rootDir>/.lingui-test-noop/{locale}/messages",
      include: [],
    },
  ],
};
