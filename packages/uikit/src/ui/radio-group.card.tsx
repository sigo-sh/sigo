import { Row, type ComponentCard } from "../card";
import { Label } from "./label";
import { RadioGroup, RadioGroupItem } from "./radio-group";

export const card: ComponentCard = {
  name: "RadioGroup",
  group: "Inputs",
  height: 180,
  render: () => (
    <div>
      <Row label="vertical">
        <RadioGroup defaultValue="cross">
          {["cross", "isolated"].map((v) => (
            <div key={v} className="flex items-center gap-2">
              <RadioGroupItem value={v} id={`card-radio-${v}`} />
              <Label htmlFor={`card-radio-${v}`}>
                {v === "cross" ? "Cross margin" : "Isolated margin"}
              </Label>
            </div>
          ))}
        </RadioGroup>
      </Row>
      <Row label="horizontal">
        <RadioGroup defaultValue="gtc" className="flex gap-4">
          {["gtc", "ioc", "alo"].map((v) => (
            <div key={v} className="flex items-center gap-2">
              <RadioGroupItem value={v} id={`card-radio-tif-${v}`} />
              <Label htmlFor={`card-radio-tif-${v}`}>{v.toUpperCase()}</Label>
            </div>
          ))}
        </RadioGroup>
      </Row>
      <Row label="state">
        <RadioGroup defaultValue="a" className="flex gap-4">
          <RadioGroupItem value="a" disabled aria-label="Disabled on" />
          <RadioGroupItem value="b" disabled aria-label="Disabled off" />
          <RadioGroupItem value="c" aria-invalid aria-label="Invalid" />
        </RadioGroup>
      </Row>
    </div>
  ),
};
