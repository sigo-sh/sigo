import { ipcMain, safeStorage, type IpcMainInvokeEvent } from "electron";

import { DESKTOP_AGENT_KEY_CHANNELS } from "@sigla/desktop-bridge";

import { AGENT_KEYS_FILE, createAgentKeyVault, type AgentKeyVaultGuard } from "./agentKeyVault";
import { isAppUrl } from "./navigation";
import { userDataFile } from "./userDataFiles";

/**
 * 注册 agent 私钥金库的 IPC handler（ADR-0210 §4）。只认渲染层自己 origin 的主 frame 发来的调用——
 * 子 frame（第三方 iframe）或被导航走的页面拿不到私钥。🔴 在 `app.whenReady()` 之后调用（`safeStorage` 要 ready）。
 * `guard` = 防换钥（ADR-0277 §10，`safeStorageGuard.ts`）。
 */
export function installAgentKeyVault(appOrigin: string, guard: AgentKeyVaultGuard): void {
  const vault = createAgentKeyVault({
    cipher: {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plaintext) => safeStorage.encryptString(plaintext),
      decrypt: (ciphertext) => safeStorage.decryptString(ciphertext),
    },
    file: userDataFile(AGENT_KEYS_FILE),
    guard,
  });

  const assertTrustedSender = (event: IpcMainInvokeEvent) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent !== null || !isAppUrl(frame.url, appOrigin))
      throw new Error("agent key vault: untrusted sender");
  };

  ipcMain.handle(DESKTOP_AGENT_KEY_CHANNELS.get, (event, slot: unknown) => {
    assertTrustedSender(event);
    return vault.get(slot as string);
  });
  ipcMain.handle(DESKTOP_AGENT_KEY_CHANNELS.set, (event, slot: unknown, privateKey: unknown) => {
    assertTrustedSender(event);
    return vault.set(slot as string, privateKey as string);
  });
  ipcMain.handle(DESKTOP_AGENT_KEY_CHANNELS.delete, (event, slot: unknown) => {
    assertTrustedSender(event);
    return vault.delete(slot as string);
  });
}
