import { Row, type ComponentCard } from "../card";
import { HoldButton } from "./hold-button";

const noop = (): void => undefined;

export const card: ComponentCard = {
  name: "HoldButton",
  group: "Actions",
  height: 240,
  render: () => (
    <div>
      <Row label="progress">
        {[0, 0.35, 0.7, 1].map((p) => (
          <HoldButton key={p} progress={p} variant="primary" onHoldStart={noop} onHoldEnd={noop}>
            Hold to confirm
          </HoldButton>
        ))}
      </Row>
      <Row label="variant">
        <HoldButton progress={0.5} variant="secondary" onHoldStart={noop} onHoldEnd={noop}>
          Hold to send
        </HoldButton>
        <HoldButton progress={0.5} variant="destructive" onHoldStart={noop} onHoldEnd={noop}>
          Hold to close
        </HoldButton>
      </Row>
      <Row label="size">
        {(["small", "regular", "large"] as const).map((s) => (
          <HoldButton key={s} size={s} progress={0.4} onHoldStart={noop} onHoldEnd={noop}>
            {s}
          </HoldButton>
        ))}
      </Row>
      <Row label="state">
        <HoldButton progress={0} disabled onHoldStart={noop} onHoldEnd={noop}>
          Disabled
        </HoldButton>
      </Row>
    </div>
  ),
};
