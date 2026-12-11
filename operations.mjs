const dayMs = 86_400_000;

export function deliveryCancelled(delivery, scenario, cancelled) {
  if (!cancelled || delivery.supplier !== scenario.supplier || delivery.status !== "scheduled") return false;
  const start = Date.parse(scenario.start + "T00:00Z");
  const dispatch = Date.parse(delivery.dispatch.slice(0, 10) + "T00:00Z");
  const daysSinceStart = (dispatch - start) / dayMs;
  return daysSinceStart >= 0 && daysSinceStart < scenario.days;
}

export function pickupBoard(scenario, cancelled, dispatches = []) {
  const stock = new Map(scenario.locations.map(location => [location.id, location.stock]));
  const deliveries = scenario.deliveries.filter(delivery => !deliveryCancelled(delivery, scenario, cancelled));
  const arrivals = [...deliveries, ...dispatches].sort((a, b) => a.eta.localeCompare(b.eta));
  const orders = [...scenario.orders].sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
  let receipt = 0;

  return orders.map(order => {
    while (receipt < arrivals.length && arrivals[receipt].eta <= order.due) {
      const delivery = arrivals[receipt++];
      stock.set(delivery.location, stock.get(delivery.location) + delivery.units);
    }
    const available = stock.get(order.location);
    const atRisk = available < order.units;
    if (!atRisk) stock.set(order.location, available - order.units);
    return { ...order, atRisk, available };
  });
}

export function timelineDays(scenario, board) {
  const days = new Set(board.map(order => order.due.slice(0, 10)));
  const start = Date.parse(scenario.start + "T00:00Z");
  for (let offset = 0; offset < scenario.days; offset++) {
    days.add(new Date(start + offset * dayMs).toISOString().slice(0, 10));
  }
  return [...days].sort();
}

export function dispatchedUnits(dispatches, field, id) {
  return dispatches.filter(dispatch => dispatch[field] === id)
    .reduce((total, dispatch) => total + dispatch.units, 0);
}

export function dispatchSpend(dispatches) {
  return dispatches.reduce((total, dispatch) => total + dispatch.cost, 0);
}

export function dispatchLimit(scenario, dispatches, quote) {
  const warehouse = scenario.locations.find(location => location.id === quote.source);
  const stock = warehouse.stock - dispatchedUnits(dispatches, "source", quote.source);
  const capacity = quote.capacity - dispatchedUnits(dispatches, "quote", quote.id);
  const budget = scenario.budget - dispatchSpend(dispatches);
  const affordable = quote.costPerUnit > 0 ? Math.floor(budget / quote.costPerUnit) : Infinity;
  return Math.max(0, Math.min(stock, capacity, affordable));
}

export function recordDispatch(scenario, dispatches, quote, location, units) {
  if (!quote.destinations.includes(location)) throw new Error("Select a destination on this route.");
  const limit = dispatchLimit(scenario, dispatches, quote);
  if (!Number.isSafeInteger(units) || units < 1 || units > limit) {
    throw new Error(limit ? "Enter a whole quantity from 1 to " + limit + "." : "No units can be dispatched on this route.");
  }
  return {
    id: "TX-" + String(dispatches.length + 1).padStart(3, "0"),
    quote: quote.id,
    source: quote.source,
    location,
    units,
    eta: quote.eta,
    cost: units * quote.costPerUnit,
  };
}
