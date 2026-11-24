// accounts context 在共享 D1 库里拥有的表。由 apps/relay 汇总后交给 drizzle-kit 生成迁移。
export {
  accountIdentities,
  accounts,
  accountSessions,
  authVerifications,
  deviceAuthorizations,
  rateLimits,
  signingKeys,
} from "./infrastructure/schema.ts";
