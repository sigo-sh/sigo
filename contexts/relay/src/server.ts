export {
  linkEnvironment,
  listAccountEnvironments,
  listEnvironmentLinks,
  MAX_ENVIRONMENTS,
  type AccountEnvironment,
  type LinkResult,
  type RelayDatabase,
} from "./infrastructure/environment-links.ts";
export { verifyEnvironmentLinkProof } from "./infrastructure/link-proof.ts";
