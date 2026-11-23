// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createOrderTicketScope, useOrderTicketContextValue } from "./orderTicketScope";

describe("createOrderTicketScope", () => {
  it("keeps a newer publisher value when an older publisher unmounts", () => {
    const scope = createOrderTicketScope<string>();
    const listener = vi.fn();
    const unsubscribe = scope.subscribe(listener);

    const clearFirst = scope.publish("ETH", "first");
    const clearSecond = scope.publish("ETH", "second");
    clearFirst();

    expect(scope.getSnapshot()?.value).toBe("second");

    clearSecond();
    expect(scope.getSnapshot()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
  });
});

describe("useOrderTicketContextValue", () => {
  it("只把发布给当前 owner 的票交给消费方；上一个市场的票读作未发布（SIGLA-1236）", () => {
    const scope = createOrderTicketScope<string>();
    scope.publish("kPEPE", "kPEPE ticket");

    const { result, rerender } = renderHook(
      ({ owner }: { owner: string | null }) => useOrderTicketContextValue({ scope, owner }),
      { initialProps: { owner: "kPEPE" as string | null } },
    );
    expect(result.current).toBe("kPEPE ticket");

    rerender({ owner: "ETH" });
    expect(result.current).toBeNull();

    rerender({ owner: null });
    expect(result.current).toBeNull();
  });
});
