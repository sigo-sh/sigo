import { expect, it, vi } from "vitest";

import { environmentClient } from "../environment/environment-api.ts";
import type { HostInputEvent } from "./host-control.ts";
import { InputFlow } from "./terminal-input-flow.ts";
import type { ViewerConnection } from "./terminal-session-types.ts";

it("接管条件尚未就绪时，排队按下的松开跟在同一队列且不触发接管", () => {
  const flow = new InputFlow({
    viewport: () => null,
    panel: () => null,
    visible: () => true,
    setError: vi.fn(),
    setUndelivered: vi.fn(),
    setNotice: vi.fn(),
    syncControl: vi.fn(),
  });
  const acquire = vi.spyOn(flow, "acquire");
  const viewer: ViewerConnection = {
    client: environmentClient({ via: "local", environmentId: "pending-key" }),
    signal: new AbortController().signal,
    visible: true,
    visibilityRevision: 1,
    requestedVisibility: true,
    disconnect: vi.fn(),
    observeSize: vi.fn(),
    pendingInput: [],
  };
  const press: HostInputEvent = { key: { code: "KeyA", mods: 0, action: "press" } };
  const repeat: HostInputEvent = { key: { code: "KeyA", mods: 0, action: "repeat" } };
  const release: HostInputEvent = { key: { code: "KeyA", mods: 0, action: "release" } };

  flow.sendRaw(viewer, "", undefined, release);
  flow.sendRaw(viewer, "a", undefined, repeat);
  flow.sendRaw(viewer, "a", undefined, press);
  flow.sendRaw(viewer, "a", undefined, repeat);
  flow.sendRaw(viewer, "", undefined, release);
  flow.sendRaw(viewer, "a", undefined, repeat);
  flow.sendRaw(viewer, "", undefined, release);

  expect(acquire).toHaveBeenCalledTimes(1);
  expect(viewer.pendingInput).toEqual([
    { value: "a", event: press },
    { value: "a", event: repeat },
    { value: "", event: release },
  ]);
});
