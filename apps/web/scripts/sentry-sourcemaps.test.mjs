// 产物落盘后的 source map 上传（SIG-45 review #6）：sentry-cli 参数、凭据不全时跳过、产物里不留 .map。
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sentryCliSteps, sourceMapFiles, uploadSourceMaps } from "./sentry-sourcemaps.mjs";

describe("sentryCliSteps", () => {
  it("token + org 齐：先 inject 再 upload，project 与 org 显式传", () => {
    expect(
      sentryCliSteps({
        project: "sigla-web",
        dir: "/out/client",
        env: { SENTRY_AUTH_TOKEN: "t", SENTRY_ORG: "sigla" },
      }),
    ).toEqual([
      ["sourcemaps", "inject", "/out/client"],
      ["sourcemaps", "upload", "--org", "sigla", "--project", "sigla-web", "/out/client"],
    ]);
  });

  it("缺 token 或 org：不跑 sentry-cli", () => {
    expect(sentryCliSteps({ project: "sigla-web", dir: "/x", env: { SENTRY_ORG: "s" } })).toBe(
      null,
    );
    expect(
      sentryCliSteps({ project: "sigla-web", dir: "/x", env: { SENTRY_AUTH_TOKEN: "t" } }),
    ).toBe(null);
  });
});

describe("uploadSourceMaps", () => {
  it("凭据不全：不上传，但清掉 cleanRoot 下全部 .map（client 与 server）", () => {
    const root = mkdtempSync(join(tmpdir(), "sentry-sourcemaps-"));
    mkdirSync(join(root, "client/assets"), { recursive: true });
    mkdirSync(join(root, "server"), { recursive: true });
    for (const file of ["client/assets/a.js", "client/assets/a.js.map", "server/s.js.map"])
      writeFileSync(join(root, file), "x");

    uploadSourceMaps({ project: "sigla-web", dir: join(root, "client"), cleanRoot: root, env: {} });

    expect(sourceMapFiles(root)).toEqual([]);
  });
});
