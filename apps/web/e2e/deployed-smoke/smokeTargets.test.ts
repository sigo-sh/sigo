import { describe, expect, it } from "vitest";

import {
  DEFAULT_STAGING_API,
  DEFAULT_STAGING_BOT,
  DEFAULT_STAGING_WEB,
  readVersionProbe,
  resolveSmokeTargets,
  versionUrl,
} from "./smokeTargets";

describe("resolveSmokeTargets", () => {
  it("什么都不传时钉 testnet 默认目标，且不假装有 EXPECTED_RELEASE", () => {
    expect(resolveSmokeTargets({})).toEqual({
      web: DEFAULT_STAGING_WEB,
      api: DEFAULT_STAGING_API,
      bot: DEFAULT_STAGING_BOT,
      expectedRelease: undefined,
    });
  });

  it("三个根地址各自可覆盖，空白值按未传处理", () => {
    expect(
      resolveSmokeTargets({
        SIGLA_STAGING_URL: " https://preview.example.com ",
        SIGLA_STAGING_API_URL: "https://api.preview.example.com/",
        SIGLA_STAGING_BOT_URL: "   ",
        EXPECTED_RELEASE: " 2026.11.18-1 ",
      }),
    ).toEqual({
      web: "https://preview.example.com",
      api: "https://api.preview.example.com/",
      bot: DEFAULT_STAGING_BOT,
      expectedRelease: "2026.11.18-1",
    });
  });
});

describe("versionUrl", () => {
  it("拼 /version 且去掉重复斜杠", () => {
    expect(versionUrl("https://api.testnet.sigla.pro")).toBe(
      "https://api.testnet.sigla.pro/version",
    );
    expect(versionUrl("https://api.testnet.sigla.pro/")).toBe(
      "https://api.testnet.sigla.pro/version",
    );
  });
});

describe("readVersionProbe", () => {
  it("ADR-0318 形状（ok + release）= ready", () => {
    expect(readVersionProbe(200, { ok: true, release: "2026.11.18-1", versionId: "abc" })).toEqual({
      status: "ready",
      release: "2026.11.18-1",
    });
  });

  it("404 = pending（端点未上线，标 PENDING_VERSION_ENDPOINT）", () => {
    expect(readVersionProbe(404, undefined)).toEqual({
      status: "pending",
      reason: "端点未上线（HTTP 404）",
    });
  });

  it("现行 SIGLA-1845 形状（只有 sha）= pending，不当绿", () => {
    expect(readVersionProbe(200, { ok: true, sha: "c842f09c" })).toMatchObject({
      status: "pending",
    });
  });

  it("release 为空串也算 pending", () => {
    expect(readVersionProbe(200, { ok: true, release: "" })).toMatchObject({ status: "pending" });
  });

  it("ok 不是 true = invalid（无人接的 200 不能算通过）", () => {
    expect(readVersionProbe(200, { release: "x" })).toEqual({
      status: "invalid",
      reason: "响应缺 ok: true",
    });
    expect(readVersionProbe(200, "ok")).toMatchObject({ status: "invalid" });
  });

  it("非 200 且非 404 = invalid", () => {
    expect(readVersionProbe(500, undefined)).toEqual({ status: "invalid", reason: "HTTP 500" });
    expect(readVersionProbe(403, { ok: true })).toEqual({
      status: "invalid",
      reason: "HTTP 403",
    });
  });
});
