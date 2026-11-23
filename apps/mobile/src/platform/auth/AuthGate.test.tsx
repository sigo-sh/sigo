// AuthGate 三插槽转发（SIGLA-822）—— 断言门只做转发：四个身份态各自落到哪个插槽、
// `authed` 插槽拿到的是不是那个地址。分支判定本身的覆盖在 `authGateBranch.test.ts`。
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { AuthGate } from "./AuthGate";
import { ReadIdentityContext, type ReadIdentity } from "./readIdentityContext";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;

/** 走真实 context（不 mock 身份 hook）：喂进去哪个态，就该落到哪个插槽。 */
function renderGate(identity: ReadIdentity): string {
  let rendered = "";
  const Probe = ({ children }: { readonly children: ReactNode }) => {
    rendered = String(children);
    return null;
  };
  act(() => {
    createRoot().render(
      createElement(
        ReadIdentityContext.Provider,
        { value: identity },
        createElement(AuthGate, {
          pending: createElement(Probe, null, "pending"),
          guest: createElement(Probe, null, "guest"),
          authed: (address: Address) => createElement(Probe, null, `authed:${address}`),
        }),
      ),
    );
  });
  return rendered;
}

describe("AuthGate", () => {
  it("loading → pending 插槽", () => {
    expect(renderGate({ status: "loading", address: undefined })).toBe("pending");
  });

  it("authenticated 但 address 未到位 → pending 插槽", () => {
    expect(
      renderGate({
        status: "authenticated",
        address: undefined,
        loginMethod: "localWallet",
        provenance: "live",
      }),
    ).toBe("pending");
  });

  it("unauthenticated → guest 插槽", () => {
    expect(renderGate({ status: "unauthenticated", address: undefined })).toBe("guest");
  });

  it("unconfigured → guest 插槽", () => {
    expect(renderGate({ status: "unconfigured", address: undefined })).toBe("guest");
  });

  it("authenticated 且 address 到位 → authed 插槽，带地址", () => {
    expect(
      renderGate({
        status: "authenticated",
        address: ADDRESS,
        loginMethod: "localWallet",
        provenance: "live",
      }),
    ).toBe(`authed:${ADDRESS}`);
  });
});
