# platform/network — `EXPO_PUBLIC_*` 读取约束

- **`EXPO_PUBLIC_*` env 必须直接写字面量 `process.env.EXPO_PUBLIC_X`**（模板 `src/platform/network/hlNetwork.ts` 的调用点 `src/bootstrap.ts`）：Expo 只对该字面量成员表达式做 build 期静态内联；别名（`const e = process.env; e.EXPO_PUBLIC_*`）在 release / EAS 包**不被替换** → 运行时 undefined（dev client 靠 metro dev server 运行时填充 process.env 侥幸能跑，故此 footgun 只在 release/--local/云端暴露，lint 拦不住）。类型上 expo/types 引 @types/node 的 ProcessEnv 索引签名，字面量访问天然 `string | undefined`，**别加 `as` 断言**（撞 no-unnecessary-type-assertion）。
