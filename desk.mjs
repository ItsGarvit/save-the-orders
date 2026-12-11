import {
  deliveryCancelled, pickupBoard, timelineDays, dispatchedUnits, dispatchSpend, dispatchLimit, recordDispatch,
  applyEdits, planRecovery, noAction, residualScenario, callList, actionSlips, strategies,
} from "./operations.mjs";

export { deliveryCancelled, pickupBoard };

const timeZone = "Asia/Kolkata";
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone });
const dateTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone,
});
const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone });
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const localDate = value => new Date((value.includes("T") ? value : value + "T00:00") + "+05:30");
const when = value => dateTime.format(localDate(value));

function el(tag, style, ...children) {
  const element = document.createElement(tag);
  if (style) element.className = style;
  element.append(...children);
  return element;
}

function button(label, style) {
  const control = el("button", style, label);
  control.type = "button";
  return control;
}

function panel(title, ...children) {
  return el("section", "panel", el("h2", "panel-title", title), ...children);
}

function table(headers, rows, label, style = "") {
  const head = el("thead", "", el("tr", "", ...headers.map(header => {
    const cell = el("th", "", header);
    cell.scope = "col";
    return cell;
  })));
  const grid = el("table", style, head, el("tbody", "", ...rows));
  const scroll = el("div", "table-scroll", grid);
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", label);
  return scroll;
}

function badge(label, tone) {
  return el("span", "status " + tone, label);
}

function pickupStatus(order) {
  return order.atRisk ? badge("Short " + (order.units - order.available), "risk") : badge("Covered", "covered");
}

function listing(items, emptyText) {
  if (!items.length) return el("p", "empty", emptyText);
  return el("ul", "ledger", ...items.map(item => el("li", "", ...item)));
}

function heading(title, info, control) {
  return el("div", "page-heading", el("div", "", el("h1", "", title), el("p", "muted", info)), ...(control ? [control] : []));
}

function selector(id, options, value) {
  const select = el("select", "", ...options.map(({ id, name }) => {
    const option = el("option", "", name);
    option.value = id;
    return option;
  }));
  select.id = id;
  select.value = value;
  return select;
}

function field(caption, control) {
  const label = el("label", "", caption);
  label.htmlFor = control.id;
  return el("div", "field", label, control);
}

function shortageTimeline(scenario, shops, board) {
  const days = timelineDays(scenario, board);
  const headers = ["Shop", ...days.map(value => {
    const stamp = localDate(value);
    return el("div", "day-label", el("span", "", day.format(stamp)), el("strong", "", date.format(stamp)));
  })];
  const rows = shops.map(shop => {
    const orders = board.filter(order => order.location === shop.id);
    const location = el("th", "location", shop.name);
    location.scope = "row";
    return el("tr", "", location, ...days.map(value => {
      const pickups = orders.filter(order => order.due.slice(0, 10) === value);
      return el("td", "day-cell", ...pickups.map(order => el("div", "slot " + (order.atRisk ? "risk" : "covered"),
        el("div", "slot-id", el("strong", "", order.id), el("time", "", order.due.slice(11, 16))),
        el("span", "", order.atRisk ? (order.units - order.available) + " units short" : order.units + " units covered"),
      )));
    }));
  });
  return panel("Shortage timeline", table(headers, rows, "Shortage timeline by shop and date", "timeline"));
}


const inputTime = value => value.slice(0, 16);

function numberField(id, caption, value, min, onChange) {
  const input = el("input", "");
  input.id = id; input.type = "number"; input.min = String(min); input.step = "1"; input.value = String(value);
  input.addEventListener("change", () => { if (input.value !== "" && Number(input.value) >= min) onChange(Number(input.value)); });
  return field(caption, input);
}

function timeField(id, caption, value, onChange) {
  const input = el("input", "");
  input.id = id; input.type = "datetime-local"; input.value = inputTime(value);
  input.addEventListener("change", () => { if (input.value) onChange(input.value); });
  return field(caption, input);
}

function whatIfPanel(context) {
  const { base, scenario, state, refresh } = context;
  const edit = (message, id) => { state.plan = null; state.rejected.clear(); refresh(message, id); };
  const budget = numberField("edit-budget", "Budget (INR)", scenario.budget, 0, value => {
    state.edits.budget = value; edit("Budget changed. Any approved plan was withdrawn, review the options again.", "edit-budget");
  });
  const quoteFields = scenario.quotes.map(quote => timeField("edit-eta-" + quote.id,
    quote.id + " arrival · " + (quote.kind === "backup supplier" ? "backup supplier" : "warehouse route"), quote.eta, value => {
      (state.edits.quoteEta ??= {})[quote.id] = value; edit(quote.id + " arrival changed. Plan withdrawn, review again.", "edit-eta-" + quote.id);
    }));
  const orderFields = scenario.orders.map(order => {
    const flag = el("input", ""); flag.type = "checkbox"; flag.id = "protect-" + order.id; flag.checked = state.protectedIds.has(order.id);
    flag.addEventListener("change", () => {
      if (flag.checked) state.protectedIds.add(order.id); else state.protectedIds.delete(order.id);
      edit(order.id + (flag.checked ? " flagged: cannot slip." : " no longer flagged."), flag.id);
    });
    const label = el("label", "protect", flag, " Cannot slip");
    const caption = order.id + " · " + name(context, order.location) + " · " + order.units + " units";
    const due = timeField("edit-due-" + order.id, caption, order.due, value => {
      (state.edits.orderDue ??= {})[order.id] = value; edit(order.id + " deadline changed. Plan withdrawn, review again.", "edit-due-" + order.id);
    });
    due.querySelector("input").setAttribute("aria-label", caption + ", pickup deadline");
    return el("div", "order-edit", due, label);
  });
  const reset = button("Undo all what-if changes", "");
  reset.id = "edits-reset";
  reset.disabled = !Object.keys(state.edits).length;
  reset.addEventListener("click", () => { state.edits = {}; edit("What-if changes cleared.", "edits-reset"); });
  return panel("What if…?", el("p", "panel-note", "Change a budget, an arrival time or a pickup deadline. Everything below recalculates. Flag orders that cannot slip."),
    el("div", "whatif-top", budget, ...quoteFields), el("h3", "whatif-sub", "Pickup deadlines"), el("div", "order-edits", ...orderFields), el("div", "whatif-foot", reset));
}

function name(context, id) { return context.name(id); }

function planCard(context, key, plan, recommended) {
  const { state, refresh } = context;
  const label = key === "none" ? "Do nothing" : strategies[key].label;
  const note = key === "none" ? "Let the disruption run. No spend." : strategies[key].note;
  const approved = state.plan?.key === key;
  const left = money.format(context.scenario.budget - dispatchSpend(state.dispatches) - plan.cost);
  const chips = (orders, tone) => orders.length
    ? el("span", "chips", ...orders.map(order => el("span", "chip " + tone, order.id + " · " + order.units)))
    : el("span", "muted", "none");
  const lines = plan.dispatches.map(item => el("li", "", item.units + " units · " + item.kind + " " + item.quote + " → " + name(context, item.location) +
    " · ETA " + when(item.eta) + " · " + money.format(item.cost)));
  const approve = button(approved ? "Approved" : "Approve this plan", approved ? "" : "primary");
  approve.id = "approve-" + key;
  approve.disabled = approved || key === "none";
  approve.addEventListener("click", () => {
    state.plan = { key, ...plan, approvedAt: new Date().toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }) };
    refresh("Plan approved: " + label + ". Instructions are ready for each team.", approve.id);
    const target = document.getElementById("approved-plan");
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
  });
  const rejection = state.rejected.get(key);
  if (rejection !== undefined) approve.disabled = true;
  let decision = approve;
  if (key !== "none") {
    const reject = button(rejection !== undefined ? "Undo reject" : "Reject", "");
    reject.id = "reject-" + key;
    const reason = el("input", "reject-reason");
    reason.id = "reason-" + key; reason.type = "text"; reason.placeholder = "Reason (optional)";
    reason.maxLength = 120; reason.setAttribute("aria-label", "Reason for rejecting " + label);
    reason.value = rejection ?? "";
    reason.hidden = rejection !== undefined;
    reject.addEventListener("click", () => {
      if (rejection !== undefined) { state.rejected.delete(key); refresh("Rejection undone: " + label + ".", reject.id); return; }
      state.rejected.set(key, reason.value.trim() || "No reason given");
      if (state.plan?.key === key) state.plan = null;
      refresh("Plan rejected: " + label + ". Choose another option or change the what-if inputs.", reject.id);
    });
    decision = el("div", "plan-decision", reason, el("div", "plan-buttons", approve, reject));
  }
  const rejectedNote = rejection !== undefined ? el("p", "rejected-note", "Rejected by planner · " + rejection) : null;
  return el("article", "plan-card" + (approved ? " approved" : "") + (rejection !== undefined ? " rejected" : "") + (recommended ? " recommended" : ""),
    el("h3", "", label), ...(recommended ? [el("span", "tag", "Suggested")] : []), el("p", "muted", note),
    el("div", "plan-row", el("span", "plan-row-label", "Saved"), chips(plan.saved, "covered")),
    el("div", "plan-row", el("span", "plan-row-label", "Not saved"), chips(plan.lost, "risk")),
    el("p", "plan-cost", el("strong", "number", money.format(plan.cost)), " spent · " + left + " budget left"),
    lines.length ? el("ul", "plan-lines", ...lines) : el("p", "muted", "No orders placed."), ...(rejectedNote ? [rejectedNote] : []), decision);
}

function tradeOff(plans) {
  const keys = Object.keys(strategies);
  const signature = key => plans[key].saved.map(order => order.id).join("+");
  const distinct = new Set(keys.map(signature));
  if (distinct.size === 1) return "All three priorities give the same result here. Lower the budget, delay an arrival or flag an order to see them diverge.";
  const parts = keys.map(key => strategies[key].label + " keeps " + (signature(key).replaceAll("+", ", ") || "nothing"));
  return "These priorities disagree. " + parts.join("; ") + ". Choose by what matters: more promises kept, more units delivered, or soonest deadlines safe.";
}

function recoveryPanel(context) {
  const { scenario, state, base, board } = context;
  if (!state.cancelled) return panel("Recovery options", el("p", "empty", "Record the supplier cancellation to see what is at risk and how to recover."));
  const baseline = noAction(scenario, true, state.dispatches);
  if (!baseline.lost.length) return panel("Recovery options", el("p", "empty", "Every pickup is covered. No recovery needed."));
  const residual = residualScenario(scenario, state.dispatches);
  const options = { protectedIds: state.protectedIds, existing: state.dispatches };
  const plans = Object.fromEntries(Object.keys(strategies).map(key => [key, planRecovery(residual, true, key, options)]));
  const keys = Object.keys(strategies);
  const suggested = state.protectedIds.size ? "pickups" : "pickups";
  const protectedMissed = plans[suggested].protectedMissed;
  const warn = protectedMissed.length
    ? el("p", "alert", "Cannot protect " + protectedMissed.join(", ") + " with the current budget, stock and arrival times. Raise the budget or move a deadline.") : null;
  return panel("Recovery options",
    el("p", "panel-note", baseline.lost.length + " pickups at risk. Each option below is the best the stock, route capacity and budget allow for that priority."),
    ...(warn ? [warn] : []),
    el("p", "tradeoff", tradeOff(plans)),
    el("div", "plan-grid", planCard(context, "none", baseline, false), ...keys.map(key => planCard(context, key, plans[key], key === suggested))));
}

function slipsPanel(context, team) {
  const { scenario, state } = context;
  if (!state.plan) return null;
  const slips = actionSlips(scenario, state.plan, context.name, when).filter(slip => !team || slip.team === team);
  const calls = callList(scenario, state.cancelled, state.plan);
  const copyAll = button("Copy instructions", "");
  copyAll.id = "copy-slips";
  copyAll.addEventListener("click", async () => {
    const text = [...slips.map(slip => slip.team + ": " + slip.text),
      ...(team ? [] : calls.map(call => "CALL " + context.name(call.location) + " about " + call.id))].join("\n");
    try { await navigator.clipboard.writeText(text); context.feedback.textContent = "Instructions copied."; }
    catch { context.feedback.textContent = "Copy not available in this browser. Select the text instead."; }
  });
  const rows = slips.map(slip => [el("div", "", el("strong", "", slip.team), el("small", "", slip.id)), el("div", "", slip.text)]);
  const parts = [panel(team ? "Instructions for you · approved " + state.plan.approvedAt : "Approved plan · instructions to pass on",
    listing(rows, "This plan places no orders. Nothing to send."), ...(team ? [] : [copyAll]))];
  parts[0].id = "approved-plan";
  if (!team) parts.push(callPanel(context, calls));
  return parts;
}

function callPanel(context, calls) {
  const rows = calls.map(call => [
    el("div", "", el("strong", "code", call.id), el("small", "", context.name(call.location) + " · " + call.units + " units · promised " + when(call.due))),
    el("div", "ledger-end", el("strong", "", "Call customer"), el("small", "",
      (call.partial ? "Offer " + call.partial + " units now. " : "") + (call.restock ? "Rest can be ready from " + when(call.restock) + "." : "No restock is scheduled. Ask Purchasing."))),
  ]);
  return panel("Call list · pickups this plan cannot save", listing(rows, "No calls needed. This plan saves every pickup."));
}

function purchasingView(context) {
  const { scenario, state, shops, name, board, refresh } = context;
  const risks = board.filter(order => order.atRisk);
  const first = risks[0];
  const toggle = button(state.cancelled ? "Reset supplier status" : "Record supplier cancellation", "primary");
  toggle.id = "supplier-toggle";
  toggle.addEventListener("click", () => {
    state.cancelled = !state.cancelled;
    state.plan = null; state.rejected.clear();
    refresh(state.cancelled ? "Supplier cancellation recorded." : "Original supplier schedule restored.", toggle.id);
  });

  const pips = el("div", "pips", ...board.map((order, index) => {
    const pip = el("span", "pip " + (order.atRisk ? "pip-risk" : "pip-ok"));
    pip.style.setProperty("--i", String(index));
    pip.title = order.id + (order.atRisk ? " at risk" : " covered");
    return pip;
  }));
  pips.setAttribute("aria-hidden", "true");
  const brief = el("div", "brief", el("strong", "brief-count", String(risks.length) + " / " + board.length),
    el("div", "brief-text", el("strong", "", "pickups at risk"), pips,
      el("p", "", first ? "First shortage · " + name(first.location) + " · " + first.id + " · " + when(first.due) +
        " · " + (first.units - first.available) + " units short" : (board.length ? "All scheduled pickups are covered." : "No pickups scheduled."))));
  brief.classList.toggle("has-risk", Boolean(first));
  brief.setAttribute("role", "status");

  const deliveries = scenario.deliveries.map(delivery => [
    el("div", "", el("strong", "code", delivery.id), el("small", "", name(delivery.location))),
    el("div", "ledger-end", badge(deliveryCancelled(delivery, scenario, state.cancelled) ? "Cancelled" : delivery.status,
      deliveryCancelled(delivery, scenario, state.cancelled) ? "risk" : "neutral"),
      el("small", "", delivery.units + " units · " + when(delivery.eta))),
  ]);
  const quotes = scenario.quotes.map(quote => [
    el("div", "", el("strong", "", name(quote.source)), el("small", "", quote.kind + " · " + quote.id),
      el("small", "", quote.destinations.map(name).join(" / "))),
    el("div", "ledger-end", el("strong", "", money.format(quote.costPerUnit) + " / unit"),
      el("small", "", quote.capacity + " total · " + when(quote.eta))),
  ]);

  return [
    heading("Purchasing", scenario.supplier + (state.cancelled ? " · " + scenario.days + "-day dispatch pause" : " · Dispatches scheduled"), toggle),
    brief,
    shortageTimeline(scenario, shops, board),
    whatIfPanel(context),
    recoveryPanel(context),
    ...(slipsPanel(context) ?? []),
    el("div", "columns",
      panel("Supplier deliveries", listing(deliveries, "No supplier deliveries.")),
      panel("Recovery quotes", el("p", "panel-note", money.format(scenario.budget) + " budget · " +
        money.format(dispatchSpend(context.all)) + " dispatched"),
      listing(quotes, "No quotes available."))),
  ];
}

function shopView(context) {
  const { scenario, state, shops, board, name, refresh } = context;
  const shop = shops.find(location => location.id === state.shop);
  if (!shop) return [heading("Shop pickup queue", "No shops in this scenario.")];

  const select = selector("shop-location", shops, shop.id);
  select.addEventListener("change", () => {
    state.shop = select.value;
    refresh("", select.id);
  });
  const orders = board.filter(order => order.location === shop.id);
  const risks = orders.filter(order => order.atRisk).length;
  const rows = orders.map(order => el("tr", "",
    el("td", "code", order.id), el("td", "", when(order.due)),
    el("td", "number", String(order.units)), el("td", "number", String(order.available)),
    el("td", "", pickupStatus(order)),
  ));
  const incoming = context.all.filter(dispatch => dispatch.location === shop.id).map(dispatch => [
    el("div", "", el("strong", "code", dispatch.id), el("small", "", name(dispatch.source))),
    el("div", "ledger-end", el("strong", "", dispatch.units + " units"), el("small", "", "ETA " + when(dispatch.eta))),
  ]);
  return [
    heading("Shop pickup queue", shop.name + " · " + shop.stock + " units at opening", el("div", "inline-field", field("Shop", select))),
    panel("Pickup commitments", el("p", "panel-note", (orders.length - risks) + " covered · " + risks + " at risk"),
      rows.length ? table(["Order", "Pickup deadline", "Units needed", "Available at deadline", "Stock check"],
        rows, shop.name + " pickup commitments") : el("p", "empty", "No pickups for this shop.")),
    panel("Incoming stock", listing(incoming, "Nothing incoming from a plan or manual transfer.")),
    ...(slipsPanel(context, shop.name) ?? []),
  ];
}

function warehouseView(context) {
  const { scenario, state, warehouses, name, refresh, feedback } = context;
  const spend = dispatchSpend(context.all);
  const stockRows = warehouses.map(warehouse => {
    const used = dispatchedUnits(context.all, "source", warehouse.id);
    return el("tr", "", el("td", "", warehouse.name), el("td", "number", String(warehouse.stock)),
      el("td", "number", String(used)), el("td", "number available", String(warehouse.stock - used)));
  });

  const quotes = scenario.quotes.filter(quote => warehouses.some(warehouse => warehouse.id === quote.source) &&
    quote.destinations.length);
  const dispatch = quotes.length
    ? dispatchForm({ scenario, state, name, refresh, feedback, all: context.all }, quotes)
    : el("p", "empty", "No warehouse routes available.");
  const history = context.all.map(item => el("tr", "", el("td", "code", item.id),
    el("td", "", name(item.source)), el("td", "", name(item.location)), el("td", "", when(item.eta)),
    el("td", "number", String(item.units)), el("td", "number", money.format(item.cost))));

  return [
    heading("Warehouse dispatch", scenario.product + " · " + money.format(scenario.budget - spend) + " budget remaining"),
    el("div", "columns warehouse-columns",
      panel("Warehouse stock", table(["Warehouse", "Opening", "Dispatched", "Available"], stockRows, "Warehouse stock")),
      panel("Manual dispatch", dispatch)),
    ...(slipsPanel(context, "Warehouse") ?? []),
    panel("Dispatch log", history.length
      ? table(["Transfer", "Warehouse", "Receiving shop", "ETA", "Units", "Cost"], history, "Dispatch log")
      : el("p", "empty", "No manual dispatches this shift.")),
  ];
}

function dispatchForm({ scenario, state, name, refresh, feedback, all }, quotes) {
  const quote = quotes.find(item => item.id === state.quote) ?? quotes[0];
  state.quote = quote.id;
  if (!quote.destinations.includes(state.destination)) state.destination = quote.destinations[0];
  const route = selector("route", quotes.map(item => ({ id: item.id, name: name(item.source) + " · " + item.id })), quote.id);
  const destination = selector("destination", quote.destinations.map(id => ({ id, name: name(id) })), state.destination);
  route.addEventListener("change", () => {
    state.quote = route.value;
    refresh("", route.id);
  });
  destination.addEventListener("change", () => { state.destination = destination.value; });

  const limit = dispatchLimit(scenario, all, quote);
  const units = el("input", "");
  units.id = "dispatch-units";
  units.type = "number";
  units.min = "1";
  units.max = String(limit);
  units.step = "1";
  units.required = true;
  units.disabled = limit === 0;
  const submit = button("Record dispatch", "primary");
  submit.id = "dispatch-submit";
  submit.type = "submit";
  submit.disabled = limit === 0;

  const form = el("form", "dispatch-form", el("div", "form-fields", field("Route", route),
    field("Receiving shop", destination), field("Units", units)),
  el("p", "muted", "ETA " + when(quote.eta) + " · " + money.format(quote.costPerUnit) + " / unit · " +
    (limit ? "Up to " + limit + " units" : "No units available")), submit);
  form.addEventListener("submit", event => {
    event.preventDefault();
    try {
      const item = recordDispatch(scenario, all, quote, destination.value, units.valueAsNumber);
      item.id = "TX-" + String(state.dispatches.length + 1).padStart(3, "0");
      state.dispatches.push(item);
      refresh(item.id + " recorded · " + item.units + " units to " + name(item.location) + ".",
        dispatchLimit(scenario, [...all, item], quote) ? units.id : route.id);
    } catch (error) {
      feedback.textContent = error.message;
    }
  });
  return form;
}

async function start() {
  const feedback = document.querySelector("#feedback");
  const workspace = document.querySelector("#workspace");
  const switcher = document.querySelector("#switch");
  try {
    const response = await fetch("./data/pickups.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not read data/pickups.json.");
    const scenario = await response.json();
    const shops = scenario.locations.filter(location => location.kind === "shop");
    const warehouses = scenario.locations.filter(location => location.kind === "warehouse");
    const names = new Map(scenario.locations.map(location => [location.id, location.name]));
    const name = id => names.get(id) ?? id;
    const base = scenario;
    const state = { cancelled: false, dispatches: [], shop: shops[0]?.id, edits: {}, protectedIds: new Set(), plan: null, rejected: new Map() };
    const views = { purchasing: purchasingView, shop: shopView, warehouse: warehouseView };

    document.querySelector("#scenario").textContent = scenario.name;
    document.querySelector("#product").textContent = scenario.product;
    const days = timelineDays(scenario, scenario.orders);
    document.querySelector("#date-range").textContent = days.length
      ? date.format(localDate(days[0])) + " – " + date.format(localDate(days.at(-1))) : "";

    function refresh(message = "", focusId) {
      const live = applyEdits(base, state.edits);
      const all = [...state.dispatches, ...(state.plan?.dispatches ?? [])];
      const board = pickupBoard(live, state.cancelled, all);
      const view = views[switcher.value];
      workspace.replaceChildren(...view({ scenario: live, base, state, shops, warehouses, name, board, all, refresh, feedback }));
      feedback.textContent = message;
      clearTimeout(refresh.timer);
      if (message) refresh.timer = setTimeout(() => { if (feedback.textContent === message) feedback.textContent = ""; }, 7000);
      document.body.classList.add("ready");
      if (focusId) document.getElementById(focusId)?.focus();
    }

    const tabs = [...document.querySelectorAll("[data-view]")];
    const syncTabs = () => tabs.forEach(tab => tab.setAttribute("aria-current", tab.dataset.view === switcher.value ? "page" : "false"));
    tabs.forEach(tab => tab.addEventListener("click", () => {
      if (switcher.value === tab.dataset.view) return;
      switcher.value = tab.dataset.view;
      switcher.dispatchEvent(new Event("change"));
    }));

    switcher.value = "purchasing";
    document.body.classList.add("intro");
    setTimeout(() => document.body.classList.remove("intro"), 1400);
    refresh();
    document.querySelector("#context").hidden = false;
    switcher.disabled = false;
    tabs.forEach(tab => { tab.disabled = false; });
    switcher.addEventListener("change", () => { syncTabs(); refresh(); });
  } catch (error) {
    feedback.textContent = "Pickup data did not load. Check data/pickups.json and serve this folder over HTTP.";
    feedback.classList.add("error");
    console.error(error);
  }
}

if (typeof document !== "undefined") start();
