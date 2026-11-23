import { Row, Stage, type ComponentCard } from "../card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

const markets = ["BTC-PERP", "ETH-PERP", "HYPE-PERP", "SOL-PERP"];

export const card: ComponentCard = {
  name: "Select",
  group: "Inputs",
  height: 330,
  render: () => (
    <div className="flex flex-wrap items-start gap-8">
      <div>
        <Row label="trigger">
          <Select defaultValue="ETH-PERP">
            <SelectTrigger variant="bordered" size="default" className="w-44">
              <SelectValue placeholder="Market" />
            </SelectTrigger>
            <SelectContent>
              {markets.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select defaultValue="ETH-PERP" disabled>
            <SelectTrigger variant="bordered" size="default" className="w-44">
              <SelectValue placeholder="Market" />
            </SelectTrigger>
          </Select>
        </Row>
        <Row label="variant">
          {(["unstyled", "bordered", "filled"] as const).map((variant) => (
            <Select key={variant} defaultValue="BTC-PERP">
              <SelectTrigger variant={variant} size="default" className="w-40">
                <SelectValue placeholder="Market" />
              </SelectTrigger>
              <SelectContent>
                {markets.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}
        </Row>
        <Row label="sm">
          <Select defaultValue="BTC-PERP">
            <SelectTrigger variant="bordered" size="sm" className="w-44">
              <SelectValue placeholder="Market" />
            </SelectTrigger>
            <SelectContent>
              {markets.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
      </div>
      {/* 打开态：Stage 作 portal 挂载点 */}
      <Stage width={420} height={250}>
        <div className="p-4">
          <Select open defaultValue="ETH-PERP">
            <SelectTrigger variant="bordered" size="default" className="w-44">
              <SelectValue placeholder="Market" />
            </SelectTrigger>
            <SelectContent>
              {markets.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </Stage>
    </div>
  ),
};
