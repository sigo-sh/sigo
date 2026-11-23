import { Row, type ComponentCard } from "../card";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "./input-otp";

export const card: ComponentCard = {
  name: "InputOTP",
  group: "Inputs",
  height: 190,
  render: () => (
    <div>
      <Row label="grouped">
        <InputOTP maxLength={6} defaultValue="123">
          <InputOTPGroup>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <InputOTPSlot key={i} index={i} />
            ))}
          </InputOTPGroup>
        </InputOTP>
      </Row>
      <Row label="separator">
        <InputOTP maxLength={6} defaultValue="1234">
          <InputOTPGroup>
            {[0, 1, 2].map((i) => (
              <InputOTPSlot key={i} index={i} />
            ))}
          </InputOTPGroup>
          <InputOTPSeparator />
          <InputOTPGroup>
            {[3, 4, 5].map((i) => (
              <InputOTPSlot key={i} index={i} />
            ))}
          </InputOTPGroup>
        </InputOTP>
      </Row>
      <Row label="separated">
        <InputOTP maxLength={4} defaultValue="12">
          <InputOTPGroup className="gap-2">
            {[0, 1, 2, 3].map((i) => (
              <InputOTPSlot key={i} index={i} variant="separated" />
            ))}
          </InputOTPGroup>
        </InputOTP>
        <InputOTP maxLength={4} disabled defaultValue="12">
          <InputOTPGroup className="gap-2">
            {[0, 1, 2, 3].map((i) => (
              <InputOTPSlot key={i} index={i} variant="separated" />
            ))}
          </InputOTPGroup>
        </InputOTP>
      </Row>
    </div>
  ),
};
