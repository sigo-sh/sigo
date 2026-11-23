export type SpotOrderAuthority =
  | { readonly status: "unknown" }
  | { readonly status: "rejected"; readonly reason: string }
  | {
      readonly status: "existing";
      readonly orderStatus: string;
      readonly oid: number;
      readonly remainingSize: string;
    };
