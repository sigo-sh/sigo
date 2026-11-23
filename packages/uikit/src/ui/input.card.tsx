import { Search } from "lucide-react";

import { Row, type ComponentCard } from "../card";
import { Input } from "./input";

const sizes = ["xs", "sm", "md", "lg"] as const;

export const card: ComponentCard = {
  name: "Input",
  group: "Inputs",
  height: 420,
  render: () => (
    <div>
      <Row label="size">
        {sizes.map((size) => (
          <div key={size} className="w-48">
            <Input size={size} placeholder={size} />
          </div>
        ))}
      </Row>
      <Row label="variant">
        {(["default", "inside", "order", "bare"] as const).map((variant) => (
          <div key={variant} className="w-48">
            <Input variant={variant} placeholder={variant} />
          </div>
        ))}
      </Row>
      <Row label="align">
        <div className="w-48">
          <Input align="center" defaultValue="Centered" />
        </div>
        <div className="w-48">
          <Input leftIcon={<Search />} placeholder="Search markets" />
        </div>
        <div className="w-48">
          <Input
            suffix={<span className="text-label text-muted-foreground">USDC</span>}
            defaultValue="125.00"
          />
        </div>
      </Row>
      <Row label="state">
        <div className="w-56">
          <Input label="Label" hint="Helper text" placeholder="With hint" />
        </div>
        <div className="w-56">
          <Input label="Amount" error="Insufficient balance" defaultValue="9999" />
        </div>
        <div className="w-48">
          <Input destructive defaultValue="Destructive" />
        </div>
        <div className="w-48">
          <Input disabled defaultValue="Disabled" />
        </div>
      </Row>
    </div>
  ),
};
