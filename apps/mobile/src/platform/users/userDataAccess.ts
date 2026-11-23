import type { UserDataApi } from "@sigla/users";
import { isUnauthorizedUserApiError, UserSessionOperationError } from "@sigla/users/shell";

import { userApiProvider } from "./userApiClient";
import {
  readUserSessionCredential,
  settleRejectedUserSession,
  type UserSessionMetadata,
} from "./userSessionAccess";

/** token 仅存在于请求栈；每次请求都核对会话作用域。 */
export async function withUserData<T>(
  metadata: UserSessionMetadata,
  run: (api: UserDataApi, token: string) => Promise<T>,
): Promise<T> {
  const credential = await readUserSessionCredential(metadata);
  if (credential.kind !== "ok") throw new UserSessionOperationError("superseded");
  try {
    return await run(userApiProvider.forOrigin(metadata.apiOrigin), credential.accessToken);
  } catch (error) {
    if (isUnauthorizedUserApiError(error)) await settleRejectedUserSession(metadata);
    throw error;
  }
}
