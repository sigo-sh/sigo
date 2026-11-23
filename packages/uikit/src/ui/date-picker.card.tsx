import { Row, type ComponentCard } from "../card";
import { DatePicker, DateRangePicker } from "./date-picker";

// 弹层由触发器点击打开（组件内部持有 open 状态），卡里摆触发器各形态；日历面板见 Calendar 卡
const day = new Date(2026, 10, 5);

export const card: ComponentCard = {
  name: "DatePicker",
  group: "Inputs",
  height: 150,
  render: () => (
    <div>
      <Row label="date">
        <DatePicker triggerClassName="w-56" />
        <DatePicker triggerClassName="w-56" value={day} />
        <DatePicker triggerClassName="w-56" value={day} showTime showFooter />
        <DatePicker triggerClassName="w-56" disabled />
      </Row>
      <Row label="range">
        <DateRangePicker triggerClassName="w-64" />
        <DateRangePicker
          triggerClassName="w-64"
          value={{ from: new Date(2026, 10, 3), to: new Date(2026, 10, 12) }}
          clearable
        />
        <DateRangePicker triggerClassName="w-64" disabled />
      </Row>
    </div>
  ),
};
