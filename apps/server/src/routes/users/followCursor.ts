import { z } from "zod";

import type { FollowDirection, FollowEdge, FollowListPage } from "@sigla/social/server";
import { UserError } from "@sigla/users/server";

import { userIdSchema } from "./userHttp";

const cursorSchema = z.strictObject({
  v: z.literal(1),
  userId: userIdSchema,
  direction: z.enum(["followers", "following"]),
  createdAt: z.iso.datetime({ precision: 3 }),
  peerId: userIdSchema,
});

export function decodeFollowCursor(
  value: string | undefined,
  userId: string,
  direction: FollowDirection,
): FollowEdge | null {
  if (value === undefined) return null;
  try {
    if (!/^[A-Za-z0-9_-]{1,512}$/.test(value)) throw new Error("Invalid encoding");
    const cursor = cursorSchema.parse(
      JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/"))),
    );
    if (
      cursor.userId !== userId ||
      cursor.direction !== direction ||
      new Date(cursor.createdAt).toISOString() !== cursor.createdAt
    )
      throw new Error("Invalid cursor scope");
    return { peerId: cursor.peerId, followedAt: cursor.createdAt };
  } catch {
    throw new UserError("INVALID_CURSOR");
  }
}

/** 列表页的 wire 形状（`{ items, nextCursor }`，SIGLA-1933 前后不变）；游标绑定列表所有者与方向。 */
export function followPageWire<T>(
  page: FollowListPage<T>,
  userId: string,
  direction: FollowDirection,
) {
  const next = page.next;
  const nextCursor =
    next === null
      ? null
      : btoa(
          JSON.stringify({
            v: 1,
            userId,
            direction,
            createdAt: next.followedAt,
            peerId: next.peerId,
          }),
        )
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/, "");
  return { items: page.items, nextCursor };
}
