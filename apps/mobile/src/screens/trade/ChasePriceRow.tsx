// 「当前追价价」只读行（SIGLA-494）——价来自共享 `decideChasePrice` 对真实 BBO 的裁决，
// 壳只格式化。盘口 grouping 是展示偏好，绝不参与本行取数（AC 明文）。
import { Trans } from "@lingui/react/macro";

import { Row } from "../../ui";

export function ChasePriceRow({
  price,
  testID,
}: {
  readonly price: string;
  readonly testID: string;
}) {
  return (
    <Row
      size="xs"
      mono={false}
      label={<Trans>Current chase price</Trans>}
      value={price}
      testID={testID}
    />
  );
}
