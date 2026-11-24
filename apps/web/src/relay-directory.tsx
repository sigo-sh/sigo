import { useState, type FormEvent } from "react";
import { isAccountKey, isRelayId } from "@herdbeat/relay/contract";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
} from "./ui/index.js";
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
        <Card asChild>
          <section>
            <CardHeader>
              <CardTitle>
                <h1>Environment key changed</h1>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col items-start gap-3">
              <p>
                Use the new key only if you received this connection link
                directly from your Companion. You will need to pair again.
              </p>
              <Button
                type="button"
                variant="primary"
                onClick={() => confirmEnvironmentKey(true)}
              >
                Use new environment key
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => confirmEnvironmentKey(false)}
              >
                Keep saved key
              </Button>
            </CardContent>
          </section>
        </Card>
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
        <Card>
          <CardContent>
            {relay ? (
              <form onSubmit={find}>
                <Label htmlFor="account">Cloud account key</Label>
                <Input
                  id="account"
                  name="account"
                  type="password"
                  required
                  autoComplete="off"
                />
                <Button type="submit" variant="primary" loading={pending}>
                  Find environments
                </Button>
              </form>
            ) : (
              <Alert variant="destructive">
                <AlertDescription>
                  Open the connection link from your Companion.
                </AlertDescription>
              </Alert>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {relay &&
              entries &&
              (entries.length ? (
                <ul>
                  {entries.map(({ id, online }) => (
                    <li key={id}>
                      <code>{id}</code>
                      {" · "}
                      <Badge color={online ? "green" : "default"}>
                        {online ? "Online" : "Offline"}
                      </Badge>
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
                <EmptyState>No environments have connected to this account.</EmptyState>
              ))}
          </CardContent>
        </Card>
      </main>
    </>
  );
}
