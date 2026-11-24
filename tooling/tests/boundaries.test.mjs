import assert from "node:assert/strict";
import { resolve } from "node:path";
import { cwd } from "node:process";
import { test } from "node:test";

import { checkBoundary } from "../boundaries.mjs";

const root = cwd();
const domain = resolve(root, "contexts/access/src/domain/device.ts");
const web = resolve(root, "apps/web/src/main.tsx");

test("包边界拦截私有路径、反向依赖和领域层 React", () => {
  assert.ok(checkBoundary(root, domain, "../../../terminals/src/contract.js"));
  assert.ok(checkBoundary(root, domain, "@herdbeat/terminals/src/contract"));
  assert.ok(checkBoundary(root, domain, "@herdbeat/web/assets"));
  assert.ok(checkBoundary(root, domain, "react/jsx-runtime"));
  assert.ok(checkBoundary(root, domain, "../headless/use-device.js"));
  assert.ok(checkBoundary(root, web, "@herdbeat/access/server"));
  assert.equal(checkBoundary(root, web, "@herdbeat/access/contract"), null);
});

test("包边界按包名区分同名部署目录和 context 目录", () => {
  const connector = resolve(root, "contexts/environment/src/infrastructure/relay-connector.ts");
  assert.equal(checkBoundary(root, connector, "@herdbeat/relay/contract"), null);
  assert.ok(checkBoundary(root, connector, "@herdbeat/relay/src/contract.js"));
});

test("禁用注释必须写原因", async () => {
  const { missingDisableReason } = await import("../oxlint-plugin-herdbeat.mjs");
  assert.ok(missingDisableReason(" oxlint-disable-next-line eslint/no-debugger"));
  assert.ok(missingDisableReason(" eslint-disable react-hooks/refs "));
  assert.ok(missingDisableReason(" eslint-disable-line no-debugger -- "));
  assert.equal(
    missingDisableReason(" oxlint-disable-next-line eslint/no-debugger -- 调试入口"),
    null,
  );
  assert.equal(missingDisableReason(" 普通注释 eslint-disable 只是提到"), null);
});
