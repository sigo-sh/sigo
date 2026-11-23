import { OutcomeOpenOrder, type OutcomeOpenOrderFields } from "./OutcomeOpenOrder";

export interface OutcomeHistoricalOrderFields extends OutcomeOpenOrderFields {
  readonly status: string;
  readonly statusTimestamp: number;
}

/** HIP-4 historicalOrders 状态事件读投影。 */
export class OutcomeHistoricalOrder extends OutcomeOpenOrder {
  readonly status: string;
  readonly statusTimestamp: number;

  constructor(fields: OutcomeHistoricalOrderFields) {
    super(fields);
    this.status = fields.status;
    this.statusTimestamp = fields.statusTimestamp;
  }
}
