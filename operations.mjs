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

/* ---------- What-if edits ---------- */

// Returns a copy of the scenario with the manager's what-if edits applied.
// edits = { budget, quoteEta: {id: "YYYY-MM-DDTHH:MM"}, orderDue: {id: "..."} }
export function applyEdits(scenario, edits = {}) {
  const copy = structuredClone(scenario);
  if (Number.isFinite(edits.budget)) copy.budget = edits.budget;
  for (const quote of copy.quotes) if (edits.quoteEta?.[quote.id]) quote.eta = edits.quoteEta[quote.id];
  for (const order of copy.orders) if (edits.orderDue?.[order.id]) order.due = edits.orderDue[order.id];
  return copy;
}

/* ---------- Recovery planning ---------- */

// Quote source can be a warehouse (limited by its stock) or an outside supplier (capacity only).
function sourceStock(scenario, quote) {
  const site = scenario.locations.find(location => location.id === quote.source);
  return site ? site.stock : Infinity;
}

export const strategies = {
  pickups: { label: "Keep the most pickups", note: "Counts orders. A small order counts the same as a big one." },
  units: { label: "Keep the most units", note: "Counts units promised. Favours big orders, even if that drops more small ones." },
  earliest: { label: "Earliest deadlines first", note: "Saves the soonest promises before later ones, even if fewer orders survive overall." },
};

function score(strategy, outcome, protectedIds, baseline) {
  const saved = outcome.saved;
  const savedIds = new Set(saved.map(order => order.id));
  const protectedSaved = saved.filter(order => protectedIds.has(order.id)).length;
  const units = saved.reduce((sum, order) => sum + order.units, 0);
  if (strategy === "units") return [protectedSaved, units, saved.length, -outcome.cost];
  if (strategy === "earliest") {
    const ordered = baseline.filter(order => order.atRisk).map(order => (savedIds.has(order.id) ? 1 : 0));
    return [protectedSaved, ...ordered, -outcome.cost];
  }
  return [protectedSaved, saved.length, units, -outcome.cost];
}

function better(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// Exhaustive search over how many units to buy on each route and for each shop.
// Fine for a handful of routes; the search is pruned by stock, capacity, budget and real shop demand.
export function planRecovery(scenario, cancelled, strategy = "pickups", options = {}) {
  const protectedIds = new Set(options.protectedIds ?? []);
  const existing = options.existing ?? [];
  const baseline = pickupBoard(scenario, cancelled, existing);
  const baselineRisk = baseline.filter(order => order.atRisk);
  const demandAt = new Map();
  for (const order of scenario.orders) demandAt.set(order.location, (demandAt.get(order.location) ?? 0) + order.units);

  const lines = [];
  for (const quote of scenario.quotes) for (const location of quote.destinations) lines.push({ quote, location });
  const used = { stock: new Map(), cap: new Map(), shop: new Map() };
  let best = null;

  function evaluate(chosen) {
    const dispatches = chosen.filter(line => line.units > 0).map((line, i) => ({
      id: "PL-" + String(i + 1).padStart(2, "0"), quote: line.quote.id, source: line.quote.source,
      kind: line.quote.kind, location: line.location, units: line.units, eta: line.quote.eta,
      cost: line.units * line.quote.costPerUnit,
    }));
    const board = pickupBoard(scenario, cancelled, [...existing, ...dispatches]);
    const baseById = new Map(baseline.map(order => [order.id, order]));
    const saved = board.filter(order => !order.atRisk && baseById.get(order.id).atRisk);
    const lost = board.filter(order => order.atRisk);
    const cost = dispatches.reduce((sum, item) => sum + item.cost, 0);
    return { dispatches, board, saved, lost, cost };
  }

  function search(index, spend, chosen) {
    if (index === lines.length) {
      const outcome = evaluate(chosen);
      const s = score(strategy, outcome, protectedIds, baseline);
      if (!best || better(s, best.score)) best = { ...outcome, score: s };
      return;
    }
    const { quote, location } = lines[index];
    const stockLeft = sourceStock(scenario, quote) - (used.stock.get(quote.source) ?? 0);
    const capLeft = quote.capacity - (used.cap.get(quote.id) ?? 0);
    const budgetLeft = scenario.budget - spend;
    const afford = quote.costPerUnit > 0 ? Math.floor(budgetLeft / quote.costPerUnit) : Infinity;
    const shopRoom = (demandAt.get(location) ?? 0) - (used.shop.get(location) ?? 0);
    const max = Math.max(0, Math.min(stockLeft, capLeft, afford, shopRoom));
    for (let units = 0; units <= max; units++) {
      used.stock.set(quote.source, (used.stock.get(quote.source) ?? 0) + units);
      used.cap.set(quote.id, (used.cap.get(quote.id) ?? 0) + units);
      used.shop.set(location, (used.shop.get(location) ?? 0) + units);
      search(index + 1, spend + units * quote.costPerUnit, [...chosen, { quote, location, units }]);
      used.stock.set(quote.source, used.stock.get(quote.source) - units);
      used.cap.set(quote.id, used.cap.get(quote.id) - units);
      used.shop.set(location, used.shop.get(location) - units);
    }
  }

  search(0, 0, []);
  return { strategy, ...best, baselineRisk, protectedMissed: [...protectedIds].filter(id => best.lost.some(o => o.id === id)) };
}

// Scenario with stock, route capacity and budget already used by earlier dispatches taken out.
export function residualScenario(scenario, dispatches) {
  const copy = structuredClone(scenario);
  copy.budget -= dispatchSpend(dispatches);
  for (const site of copy.locations) site.stock -= dispatchedUnits(dispatches, "source", site.id);
  for (const quote of copy.quotes) quote.capacity -= dispatchedUnits(dispatches, "quote", quote.id);
  return copy;
}

// Do nothing: the cost of letting the disruption run.
export function noAction(scenario, cancelled, existing = []) {
  const board = pickupBoard(scenario, cancelled, existing);
  return { dispatches: [], board, saved: [], lost: board.filter(order => order.atRisk), cost: 0 };
}

/* ---------- Instructions for people ---------- */

function arrivalsAfter(scenario, cancelled, plan, location, after) {
  const base = scenario.deliveries.filter(d => !deliveryCancelled(d, scenario, cancelled));
  return [...base, ...(plan?.dispatches ?? [])]
    .filter(item => item.location === location && item.eta > after)
    .sort((a, b) => a.eta.localeCompare(b.eta))[0];
}

// One row per pickup the plan cannot save: who to call, what to offer.
export function callList(scenario, cancelled, plan) {
  return plan.lost.map(order => {
    const partial = Math.max(0, Math.min(order.units, order.available));
    const restock = arrivalsAfter(scenario, cancelled, plan, order.location, order.due);
    return {
      id: order.id, location: order.location, units: order.units, due: order.due, short: order.units - order.available,
      partial, restock: restock?.eta ?? null,
    };
  });
}

// Turn an approved plan into slips for the people who carry it out.
export function actionSlips(scenario, plan, name, fmt = value => value.replace("T", " ")) {
  const slips = [];
  for (const item of plan.dispatches) {
    const outside = !scenario.locations.some(location => location.id === item.source);
    slips.push(outside
      ? { team: "Purchasing", id: item.id, text: "Place order with " + item.source + ": " + item.units + " units for " + name(item.location) + ", ETA " + fmt(item.eta) + ". Spend INR " + item.cost + "." }
      : { team: "Warehouse", id: item.id, text: "Pick and send " + item.units + " units from " + name(item.source) + " to " + name(item.location) + " on " + item.quote + ". ETA " + fmt(item.eta) + "." });
    slips.push({ team: name(item.location), id: item.id, text: "Expect " + item.units + " units at " + fmt(item.eta) + ". Hold them for the orders saved by this plan." });
  }
  return slips;
}
