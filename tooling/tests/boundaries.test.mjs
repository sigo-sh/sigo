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

test("包边界按包名区分同名部署目录和 context 目录", () => {
  const connector = resolve(root, "contexts/environment/src/infrastructure/relay-connector.ts");
  assert.equal(checkBoundary(root, connector, "@sigo/relay/contract"), null);
  assert.ok(checkBoundary(root, connector, "@sigo/relay/src/contract.js"));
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

test("壳代码的 class 不写十六进制颜色任意值", async () => {
  const { shellHexColor } = await import("../oxlint-plugin-sigo.mjs");
  const shell = resolve(root, "apps/web/src/desktop-core.tsx");
  const mobile = resolve(root, "apps/mobile/src/app/home.tsx");
  const ui = resolve(root, "apps/web/src/ui/button.tsx");
  assert.ok(shellHexColor(root, shell, "rounded-md bg-[#4F57D9] p-2"));
  assert.ok(shellHexColor(root, mobile, "text-[#fff]"));
  assert.ok(shellHexColor(root, shell, "hover:border-[#11223344]"));
  assert.equal(shellHexColor(root, shell, "bg-primary text-[12px]"), null);
  assert.equal(shellHexColor(root, ui, "bg-[#4F57D9]"), null);
  assert.equal(shellHexColor(root, resolve(root, "apps/desktop/src/tray.ts"), "#4F57D9"), null);
});
