import type {
  AnyOrderTicketIntent,
  OrderTicketDraft,
  OrderTicketExclusiveInvariant,
  OrderTicketReducerConfig,
  ResolvedOrderSizeInput,
} from "./types";

function replaceSizeInput<
  State extends OrderTicketDraft<OrderType, SizeBasis, TimeInForce>,
  OrderType,
  SizeBasis extends PropertyKey,
  TimeInForce,
>(
  state: State,
  sizeBases: ReadonlyArray<SizeBasis>,
  input: ResolvedOrderSizeInput<SizeBasis>,
): State {
  const sizeInputs: Record<SizeBasis, string> = { ...state.sizeInputs };
  for (const basis of sizeBases) sizeInputs[basis] = "";
  sizeInputs[input.basis] = input.value;
  return { ...state, orderBasis: input.basis, sizeInputs };
}

function applyExclusiveInvariant<State>(
  current: State,
  next: State,
  invariant: OrderTicketExclusiveInvariant<State>,
): State {
  if (!invariant.left.isEnabled(next) || !invariant.right.isEnabled(next)) return next;

  const leftWasEnabled = invariant.left.isEnabled(current);
  const rightWasEnabled = invariant.right.isEnabled(current);
  if (!leftWasEnabled && rightWasEnabled) return invariant.right.setEnabled(next, false);
  if (leftWasEnabled && !rightWasEnabled) return invariant.left.setEnabled(next, false);
  return invariant.tieWinner === "left"
    ? invariant.right.setEnabled(next, false)
    : invariant.left.setEnabled(next, false);
}

export function createOrderTicketReducer<
  State extends OrderTicketDraft<OrderType, SizeBasis, TimeInForce>,
  OrderType,
  SizeBasis extends PropertyKey,
  TimeInForce,
  BookLevel,
  Preferences,
  ExtensionIntent extends { readonly type: string },
>(
  config: OrderTicketReducerConfig<
    State,
    OrderType,
    SizeBasis,
    TimeInForce,
    BookLevel,
    Preferences,
    ExtensionIntent
  >,
): (
  state: State,
  intent: AnyOrderTicketIntent<
    OrderType,
    SizeBasis,
    TimeInForce,
    BookLevel,
    Preferences,
    ExtensionIntent
  >,
) => State {
  return (state, intent) => {
    let next: State;
    if (config.isExtensionIntent(intent)) {
      next = config.reduceExtension(state, intent);
    } else {
      switch (intent.type) {
        case "chooseSide":
          next = { ...state, side: intent.side };
          break;
        case "switchOrderType":
          next = {
            ...state,
            orderType: intent.orderType,
            timeInForce: config.resolveTimeInForceForOrderType(state, intent.orderType),
          };
          break;
        case "enterPrice":
          next = { ...state, price: intent.value };
          break;
        case "enterSize":
          next = replaceSizeInput(state, config.sizeBases, {
            basis: state.orderBasis,
            value: intent.value,
          });
          break;
        case "switchSizeBasis": {
          const value = config.resolveSizeBasisInput(state, intent.basis);
          next =
            value === null
              ? state
              : replaceSizeInput(state, config.sizeBases, { basis: intent.basis, value });
          break;
        }
        case "applySizeRatio": {
          const input = config.resolveSizeRatio(state, intent.ratio);
          next = input === null ? state : replaceSizeInput(state, config.sizeBases, input);
          break;
        }
        case "takeBookLevel": {
          const resolved = config.resolveBookLevel(state, intent.level);
          if (resolved === null) {
            next = state;
            break;
          }
          const withPrice = {
            ...state,
            price: resolved.price,
            orderType: config.limitOrderTypeFor(state.orderType),
          };
          next =
            resolved.size === undefined
              ? withPrice
              : replaceSizeInput(withPrice, config.sizeBases, resolved.size);
          break;
        }
        case "setTimeInForce":
          next = { ...state, timeInForce: intent.timeInForce };
          break;
        case "restorePreferences": {
          next = config.restorePreferences(state, intent.preferences);
          // 偏好里的数量单位与主动切档同一条换算路径；换算被拒则草稿保持原口径。
          const basis = config.restoreSizeBasis?.(next, intent.preferences) ?? null;
          if (basis === null || basis === next.orderBasis) break;
          const value = config.resolveSizeBasisInput(next, basis);
          if (value !== null) next = replaceSizeInput(next, config.sizeBases, { basis, value });
          break;
        }
        case "clearAfterSubmit":
          next = config.clearAfterSubmit(state);
          break;
      }
    }

    for (const invariant of config.resetInvariants ?? []) {
      if (invariant.shouldReset(state, intent, next)) next = invariant.reset(next);
    }
    for (const invariant of config.exclusiveInvariants ?? []) {
      next = applyExclusiveInvariant(state, next, invariant);
    }
    return next;
  };
}
