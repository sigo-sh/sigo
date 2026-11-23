import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

import BigNumber from "bignumber.js";

export function redact(value: unknown): string {
  return JSON.stringify(value)
    .replace(/(?:0x)?[\da-f]{64}/gi, "<redacted-64-hex>")
    .replace(/0x[\da-f]{40}/gi, "<address>");
}

export function decimal(value: string): BigNumber {
  const result = new BigNumber(value);
  assert(result.isFinite(), "金融字段不是有限十进制数");
  return result;
}

export function price(value: BigNumber, szDecimals: number): string {
  assert(value.isPositive(), "价格必须为正");
  return value
    .precision(5, BigNumber.ROUND_DOWN)
    .decimalPlaces(6 - szDecimals, BigNumber.ROUND_DOWN)
    .toFixed();
}

export function sizeFor(mark: string, szDecimals: number, notional = "12"): string {
  return decimal(notional)
    .div(decimal(mark))
    .decimalPlaces(szDecimals, BigNumber.ROUND_UP)
    .toFixed();
}

export function assertBudget(size: string, mark: string): void {
  const notional = decimal(size).abs().times(decimal(mark));
  assert(notional.gte("10") && notional.lte("30"), "每笔名义必须在 $10–$30 内");
}

export async function retryRead<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (attempt === 2) throw error;
      await delay(500);
    }
  }
}

export async function selfTest() {
  assert.equal(sizeFor("2311", 4, "23.11"), "0.01");
  assert.equal(decimal("0.1").times("2311").toFixed(2), "231.10");
  assert.equal(price(decimal("0.0123456"), 1), "0.01234");
  assert.equal(decimal("76717.0").toFixed(), "76717");
  assert.throws(() => decimal("abc"));
  assert.throws(() => assertBudget("0.01", "999"));
  assert.throws(() => assertBudget("0.01", "3001"));
  assertBudget("0.01", "1000");
  assertBudget("0.01", "3000");
  assert.equal(
    redact({ key: `0x${"1".repeat(64)}`, user: `0x${"2".repeat(40)}` }),
    '{"key":"<redacted-64-hex>","user":"<address>"}',
  );
  assert.equal(redact("1".repeat(64)), '"<redacted-64-hex>"');
  let calls = 0;
  const result = await retryRead(() => {
    calls++;
    return calls === 1 ? Promise.reject(new Error("transient")) : Promise.resolve("ok");
  });
  assert.equal(result, "ok");
  assert.equal(calls, 2);
  let failures = 0;
  await assert.rejects(
    retryRead(() => {
      failures++;
      return Promise.reject(new Error("persistent"));
    }),
    /persistent/,
  );
  assert.equal(failures, 3);
  process.stdout.write("self-test: passed\n");
}
