import type { UserFlowScope } from "../../application/session/userFlowScope";

export const userFollowingQueryKeys = {
  target: (origin: string | null, userId: string) =>
    ["users", "following", origin, userId] as const,
  state: (origin: string | null, userId: string, scope: UserFlowScope) =>
    [
      ...userFollowingQueryKeys.target(origin, userId),
      scope.walletAddress,
      scope.userId,
      scope.revision,
      scope.walletEpoch,
    ] as const,
};
