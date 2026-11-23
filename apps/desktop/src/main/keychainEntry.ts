/**
 * Electron `safeStorage` 在 macOS 上的 Keychain 条目（ADR-0277 §10）：service `<App> Safe Storage`、
 * account `<App> Key`，`<App>` = 包内 package.json 的 `productName`（与 userData 目录同名）。
 */
export function safeStorageKeychainEntry(appName: string): { service: string; account: string } {
  return { service: `${appName} Safe Storage`, account: `${appName} Key` };
}

/**
 * 从 `security find-generic-password`（不带 `-w`，只读属性、不弹框）的输出里取条目创建时间 `cdat`
 * （形如 `20261110080000Z`）。读不到返回 `null`。
 */
export function parseKeychainCreationDate(stdout: string): string | null {
  return /"cdat"<timedate>=\S+\s+"(\d{14}Z)/.exec(stdout)?.[1] ?? null;
}
