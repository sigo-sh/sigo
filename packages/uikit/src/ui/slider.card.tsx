import { Row, type ComponentCard } from "../card";
import { Slider } from "./slider";

export const card: ComponentCard = {
  name: "Slider",
  group: "Inputs",
  height: 190,
  render: () => (
    <div className="max-w-md">
      <Row label="value">
        <div className="w-80">
          <Slider defaultValue={[25]} max={100} thumbAriaLabel="Value" />
        </div>
      </Row>
      <Row label="suffix">
        <div className="w-80 py-3">
          <Slider value={[40]} max={100} valueSuffix="%" thumbAriaLabel="Percent" />
        </div>
      </Row>
      <Row label="range">
        <div className="w-80">
          <Slider defaultValue={[20, 70]} max={100} />
        </div>
      </Row>
      <Row label="steps">
        <div className="w-80">
          <Slider
            defaultValue={[10]}
            min={1}
            max={50}
            step={1}
            valueSuffix="x"
            thumbAriaLabel="Leverage"
          />
        </div>
      </Row>
      <Row label="disabled">
        <div className="w-80">
          <Slider defaultValue={[50]} max={100} disabled />
        </div>
      </Row>
    </div>
  ),
};
