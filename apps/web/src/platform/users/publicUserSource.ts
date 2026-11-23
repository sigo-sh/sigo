import type { PublicUserSource } from "@sigla/users";
import { createUserApi } from "@sigla/users/shell";

import { apiBaseUrl } from "../shell/env";

const api = createUserApi({});

export function publicUserSource(): PublicUserSource {
  return { apiOrigin: apiBaseUrl ?? window.location.origin, api };
}
