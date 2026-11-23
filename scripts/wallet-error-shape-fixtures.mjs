#!/usr/bin/env node
// wallet-error-shape-fixtures.mjs — 钱包错误形状闸的红绿环。样本按真实路径进程内 lint、不落盘
// （scripts/lib/eslint-fixture-linter.mjs）。
import path from "node:path";

import { FixtureLinter, ROOT as root } from "./lib/eslint-fixture-linter.mjs";

const fixtures = [
  {
    file: path.join(root, "apps/web/src/account/__fixtureTmpWalletErrorName.ts"),
    shouldHit: true,
    code: `export function probe(error: Error): boolean {
  return error.name === "ChainSwitchError";
}
`,
  },
  {
    file: path.join(root, "apps/web/src/account/__fixtureTmpWalletErrorCode.ts"),
    shouldHit: true,
    code: `export function probe(problem: { code?: number }): boolean {
  return problem.code === 4001;
}
`,
  },
  {
    file: path.join(root, "apps/web/src/account/__fixtureTmpWalletErrorSwitch.ts"),
    shouldHit: true,
    code: `export function probe(error: Error): string {
  switch (error.name) { default: return "unknown"; }
}
`,
  },
  {
    file: path.join(root, "apps/web/src/account/__fixtureTmpWalletErrorRegex.ts"),
    shouldHit: true,
    code: `export function probe(problem: Error): boolean {
  return /reject/i.test(problem.message);
}
`,
  },
  {
    file: path.join(root, "apps/web/src/account/__fixtureTmpWalletErrorTruthy.ts"),
    shouldHit: true,
    code: `export function probe(error: { code?: number }): boolean {
  if (error.code) return true;
  return false;
}
`,
  },
  {
    file: path.join(root, "apps/web/src/account/__fixtureTmpWalletErrorDestructure.ts"),
    shouldHit: true,
    code: `export function probe(failure: Error): string {
  const { message } = failure;
  return message;
}
`,
  },
  {
    file: path.join(root, "apps/web/src/account/__fixtureTmpWalletDomainName.ts"),
    shouldHit: false,
    code: `export function probe(market: { name?: string }): boolean {
  if (market.name) return true;
  return false;
}
`,
  },
  {
    file: path.join(root, "apps/web/src/account/__fixtureTmpWalletDomainDestructure.ts"),
    shouldHit: false,
    code: `export function probe(market: { name: string }): string {
  const { name } = market;
  return name;
}
`,
  },
];
const rule = "wallet-error-shape/no-raw-wallet-error-shape";

const linter = new FixtureLinter();
for (const fixture of fixtures) {
  const name = path.basename(fixture.file);
  const hit = (await linter.errorRuleIds([fixture])).has(rule);
  if (hit !== fixture.shouldHit) {
    throw new Error(`${rule} ${fixture.shouldHit ? "未捕获" : "误报"} ${name}`);
  }
  console.log(`✓ ${fixture.shouldHit ? "故意违规反证命中" : "合法反例未误报"} ${rule}: ${name}`);
}
