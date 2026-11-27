import { proofMessage, type DeviceProof, type ProofPurpose } from "@sigo/access/contract";

function openDeviceDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("sigo-device", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("keys");
    request.onsuccess = () => resolve(request.result);
    request.addEventListener("error", () => reject(request.error));
  });
}

function readDeviceKey(database: IDBDatabase, scope: string): Promise<CryptoKeyPair | undefined> {
  return new Promise((resolve, reject) => {
    const request = database.transaction("keys").objectStore("keys").get(scope);
    request.onsuccess = () => resolve(request.result);
    request.addEventListener("error", () => reject(request.error));
  });
}

/** 设备钥按 `scope`（服务与环境，见 EnvironmentClient.keyScope）分开存。 */
export async function loadDeviceKey(scope: string): Promise<CryptoKeyPair | undefined> {
  const database = await openDeviceDatabase();
  try {
    return await readDeviceKey(database, scope);
  } finally {
    database.close();
  }
}

export async function getOrCreateDeviceKey(scope: string): Promise<CryptoKeyPair> {
  const database = await openDeviceDatabase();
  try {
    const existing = await readDeviceKey(database, scope);
    if (existing) return existing;

    const generated = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    );
    return await new Promise((resolve, reject) => {
      // 生成密钥期间另一标签页也可能完成创建。在读写事务中选定同一把密钥。
      const transaction = database.transaction("keys", "readwrite");
      const store = transaction.objectStore("keys");
      const request = store.get(scope);
      let key = generated;
      request.onsuccess = () => {
        if (request.result) key = request.result;
        else store.add(generated, scope);
      };
      transaction.oncomplete = () => resolve(key);
      transaction.addEventListener("abort", () => reject(transaction.error));
    });
  } finally {
    database.close();
  }
}

/** 设备公钥的 JWK 坐标（证明与 grant 承诺里出示的同一把）。 */
export async function devicePublicKey(keys: CryptoKeyPair): Promise<DeviceProof["key"]> {
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  if (!jwk.x || !jwk.y) throw new Error("Invalid browser device key.");
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
}

export async function signChallenge(
  keys: CryptoKeyPair,
  purpose: ProofPurpose,
  challenge: string,
): Promise<DeviceProof> {
  const key = await devicePublicKey(keys);
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keys.privateKey,
    new TextEncoder().encode(proofMessage(purpose, challenge)),
  );
  const encoded = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return {
    challenge,
    key,
    signature: encoded,
  };
}
