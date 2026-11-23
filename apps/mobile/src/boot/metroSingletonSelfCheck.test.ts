import { describe, expect, it } from "vitest";

import { assertMetroSingletons, findDuplicatedSingletons } from "./metroSingletonSelfCheck";

// verboseName 取 metro dev 产物的真实形态：相对 apps/mobile 的源文件路径。
const ROOT_CSS = "../../node_modules/react-native-css-interop";
const APP_CSS = "node_modules/react-native-css-interop";

describe("findDuplicatedSingletons", () => {
  it("每个单例包只有一份副本 ⇒ 无重复", () => {
    expect(
      findDuplicatedSingletons([
        `${ROOT_CSS}/dist/runtime/native/api.js`,
        `${ROOT_CSS}/dist/runtime/third-party-libs/react-native-safe-area-context.native.js`,
        `${ROOT_CSS}/.cache/ios.js`,
        "src/bootstrap.ts",
      ]),
    ).toEqual([]);
  });

  it("同一包出现两份副本 ⇒ 报出包名与两份路径", () => {
    expect(
      findDuplicatedSingletons([
        `${ROOT_CSS}/dist/index.js`,
        `${APP_CSS}/dist/index.js`,
        "src/bootstrap.ts",
      ]),
    ).toEqual([{ packageName: "react-native-css-interop", copies: [ROOT_CSS, APP_CSS] }]);
  });

  it("单例包内部嵌套的依赖不算第二份副本", () => {
    expect(
      findDuplicatedSingletons([
        `${ROOT_CSS}/dist/index.js`,
        `${ROOT_CSS}/node_modules/lightningcss/node/index.js`,
      ]),
    ).toEqual([]);
  });

  it("只是名字以单例包名开头的别的包不误伤", () => {
    expect(
      findDuplicatedSingletons([
        `${ROOT_CSS}/dist/index.js`,
        "../../node_modules/react-native-css-interop-extra/dist/index.js",
        "../../node_modules/react-native-css-interop2/index.js",
      ]),
    ).toEqual([]);
  });

  it("兼容 Windows 分隔符", () => {
    expect(
      findDuplicatedSingletons([
        "..\\..\\node_modules\\react-native-css-interop\\dist\\index.js",
        "..\\..\\node_modules\\nativewind\\node_modules\\react-native-css-interop\\dist\\index.js",
      ]),
    ).toEqual([
      {
        packageName: "react-native-css-interop",
        copies: [
          "../../node_modules/react-native-css-interop",
          "../../node_modules/nativewind/node_modules/react-native-css-interop",
        ],
      },
    ]);
  });
});

describe("assertMetroSingletons", () => {
  const registryOf = (verboseNames: readonly (string | undefined)[]) =>
    new Map(verboseNames.map((verboseName, id) => [id, { verboseName }]));

  it("无重复 ⇒ 不抛", () => {
    expect(() =>
      assertMetroSingletons(registryOf([`${ROOT_CSS}/dist/index.js`, undefined])),
    ).not.toThrow();
  });

  it("有重复 ⇒ 抛出，信息里带哨兵、包名与两份路径", () => {
    expect(() =>
      assertMetroSingletons(registryOf([`${ROOT_CSS}/dist/index.js`, `${APP_CSS}/dist/index.js`])),
    ).toThrow(
      /METRO_SINGLETON_SELF_CHECK[\s\S]*react-native-css-interop[\s\S]*\.\.\/\.\.\/node_modules\/react-native-css-interop[\s\S]*\n {4}node_modules\/react-native-css-interop/,
    );
  });

  it("拿不到 metro 模块表 ⇒ 抛，而不是静默放过", () => {
    expect(() => assertMetroSingletons(undefined)).toThrow(/METRO_SINGLETON_SELF_CHECK/);
  });
});
