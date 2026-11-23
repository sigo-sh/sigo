import { useState, type FormEvent } from "react";
import { isAccountKey, isRelayId } from "@herdbeat/relay/contract";
import {
  confirmEnvironmentKey,
  pinnedKey,
  relayHref,
  saveAccountKey,
} from "./relay-route.js";

interface Entry {
  id: string;
  online: boolean;
}

function isEntry(value: unknown): value is Entry {
  return (
    typeof value === "object" &&
    !!value &&
    "id" in value &&
    isRelayId(value.id) &&
    "online" in value &&
    typeof value.online === "boolean"
  );
}

export function ConfirmEnvironmentKey() {
  return (
    <>
      <header>Herdbeat</header>
      <main>
        <section>
          <h1>Environment key changed</h1>
          <p>
            Use the new key only if you received this connection link directly
            from your Companion. You will need to pair again.
          </p>
          <button type="button" onClick={() => confirmEnvironmentKey(true)}>
            Use new environment key
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => confirmEnvironmentKey(false)}
          >
            Keep saved key
          </button>
        </section>
      </main>
    </>
  );
}

export function RelayDirectory({ relay }: { relay: URL | undefined }) {
  const [entries, setEntries] = useState<Entry[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!relay) return;
    const key = new FormData(event.currentTarget).get("account");
    if (!isAccountKey(key)) {
      setError("Enter a valid cloud account key.");
      return;
    }
    event.currentTarget.reset();
    setPending(true);
    setError("");
    try {
      const response = await fetch(new URL("/v1/environments", relay), {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });
      if (response.status === 401) {
        setEntries(undefined);
        setError("The relay did not accept this cloud account key.");
        return;
      }
      if (!response.ok) throw new Error("Relay unavailable.");
      const value: unknown = await response.json();
      if (!Array.isArray(value) || !value.every(isEntry))
        throw new Error("Invalid directory.");
      saveAccountKey(relay, key);
      setEntries(value);
    } catch {
      setError("Could not load environments from the relay.");
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <header>Herdbeat</header>
      <main>
        <h1>Remote environments</h1>
        {relay && (
          <p>
            Relay <code>{relay.host}</code>
          </p>
        )}
        <section>
          {relay ? (
            <form onSubmit={find}>
              <label htmlFor="account">Cloud account key</label>
              <input
                id="account"
                name="account"
                type="password"
                required
                autoComplete="off"
              />
              <button disabled={pending}>Find environments</button>
            </form>
          ) : (
            <p role="alert">Open the connection link from your Companion.</p>
          )}
          {error && <p role="alert">{error}</p>}
          {relay &&
            entries &&
            (entries.length ? (
              <ul>
                {entries.map(({ id, online }) => (
                  <li key={id}>
                    <code>{id}</code>
                    {" · "}
                    {online ? "Online" : "Offline"}
                    {" · "}
                    {pinnedKey(relay, id) ? (
                      <a href={relayHref(relay, id)}>Open environment</a>
                    ) : (
                      "Open the connection link from your Companion to verify this environment."
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No environments have connected to this account.</p>
            ))}
        </section>
      </main>
    </>
  );
}
