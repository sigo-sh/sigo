import { describe, expect, it } from "vitest";

import { classifyExchangeWriteError } from "../infrastructure/exchange/exchangeWriteAck";
import { hlRejectError, hlTransportError } from "./hlExchangeErrors";

describe("hlExchangeErrors", () => {
  it("明确拒绝 ⇒ rejected 且 message 是 HL 原文；传输异常 ⇒ unknown", () => {
    const reject = hlRejectError("Insufficient margin");
    expect(classifyExchangeWriteError(reject)).toBe("rejected");
    expect(reject.message).toBe("Insufficient margin");
    expect(classifyExchangeWriteError(hlTransportError("Network request failed"))).toBe("unknown");
  });
});
