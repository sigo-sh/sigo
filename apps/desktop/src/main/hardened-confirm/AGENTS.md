# hardened-confirm — 加固确认窗

壳规则与 review 清单见 [`apps/desktop/AGENTS.md`](../../../AGENTS.md)「边界」。

## `src/main/hardened-confirm/` + `native/hardened-confirm/addon.mm`

**加固确认窗**（ADR-0275，规格 §4.6）：放宽类交互（允许一次 / 打开信任 / 添加审批手机）的唯一收尾点。原生 addon（N-API + ObjC++，`native/build.mjs` 编 universal `.node`，打包解包到 `app.asar.unpacked/native/`）自绘 `.screenSaver` 层 `NSPanel`，七条防线全过才报 `verified`；
放行结论只在 main 的 `hardenedConfirm.ts` 产生，渲染层 / 托盘只能 `requestTrust` 请求弹窗。拦截记 userData `security.log` 的 `confirm_input_rejected`。文案在 main 本地化（`lingui.config.ts`，改文案后 `pnpm -F desktop i18n:extract && pnpm -F desktop i18n:compile`）。开发期菜单 Debug 可弹三种内容区；
打包版只有构建期 `SIGLA_DESKTOP_CONFIRM_PROBE=1` 的实测包才带
