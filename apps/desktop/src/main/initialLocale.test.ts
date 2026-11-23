import { describe, expect, it } from "vitest";

import { pickInitialLocale } from "./initialLocale";

describe("pickInitialLocale", () => {
  it("语言 + 地区精确命中", () => {
    expect(pickInitialLocale(["ja-JP"])).toBe("ja-JP");
    expect(pickInitialLocale(["ko-KR", "en-US"])).toBe("ko-KR");
  });

  it("中文按书写系统分简繁", () => {
    expect(pickInitialLocale(["zh-Hans-CN"])).toBe("zh-CN");
    expect(pickInitialLocale(["zh-Hant-TW"])).toBe("zh-TW");
    expect(pickInitialLocale(["zh-HK"])).toBe("zh-TW");
    expect(pickInitialLocale(["zh-SG"])).toBe("zh-CN");
  });

  it("地区不在支持列表时退到同语言", () => {
    expect(pickInitialLocale(["en-GB"])).toBe("en-US");
    expect(pickInitialLocale(["es-ES"])).toBe("es-LA");
    expect(pickInitialLocale(["pt-BR"])).toBe("pt-PT");
  });

  it("按偏好顺序取第一个能匹配的", () => {
    expect(pickInitialLocale(["sw-KE", "de-AT", "fr-FR"])).toBe("de-DE");
  });

  it("全不中或非法 tag 回落默认", () => {
    expect(pickInitialLocale([])).toBe("en-US");
    expect(pickInitialLocale(["sw-KE", "???"])).toBe("en-US");
  });
});
