/**
 * 用户查询与社交撤权（照 `web-ops-users` 稿，SIGLA-2345；ADR-0282 §8、ADR-0283 §5 §6 §7）：
 * 一个输入框精确查（0x + 40 hex = 地址，UUID = userId，其余按用户名），查到即跳 `/users/<userId>` 在同页展开。
 * 左 = 资料 + 三个页签（被处置 / 被举报 / 发起的举报）；右 = 社交撤权状态与撤权 / 解除。
 * reviewer 撤权 1 / 7 / 30 天，lead 及以上多一档 No end date；解除只给 lead 及以上（reviewer 看不到 Lift）。
 */
import { useState, type FormEvent } from "react";

import { Input } from "@sigla/uikit/ui/input";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { opsErrorCode, type OpsMeWire } from "../../platform/opsApi";
import { navigateOps, opsPaths } from "../../platform/opsRouter";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { SocialAccessPanel } from "./SocialAccessPanel";
import { useUserDetail, useUserLookup } from "./usePeople";
import { UserHistory, UserProfileCard } from "./UserProfile";

const MATCH_NOTE = {
  address: "Matched by wallet address · exact match only",
  userId: "Matched by user ID · exact match only",
  username: "Matched by username · exact match only",
} as const;

export function UsersPage({
  self,
  userId,
}: {
  readonly self: OpsMeWire;
  /** 直链 / 查到后的用户（`/users/<userId>`）。 */
  readonly userId: string | null;
}) {
  const [query, setQuery] = useState("");
  const lookup = useUserLookup();
  const detail = useUserDetail(userId);
  const notFound = lookup.data !== undefined && lookup.data.users.length === 0;

  const search = (event: FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    if (q === "") return;
    lookup.mutate(q, {
      onSuccess: ({ users }) => {
        const [found] = users;
        navigateOps(found === undefined ? opsPaths.users : opsPaths.user(found.userId));
      },
    });
  };

  const note = lookup.isError
    ? `Search failed (${opsErrorCode(lookup.error)})`
    : notFound
      ? "No exact match"
      : lookup.data !== undefined
        ? MATCH_NOTE[lookup.data.matchedBy]
        : "Exact match. Addresses match the account’s wallet address.";

  return (
    <OpsPageFrame operator={self} title="Users">
      <form onSubmit={search} className="px-page-x flex shrink-0 items-center gap-3 pt-1 pb-3">
        <div className="w-[480px]">
          <Input
            type="search"
            variant="inside"
            size="md"
            aria-label="Find a user"
            placeholder="Username, user ID or wallet address"
            leftIcon={<OpsIcon name="search" size={16} strokeWidth={2} />}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <span className="text-label text-muted-foreground">{note}</span>
      </form>
      <div className="border-hair flex min-h-0 flex-1 border-t">
        {userId === null || notFound ? (
          <div className="min-w-0 flex-1">
            {notFound ? (
              <OpsEmpty
                icon={<OpsIcon name="search" size={20} />}
                title={`No user matches “${lookup.variables ?? ""}”`}
                body="Check the spelling. Usernames can change; user IDs and wallet addresses don’t."
              />
            ) : (
              <OpsEmpty
                icon={<OpsIcon name="user" size={20} />}
                title="Find a user"
                body="Enter a username, a user ID or a wallet address to see their social access, actions and reports."
              />
            )}
          </div>
        ) : detail.isPending ? (
          <div className="px-page-x flex flex-1 flex-col gap-4 py-5">
            <Skeleton className="rounded-container h-56 w-full" />
            <Skeleton className="rounded-container h-64 w-full" />
          </div>
        ) : detail.isError ? (
          <div className="min-w-0 flex-1">
            <OpsEmpty
              icon={<OpsIcon name="search" size={20} />}
              title="Couldn’t load this user"
              body={opsErrorCode(detail.error)}
            />
          </div>
        ) : (
          <>
            <div
              data-thin-scroll
              className="px-page-x flex min-w-0 flex-1 flex-col gap-(--section-gap) overflow-y-auto pt-5 pb-8"
            >
              <UserProfileCard detail={detail.data} />
              <UserHistory detail={detail.data} />
            </div>
            <SocialAccessPanel detail={detail.data} self={self} />
          </>
        )}
      </div>
    </OpsPageFrame>
  );
}
