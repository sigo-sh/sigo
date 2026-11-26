// notifications context（推送网关）在共享 D1 库里拥有的表。由 apps/relay 汇总后交给 drizzle-kit 生成迁移。
export {
  liveActivityInstallations,
  liveActivityReports,
  pushCredentialForwards,
  pushCredentialReports,
  pushCredentials,
  pushForwards,
  pushInstallations,
  pushRegistrations,
} from "./gateway/schema.ts";
