import { describe, expect, it } from "vitest";

import { checkAvatarFile } from "./avatarImage";

describe("checkAvatarFile", () => {
  it("只收 JPG / PNG / WebP 且不超过 2 MB", () => {
    expect(checkAvatarFile({ type: "image/png", size: 1024 })).toBeNull();
    expect(checkAvatarFile({ type: "image/webp", size: 2 * 1024 * 1024 })).toBeNull();
    expect(checkAvatarFile({ type: "image/gif", size: 1024 })).toBe("type");
    expect(checkAvatarFile({ type: "", size: 1024 })).toBe("type");
    expect(checkAvatarFile({ type: "image/jpeg", size: 2 * 1024 * 1024 + 1 })).toBe("size");
  });
});
