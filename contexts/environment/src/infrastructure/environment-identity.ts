import { randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { normalizeComputerName } from "../contract.ts";

export function loadEnvironmentId(directory: string): string {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if ((statSync(directory).mode & 0o077) !== 0)
    throw new Error("The Sigo state directory must be private (mode 0700).");
  const database = new DatabaseSync(join(directory, "environment.sqlite"));
  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS environment (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1), id TEXT NOT NULL
      );
    `);
    database.prepare("INSERT OR IGNORE INTO environment VALUES (1, ?)").run(randomUUID());
    const id = database.prepare("SELECT id FROM environment WHERE singleton = 1").get()?.id;
    if (typeof id !== "string") throw new Error("Environment identity unavailable.");
    return id;
  } finally {
    database.close();
  }
}

/** Name of this Computer: hostname. Shared source for Account linking, adding a mobile device, and sidebar Computer groups. */
export function environmentName(): string {
  return normalizeComputerName(hostname());
}
