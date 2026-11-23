import { describe, expect, it } from "vitest";

import { ApiConfig } from "./ApiConfig";

describe("ApiConfig", () => {
  it("未注入 → 同源：baseUrl undefined、resolveUrl 原样返回根相对路径", () => {
    const cfg = new ApiConfig();
    expect(cfg.getBaseUrl()).toBeUndefined();
    expect(cfg.resolveUrl("/api/builder/v1/sign")).toBe("/api/builder/v1/sign");
  });

  it("注入 origin → resolveUrl 拼绝对 URL", () => {
    const cfg = new ApiConfig();
    cfg.setBaseUrl("https://api.sigla.pro");
    expect(cfg.getBaseUrl()).toBe("https://api.sigla.pro");
    expect(cfg.resolveUrl("/api/builder/v1/sign")).toBe(
      "https://api.sigla.pro/api/builder/v1/sign",
    );
  });

  it("baseUrlOption 展开：未注入 = 空对象（ky 跳过解析）、注入 = 带 baseUrl", () => {
    const cfg = new ApiConfig();
    expect(cfg.baseUrlOption()).toEqual({});
    cfg.setBaseUrl("https://api.sigla.pro");
    expect(cfg.baseUrlOption()).toEqual({ baseUrl: "https://api.sigla.pro" });
  });

  it("归一到 origin：末尾斜杠 / base 里的 path 都不留（根相对路径本就会把它替换掉，别让配置撒谎）", () => {
    const cfg = new ApiConfig();
    cfg.setBaseUrl("https://api.sigla.pro/");
    expect(cfg.getBaseUrl()).toBe("https://api.sigla.pro");

    cfg.setBaseUrl("https://api.sigla.pro/v1");
    expect(cfg.getBaseUrl()).toBe("https://api.sigla.pro");
    expect(cfg.resolveUrl("/api/builder/v1/sign")).toBe(
      "https://api.sigla.pro/api/builder/v1/sign",
    );
  });

  it("空 / 非法 / 非 http(s) 值一律当没配，回落同源（错配不该把请求打进虚空）", () => {
    const cfg = new ApiConfig();
    for (const bad of ["", "   ", "not-a-url", "ftp://api.sigla.pro", undefined, null]) {
      cfg.setBaseUrl("https://api.sigla.pro");
      cfg.setBaseUrl(bad);
      expect(cfg.getBaseUrl()).toBeUndefined();
      expect(cfg.resolveUrl("/api/x")).toBe("/api/x");
    }
  });

  it("构造时播种 = 出生即定（壳 boot 拿构建期常量直接建，不必再 setBaseUrl）", () => {
    expect(new ApiConfig("https://api.sigla.pro/v1").getBaseUrl()).toBe("https://api.sigla.pro");
    expect(new ApiConfig(undefined).getBaseUrl()).toBeUndefined();
    expect(new ApiConfig("not-a-url").baseUrlOption()).toEqual({});
  });
});
