import { describe, expect, it } from "vitest";

import { DM_SEND_BUCKET, fullTokenBucket, takeToken } from "./sendRateLimit";

describe("takeToken", () => {
  it("突发用完即拒，按时间回补", () => {
    let bucket = fullTokenBucket(0);
    for (let i = 0; i < DM_SEND_BUCKET.capacity; i++) {
      const step = takeToken(bucket, 0);
      expect(step.allowed).toBe(true);
      bucket = step.bucket;
    }
    expect(takeToken(bucket, 0).allowed).toBe(false);
    expect(takeToken(bucket, 1000).allowed).toBe(true);
  });
});
