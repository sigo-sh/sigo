import { describe, expect, it } from "vitest";

import { parseAddonEvent } from "./addonContract";

describe("addon 事件收窄", () => {
  it("verified 只认字面 true", () => {
    expect(
      parseAddonEvent('{"type":"press","contentKey":"k","button":"allow_once","verified":true}'),
    ).toEqual({ type: "press", contentKey: "k", button: "allow_once", verified: true });
    expect(
      parseAddonEvent('{"type":"press","contentKey":"k","button":"allow_once","verified":"yes"}'),
    ).toMatchObject({ verified: false });
    expect(
      parseAddonEvent('{"type":"press","contentKey":"k","button":"allow_once"}'),
    ).toMatchObject({ verified: false });
  });

  it("拦截与 Esc / 关窗", () => {
    expect(
      parseAddonEvent(
        '{"type":"rejected","contentKey":"k","button":"trust","reason":"not_hardware"}',
      ),
    ).toEqual({ type: "rejected", contentKey: "k", button: "trust", reason: "not_hardware" });
    expect(parseAddonEvent('{"type":"dismiss","contentKey":"k"}')).toEqual({
      type: "dismiss",
      contentKey: "k",
    });
  });

  it("形状不对整条丢弃", () => {
    expect(parseAddonEvent("not json")).toBeNull();
    expect(parseAddonEvent('{"type":"press","button":"allow_once","verified":true}')).toBeNull();
    expect(
      parseAddonEvent('{"type":"press","contentKey":"k","button":"grant_all","verified":true}'),
    ).toBeNull();
    expect(parseAddonEvent('{"type":"other","contentKey":"k","button":"deny"}')).toBeNull();
    expect(
      parseAddonEvent('{"type":"rejected","contentKey":"k","button":"trust","reason":"whatever"}'),
    ).toBeNull();
  });
});
