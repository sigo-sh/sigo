import { describe, expect, it } from "vitest";

import { createNodeStore } from "./nodeStore";

const CREDENTIALS = { nodeId: "n1", nodeRef: "ref", name: "Mac", botOrigin: "https://bot.test" };

function setup(initial: string | null = null) {
  let contents = initial;
  const store = createNodeStore({ read: () => contents, write: (next) => (contents = next) });
  return { store, raw: () => contents };
}

describe("本机权威（SIGLA-2248，ADR-0262 §3）", () => {
  it("没接入 / 文件坏了：未接入、开关与信任全关", () => {
    expect(setup().store.get()).toEqual({
      credentials: null,
      authorization: { enabled: false, trusted: false, approvers: [] },
    });
    expect(setup("{oops").store.get().authorization.enabled).toBe(false);
    expect(
      setup(JSON.stringify({ authorization: { enabled: true, trusted: true } })).store.get()
        .authorization,
    ).toEqual({ enabled: false, trusted: false, approvers: [] });
  });

  it("接入后开关打开、未信任；关开关落盘；移除全清", () => {
    const { store, raw } = setup();
    expect(store.enrolled(CREDENTIALS).authorization).toEqual({
      enabled: true,
      trusted: false,
      approvers: [],
    });
    store.setEnabled(false);
    expect(createNodeStore({ read: raw, write: () => undefined }).get()).toMatchObject({
      credentials: CREDENTIALS,
      authorization: { enabled: false },
    });
    expect(store.forget().credentials).toBeNull();
    expect(store.get().credentials).toBeNull();
  });

  it("没接入时打不开开关", () => {
    const { store } = setup();
    expect(store.setEnabled(true).authorization.enabled).toBe(false);
  });

  it("收紧：关信任、删审批手机", () => {
    const { store } = setup(
      JSON.stringify({
        credentials: CREDENTIALS,
        authorization: {
          enabled: true,
          trusted: true,
          approvers: [{ approverId: "p1", deviceName: "iPhone" }],
        },
      }),
    );
    expect(store.setTrusted(false).authorization.trusted).toBe(false);
    expect(store.removeApprover("p1").authorization.approvers).toEqual([]);
  });
});
