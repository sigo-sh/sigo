import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, test } from "vitest";

// Self-hosted bundle: the Deploy to Cloudflare button requires a self-contained directory. Generate it once from the public entrypoint (packing script),
// and assert that it uses the same bindings, DO migrations, and D1 migrations as the official Worker, plus all prompt metadata the button needs.

const relay = fileURLToPath(new URL("..", import.meta.url).href);
let out = "";

beforeAll(() => {
  out = join(mkdtempSync(join(tmpdir(), "sigo-pack-")), "self-host");
  execFileSync(process.execPath, [join(relay, "scripts", "pack-self-host.ts"), out]);
});
afterAll(() => rmSync(join(out, ".."), { recursive: true, force: true }));

function json(path: string) {
  return JSON.parse(readFileSync(join(out, path), "utf8")) as Record<string, unknown>;
}

describe("自建一体包", () => {
  test("Worker 配置沿用官方 binding、DO 迁移与 D1 迁移目录，入口是已打好的单文件", () => {
    const config = json("wrangler.jsonc");
    assert.equal(config["main"], "worker/index.js");
    assert.equal(config["no_bundle"], true);
    assert.deepEqual(config["compatibility_flags"], ["nodejs_compat"]);
    assert.deepEqual(config["d1_databases"], [
      { binding: "DB", database_name: "sigo", migrations_dir: "migrations" },
    ]);
    assert.deepEqual(config["r2_buckets"], [
      { binding: "CLOUD_STORAGE", bucket_name: "sigo-cloud" },
    ]);
    assert.deepEqual(config["durable_objects"], {
      bindings: [
        { name: "ENVIRONMENT_RELAY", class_name: "EnvironmentRelay" },
        { name: "CLOUD_ENVIRONMENT", class_name: "CloudEnvironmentDO" },
      ],
    });
    assert.deepEqual(
      (config["migrations"] as { tag: string }[]).map(({ tag }) => tag),
      ["v1", "v2", "v3"],
    );
    // Empty strings mean fail-closed: the button prompts for each field, and account routes stay disabled until filled.
    assert.deepEqual(config["vars"], { SIGO_WEB_ORIGIN: "", SIGO_SERVICE_ORIGIN: "" });
  });

  test("带齐全部 D1 迁移，先迁移再部署", () => {
    assert.deepEqual(
      readdirSync(join(out, "migrations")),
      readdirSync(join(relay, "migrations")).filter((file) => file.endsWith(".sql")),
    );
    const manifest = json("package.json") as { scripts: Record<string, string> };
    assert.equal(
      manifest.scripts["deploy"],
      "wrangler d1 migrations apply DB --remote && wrangler deploy",
    );
  });

  test("密钥清单与变量说明覆盖服务读取的全部配置", () => {
    const secrets = readFileSync(join(out, ".dev.vars.example"), "utf8")
      .split("\n")
      .filter((line) => /^[A-Z_]+=$/.test(line))
      .map((line) => line.slice(0, -1));
    assert.deepEqual(secrets, [
      "BETTER_AUTH_SECRET",
      "GITHUB_CLIENT_ID",
      "GITHUB_CLIENT_SECRET",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "APPLE_CLIENT_ID",
      "APPLE_APP_BUNDLE_IDENTIFIER",
      "APPLE_TEAM_ID",
      "APPLE_KEY_ID",
      "APPLE_PRIVATE_KEY",
    ]);
    const { description, cloudflare } = json("package.json") as {
      description: string;
      cloudflare: { bindings: Record<string, string> };
    };
    const han = /\p{Script=Han}/u;
    assert.doesNotMatch(description, han);
    assert.doesNotMatch(readFileSync(join(out, ".dev.vars.example"), "utf8"), han);
    for (const [key, text] of Object.entries(cloudflare.bindings)) {
      assert.ok(text.length > 0, `binding ${key} must have a description`);
      assert.doesNotMatch(text, han, `binding ${key} description must be English`);
    }
    assert.deepEqual(Object.keys(cloudflare.bindings).toSorted(), [
      "APPLE_APP_BUNDLE_IDENTIFIER",
      "APPLE_CLIENT_ID",
      "APPLE_KEY_ID",
      "APPLE_PRIVATE_KEY",
      "APPLE_TEAM_ID",
      "BETTER_AUTH_SECRET",
      "GITHUB_CLIENT_ID",
      "GITHUB_CLIENT_SECRET",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "SIGO_SERVICE_ORIGIN",
      "SIGO_WEB_ORIGIN",
    ]);
    assert.match(readFileSync(join(out, "README.md"), "utf8"), /\/api\/auth\/callback\/github/);
  });
});
