// Read the user's connected services from scripts on the Sigla cloud computer (ADR-0300 §2).
//
//   const sigla = require("sigla");
//   const tools = await sigla.listTools();
//   const pages = await sigla.call("notion__search_pages", { query: "trading journal" });
//
// Only read tools this bot may use are available; credentials never enter the computer. Each call is tied to the
// running computer__exec command (SIGLA_EXEC_ID) and stops working when that command ends.
"use strict";

const BASE_URL = "http://connectors.sigla.internal";
const EXEC_HEADER = "X-Sigla-Exec-Id";

class SiglaError extends Error {
  constructor(code, message, status) {
    super(`${code}: ${message}`);
    this.name = "SiglaError";
    this.code = code;
    this.status = status;
  }
}

async function request(method, path, payload) {
  const execId = process.env.SIGLA_EXEC_ID ?? "";
  if (execId === "") {
    throw new SiglaError(
      "exec_expired",
      "SIGLA_EXEC_ID is not set: run this from a computer__exec command.",
    );
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { [EXEC_HEADER]: execId, "Content-Type": "application/json" },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  let body = {};
  try {
    body = await response.json();
  } catch {
    body = {};
  }
  if (!response.ok) {
    throw new SiglaError(
      String(body.error ?? "internal"),
      String(body.message ?? `HTTP ${response.status}`),
      response.status,
    );
  }
  return body;
}

/** The read tools this bot may call: name, connector, description, inputSchema, connections. */
async function listTools() {
  return (await request("GET", "/v1/tools")).tools;
}

/** Call a read tool; resolves to its result. Pass `connection` in args when the bot has more than one. */
async function call(tool, args = {}) {
  return (await request("POST", "/v1/call", { tool, args })).result;
}

module.exports = { SiglaError, call, listTools };
