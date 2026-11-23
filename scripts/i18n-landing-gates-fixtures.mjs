#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dirname, "..");
const FIXTURE = join(REPO_ROOT, "apps/web/src/pages/landing/LandingI18nGateFixture.tsx");

const COMPLIANT = `import { Trans } from "@lingui/react/macro";

export function LandingI18nGateFixture() {
  return <p><Trans>Landing compliant copy</Trans></p>;
}
`;

const VIOLATION = `export function LandingI18nGateFixture() {
  return <p>Landing hardcoded violation</p>;
}
`;

function runEslint() {
  execFileSync("pnpm", ["exec", "eslint", FIXTURE, "--no-cache", "--max-warnings=0"], {
    cwd: REPO_ROOT,
    stdio: "pipe",
  });
}

function runVisibleSource() {
  execFileSync("node", ["scripts/i18n-visible-source.mjs"], {
    cwd: REPO_ROOT,
    stdio: "pipe",
  });
}

function expectPass(label, run) {
  try {
    run();
    process.stdout.write(`✓ ${label}\n`);
  } catch {
    throw new Error(`${label}：合规样本被误报`);
  }
}

function expectFailure(label, run) {
  try {
    run();
  } catch {
    process.stdout.write(`✓ ${label}\n`);
    return;
  }
  throw new Error(`${label}：违规 landing 文案未被捕获`);
}

try {
  writeFileSync(FIXTURE, COMPLIANT);
  expectPass("JSX literal lint 放行 Lingui landing 文案", runEslint);
  expectPass("visible-source 放行 Lingui landing 文案", runVisibleSource);

  writeFileSync(FIXTURE, VIOLATION);
  expectFailure("JSX literal lint 拦截硬编码 landing 文案", runEslint);
  expectFailure("visible-source 拦截硬编码 landing 文案", runVisibleSource);
} finally {
  rmSync(FIXTURE, { force: true });
}
