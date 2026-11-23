import type { PublicUserSource } from "@sigla/users";

import { platformRuntime } from "../../boot/platformRuntime";
import { userApiProvider } from "./userApiClient";

export function publicUserSource(): PublicUserSource {
  return { apiOrigin: platformRuntime.api.getBaseUrl() ?? null, api: userApiProvider };
}
