import assert from "node:assert/strict";
import { resolve } from "node:path";
import { cwd } from "node:process";

import { test } from "vitest";

import { checkBoundary } from "../boundaries.mjs";

const root = cwd();
const domain = resolve(root, "contexts/access/src/domain/device.ts");
const web = resolve(root, "apps/web/src/main.tsx");

test("包边界拦截私有路径、反向依赖和领域层 React", () => {
  assert.ok(checkBoundary(root, domain, "../../../terminals/src/contract.js"));
  assert.ok(checkBoundary(root, domain, "@sigo/terminals/src/contract"));
  assert.ok(checkBoundary(root, domain, "@sigo/web/assets"));
  assert.ok(checkBoundary(root, domain, "react/jsx-runtime"));
  assert.ok(checkBoundary(root, domain, "../headless/use-device.js"));
  assert.ok(checkBoundary(root, web, "@sigo/access/server"));
  assert.equal(checkBoundary(root, web, "@sigo/access/contract"), null);
});

test("Vite 资源后缀（?url）按去掉后缀的导出路径检查", () => {
  assert.equal(checkBoundary(root, web, "@sigo/terminal-vt/ghostty-vt.wasm?url"), null);
  assert.ok(checkBoundary(root, web, "@sigo/terminal-vt/dist/ghostty-vt.wasm?url"));
});

test("包边界按包名区分同名部署目录和 context 目录", () => {
  const connector = resolve(root, "contexts/environment/src/infrastructure/relay-connector.ts");
  assert.equal(checkBoundary(root, connector, "@sigo/relay/contract"), null);
  assert.ok(checkBoundary(root, connector, "@sigo/relay/src/contract.js"));
});

test("桌面主进程不依赖环境服务端入口，只有托管 Companion 的 utility process 入口可以", () => {
  const main = resolve(root, "apps/desktop/src/main.ts");
  const hosted = resolve(root, "apps/desktop/src/companion-process.ts");
  for (const specifier of [
    "@sigo/terminals/server",
    "@sigo/notifications/server",
    "@sigo/companion/workbench",
    "@sigo/companion/daemon",
    // 环境身份与账号链接也属于环境：主进程经本机主人 API 问 Companion（SIGO-158 review S1）。
    "@sigo/environment/server",
  ])
    assert.ok(checkBoundary(root, main, specifier), specifier);
  for (const file of ["account.ts", "companion-environment.ts"])
    assert.ok(
      checkBoundary(root, resolve(root, "apps/desktop/src", file), "@sigo/environment/server"),
      file,
    );
  assert.equal(checkBoundary(root, main, "@sigo/terminals/contract"), null);
  assert.equal(checkBoundary(root, main, "@sigo/environment/contract"), null);
  assert.equal(checkBoundary(root, hosted, "@sigo/companion/daemon"), null);
});

test("桌面主进程不持设备钥、不开中继连接：设备侧接入与中继客户端入口只在渲染进程（SIGO-167）", () => {
  for (const file of ["main.ts", "relay-account.ts", "companion-process.ts"]) {
    const source = resolve(root, "apps/desktop/src", file);
    for (const specifier of ["@sigo/relay/client", "@sigo/access/client"])
      assert.ok(checkBoundary(root, source, specifier), `${file} ${specifier}`);
    assert.equal(checkBoundary(root, source, "@sigo/accounts/client"), null);
    assert.equal(checkBoundary(root, source, "@sigo/relay/contract"), null);
  }
});

test("禁用注释必须写原因", async () => {
  const { missingDisableReason } = await import("../oxlint-plugin-sigo.mjs");
  assert.ok(missingDisableReason(" oxlint-disable-next-line eslint/no-debugger"));
  assert.ok(missingDisableReason(" eslint-disable react-hooks/refs "));
  assert.ok(missingDisableReason(" eslint-disable-line no-debugger -- "));
  assert.equal(
    missingDisableReason(" oxlint-disable-next-line eslint/no-debugger -- 调试入口"),
    null,
  );
  assert.equal(missingDisableReason(" 普通注释 eslint-disable 只是提到"), null);
});

test("视觉值回退门：一份范围表覆盖 web 与 mobile 壳", async () => {
  const { visualShellOf } = await import("../oxlint-plugin-sigo.mjs");
  assert.equal(
    visualShellOf(root, resolve(root, "apps/web/src/features/settings/settings-dialog.tsx")),
    "web",
  );
  // 合并前 web 的 .ts 只有 hex 规则管，现在同一范围。
  assert.equal(visualShellOf(root, resolve(root, "apps/web/src/terminal-theme.ts")), "web");
  assert.equal(visualShellOf(root, resolve(root, "apps/mobile/src/app/home.tsx")), "mobile");
  // 组件库、生成产物、测试、styles.css 与壳以外的包都不在范围内。
  assert.equal(visualShellOf(root, resolve(root, "apps/web/src/ui/tabs.tsx")), null);
  assert.equal(visualShellOf(root, resolve(root, "apps/web/src/styles.css")), null);
  assert.equal(visualShellOf(root, resolve(root, "apps/web/src/app.test.tsx")), null);
  assert.equal(
    visualShellOf(root, resolve(root, "apps/mobile/src/platform/theme/palette.generated.ts")),
    null,
  );
  assert.equal(visualShellOf(root, resolve(root, "apps/desktop/src/tray.ts")), null);
});

test("壳代码不写字面色值，含类名里的 -[#hex] 任意值", async () => {
  const { isColorLiteral, shellVisualLiteral } = await import("../oxlint-plugin-sigo.mjs");
  const web = resolve(root, "apps/web/src/features/settings/settings-dialog.tsx");
  const webTs = resolve(root, "apps/web/src/terminal-theme.ts");
  const mobile = resolve(root, "apps/mobile/src/terminal-observer.tsx");
  const ui = resolve(root, "apps/web/src/ui/button.tsx");
  assert.ok(shellVisualLiteral(root, web, "#4F57D9"));
  assert.ok(shellVisualLiteral(root, web, "rgba(0,0,0,0.4)"));
  assert.ok(shellVisualLiteral(root, web, "rounded-md bg-[#4F57D9] p-2"));
  assert.ok(shellVisualLiteral(root, webTs, "hover:border-[#11223344]"));
  assert.ok(shellVisualLiteral(root, mobile, "#fff"));
  assert.ok(shellVisualLiteral(root, mobile, "text-[#fff]"));
  assert.equal(shellVisualLiteral(root, web, "#main"), null);
  assert.equal(shellVisualLiteral(root, webTs, "bg-accent text-fg"), null);
  assert.equal(shellVisualLiteral(root, ui, "bg-[#4F57D9]"), null);
  assert.ok(isColorLiteral(" oklch(0.7 0.1 250) "));
  assert.equal(isColorLiteral("bg-accent"), false);
});

test("web 壳不写 px 任意值类名，也不在样式对象里写 px 值", async () => {
  const { shellVisualLiteral, shellVisualProperty } = await import("../oxlint-plugin-sigo.mjs");
  const web = resolve(root, "apps/web/src/features/settings/settings-dialog.tsx");
  const mobile = resolve(root, "apps/mobile/src/terminal-observer.tsx");
  assert.ok(shellVisualLiteral(root, web, "text-[13px] font-medium"));
  assert.ok(shellVisualLiteral(root, web, "w-[calc(100%-12px)]"));
  assert.equal(shellVisualLiteral(root, web, "text-body gap-2 tracking-[0.12em]"), null);
  // mobile 的 NativeWind 布局任意值不在范围内。
  assert.equal(shellVisualLiteral(root, mobile, "h-[52px] w-full"), null);
  // style={{ width: "12px" }}
  assert.ok(shellVisualProperty("web", "width", "12px"));
  assert.ok(shellVisualProperty("web", "padding", "0 12px"));
  assert.equal(shellVisualProperty("web", "width", "100%"), null);
  assert.equal(shellVisualProperty("web", "width", undefined), null);
});

test("壳样式对象的字号键：web 拦写死的数字，mobile 一律走字号档", async () => {
  const { shellVisualProperty } = await import("../oxlint-plugin-sigo.mjs");
  // style={{ fontSize: 13 }}
  assert.ok(shellVisualProperty("web", "fontSize", 13));
  assert.ok(shellVisualProperty("web", "lineHeight", 1.5));
  assert.equal(shellVisualProperty("web", "fontSize", undefined), null);
  // 图标 size={18} 这类尺寸不在范围内。
  assert.equal(shellVisualProperty("web", "size", 18), null);
  assert.ok(shellVisualProperty("mobile", "fontSize", 15));
  assert.ok(shellVisualProperty("mobile", "lineHeight", 20));
  assert.ok(shellVisualProperty("mobile", "letterSpacing", undefined));
  // fontWeight 不是视觉 token 值。
  assert.equal(shellVisualProperty("mobile", "fontWeight", "600"), null);
  assert.equal(shellVisualProperty("mobile", "size", 18), null);
});

test("motion 只经 web 的 ui/motion 入口导入，mobile 不用 motion", async () => {
  const { motionImportViolation } = await import("../motion-rule.mjs");
  const shell = resolve(root, "apps/web/src/workbench-sidebar.tsx");
  const library = resolve(root, "apps/web/src/ui/sheet.tsx");
  const entry = resolve(root, "apps/web/src/ui/motion/provider.tsx");
  const mobile = resolve(root, "apps/mobile/src/ui/tabs.tsx");
  assert.ok(motionImportViolation(root, shell, "motion/react"));
  assert.ok(motionImportViolation(root, library, "motion/react-m"));
  assert.ok(motionImportViolation(root, shell, "framer-motion"));
  assert.ok(motionImportViolation(root, shell, "motion-dom"));
  assert.match(motionImportViolation(root, mobile, "motion/react"), /reanimated/);
  assert.equal(motionImportViolation(root, entry, "motion/react"), null);
  assert.equal(motionImportViolation(root, shell, "./ui/motion/index.ts"), null);
  // 名字以 motion 开头的别的包不拦。
  assert.equal(motionImportViolation(root, shell, "motionless"), null);
});

test("transition 的时序键不写字面量，目标值和非字面量不拦", async () => {
  const { isTimingLiteral, motionLiteralScope } = await import("../motion-rule.mjs");
  const number = (value) => ({ type: "Literal", value });
  const array = (...values) => ({ type: "ArrayExpression", elements: values.map(number) });
  const identifier = { type: "Identifier", name: "motionDuration" };
  assert.ok(isTimingLiteral("duration", number(0.2)));
  assert.ok(isTimingLiteral("ease", array(0.4, 0, 0.2, 1)));
  assert.ok(isTimingLiteral("ease", number("easeOut")));
  assert.ok(isTimingLiteral("stiffness", number(400)));
  assert.equal(isTimingLiteral("duration", identifier), false);
  assert.equal(isTimingLiteral("y", number(4)), false);
  assert.equal(isTimingLiteral("type", number("spring")), false);
  assert.ok(motionLiteralScope(root, resolve(root, "apps/web/src/workbench-sidebar.tsx")));
  assert.ok(motionLiteralScope(root, resolve(root, "apps/web/src/ui/sheet.tsx")));
  assert.equal(motionLiteralScope(root, resolve(root, "apps/web/src/ui/motion/presets.ts")), false);
  assert.equal(motionLiteralScope(root, resolve(root, "apps/web/src/app.test.tsx")), false);
  assert.equal(motionLiteralScope(root, resolve(root, "apps/mobile/src/ui/tabs.tsx")), false);
});

test("sigo/ui-copy enforces English-only UI copy across Web and Mobile (SIGO-337)", async () => {
  const {
    default: plugin,
    uiCopyScope,
    uiCopyViolation,
  } = await import("../oxlint-plugin-sigo.mjs");
  const web = resolve(root, "apps/web/src/features/settings/settings-dialog.tsx");
  const webUi = resolve(root, "apps/web/src/ui/status-badge.tsx");
  const webTs = resolve(root, "apps/web/src/features/workbench/pane-status.ts");
  const mobile = resolve(root, "apps/mobile/src/home-tabs.tsx");
  const mobileUi = resolve(root, "apps/mobile/src/ui/primitives/status-badge/StatusBadge.tsx");
  const fontWarmup = resolve(root, "apps/web/src/features/workbench/font-warmup.ts");
  const webTest = resolve(root, "apps/web/src/features/workbench/terminal-clipboard.test.ts");
  const mobileTest = resolve(root, "apps/mobile/src/inbox/inbox-view.test.ts");
  const mobileGenerated = resolve(root, "apps/mobile/src/platform/theme/palette.generated.ts");
  const outside = resolve(root, "contexts/notifications/src/contract.ts");

  // Scope covers non-test Web & Mobile source files including ui/**.
  for (const file of [web, webUi, webTs, mobile, mobileUi]) {
    assert.equal(uiCopyScope(root, file), true, file);
  }
  // Scope excludes exempted font-warmup, tests, generated theme files, and non-UI packages.
  for (const file of [fontWarmup, webTest, mobileTest, mobileGenerated, outside]) {
    assert.equal(uiCopyScope(root, file), false, file);
  }

  // Pure English UI copy and non-CJK typographic symbols pass.
  for (const text of [
    "Sign out",
    "Retry",
    "All terminals",
    "Terminal output",
    "Needs you · 2 min",
    "Reconnecting…",
    "claude · worktree",
    "relay.example.com",
    "⌘J",
    "  ",
  ]) {
    assert.equal(uiCopyViolation(root, web, text), null, text);
    assert.equal(uiCopyViolation(root, webUi, text), null, text);
    assert.equal(uiCopyViolation(root, mobile, text), null, text);
    assert.equal(uiCopyViolation(root, mobileUi, text), null, text);
  }

  // CJK ideographs and full-width punctuation are blocked in Web/Mobile source (including ui/**).
  for (const text of ["退出这台电脑", "Space 预览", "刚刚", "电脑、手机", "（测试）"]) {
    assert.ok(uiCopyViolation(root, web, text), `web should reject: ${text}`);
    assert.ok(uiCopyViolation(root, webUi, text), `web ui should reject: ${text}`);
    assert.ok(uiCopyViolation(root, webTs, text), `web ts should reject: ${text}`);
    assert.ok(uiCopyViolation(root, mobile, text), `mobile should reject: ${text}`);
    assert.ok(uiCopyViolation(root, mobileUi, text), `mobile ui should reject: ${text}`);
  }

  // Exempted font-warmup and test files are allowed to contain CJK strings.
  assert.equal(uiCopyViolation(root, fontWarmup, "等你回复 · 刚刚 终端"), null);
  assert.equal(uiCopyViolation(root, webTest, "中文剪贴板测试"), null);
  assert.equal(uiCopyViolation(root, mobileTest, "刚刚"), null);
  assert.equal(uiCopyViolation(root, outside, "有新提醒，打开应用查看。"), null);

  // AST rule visitors: report CJK in JSXText, JSXAttribute, string Literal, and TemplateElement.
  const reported = [];
  const listeners = plugin.rules["ui-copy"].create({
    cwd: root,
    filename: web,
    report: (issue) => reported.push(issue),
  });
  listeners.JSXText?.({ value: "Sign out" });
  listeners.JSXAttribute?.({
    name: { name: "aria-label" },
    value: { type: "Literal", value: "All terminals" },
  });
  listeners.Literal?.({ type: "Literal", value: "Needs you" });
  listeners.Literal?.({ type: "Literal", value: /中文/, regex: { pattern: "中文", flags: "" } });
  listeners.TemplateElement?.({ value: { cooked: "Reconnecting in " } });
  assert.equal(reported.length, 0, "English copy and RegExp literals should not be reported");

  listeners.JSXText?.({ value: "退出登录" });
  const attrLiteral = { type: "Literal", value: "全部终端" };
  listeners.JSXAttribute?.({ name: { name: "aria-label" }, value: attrLiteral });
  // Literal child of JSXAttribute must not double-report.
  listeners.Literal?.({ ...attrLiteral, parent: { type: "JSXAttribute" } });
  listeners.Literal?.({ type: "Literal", value: "电脑离线" });
  listeners.TemplateElement?.({ value: { cooked: "刚刚输入" } });
  assert.equal(
    reported.length,
    4,
    "Should report once each for JSXText, JSXAttribute, Literal, TemplateElement",
  );

  // Exempted file produces no visitors and no reports.
  const exemptReported = [];
  const exemptListeners = plugin.rules["ui-copy"].create({
    cwd: root,
    filename: fontWarmup,
    report: (issue) => exemptReported.push(issue),
  });
  assert.deepEqual(Object.keys(exemptListeners), []);
  assert.deepEqual(exemptReported, []);
});
