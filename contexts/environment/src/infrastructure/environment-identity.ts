import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function loadEnvironmentId(directory: string): string {
  const database = new DatabaseSync(join(directory, "environment.sqlite"));
  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS environment (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1), id TEXT NOT NULL
      );
    `);
    database
      .prepare("INSERT OR IGNORE INTO environment VALUES (1, ?)")
      .run(randomUUID());
    const id = database
      .prepare("SELECT id FROM environment WHERE singleton = 1")
      .get()?.id;
    if (typeof id !== "string")
      throw new Error("Environment identity unavailable.");
    return id;
  } finally {
    database.close();
  }
}
