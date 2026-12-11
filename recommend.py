"""Recommend recovery actions for flagged stock lines, using data/lane_quotes.csv.

For every stock line that runs short, each quoted route (transfer from another warehouse,
or an order from an alternate supplier) is tried: how many units are needed, when would they
arrive, what do they cost, and how many missed units remain? The planner then approves or
rejects each option on the dashboard.

Assumptions (also shown on the dashboard):
  * the decision is made on day 1 of the scenario, so a route with transit_days = N arrives on day 1 + N;
  * a transfer may only use stock the source warehouse does not need itself (its lowest projected
    closing stock over the window, under the same demand forecast);
  * alternate suppliers are not affected by the disruption and can supply up to the quoted capacity.
"""
import csv
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path

from projection import run_balance


@dataclass(frozen=True)
class Part:
    route: str            # "transfer" or "alternate"
    source: str           # warehouse or supplier code
    source_name: str
    units: int
    arrival_day: int
    arrival_date: object
    cost: int


@dataclass(frozen=True)
class Option:
    id: str
    label: str
    parts: tuple
    missed_before: int
    missed_after: int
    note: str

    @property
    def units(self):
        return sum(part.units for part in self.parts)

    @property
    def cost(self):
        return sum(part.cost for part in self.parts)

    @property
    def arrival_day(self):
        return max((part.arrival_day for part in self.parts), default=0)

    @property
    def arrival_date(self):
        return max((part.arrival_date for part in self.parts), default=None)

    @property
    def saved(self):
        return self.missed_before - self.missed_after


@dataclass
class Recommendation:
    warehouse: str
    product: str
    first_short: int
    missed: int
    options: list = field(default_factory=list)


def read_quotes(path):
    path = Path(path)
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return [
            {
                "warehouse": row["warehouse"].strip(),
                "product": row["product"].strip(),
                "route": row["route"].strip(),
                "source": row["source"].strip(),
                "capacity": int(row["capacity"]),
                "transit_days": int(row["transit_days"]),
                "rupees_per_unit": int(row["rupees_per_unit"]),
            }
            for row in csv.DictReader(stream)
        ]


class _Receipts(dict):
    # run_balance indexes receipts[...] directly; missing days mean zero units.
    def __missing__(self, key):
        return 0


def missed_with_extra(network, scenario, projection, key, extras):
    """Shortage that remains if extras = [(arrival_day, units), ...] arrive at this stock line."""
    receipts = _Receipts(projection.receipts)
    for arrival_day, units in extras:
        if units and arrival_day <= scenario.horizon:
            receipts[key[0], key[1], arrival_day] += units
    return run_balance(key, network.opening.get(key, 0), projection.demand, receipts, scenario).missed


def safe_to_send(projection, source, product):
    for balance in projection.balances:
        if balance.warehouse == source and balance.product == product:
            return max(0, min(row.closing for row in balance.rows))
    return 0


def source_name(network, code):
    if code in network.warehouses:
        return network.warehouses[code].name
    if code in network.suppliers:
        return network.suppliers[code].name
    return code


def recommend(network, scenario, projection, quotes):
    recommendations = []
    for balance in projection.balances:
        if not balance.missed:
            continue
        key = balance.warehouse, balance.product
        entry = Recommendation(balance.warehouse, balance.product, balance.first_short, balance.missed)
        candidates = []
        for quote in quotes:
            if (quote["warehouse"], quote["product"]) != key:
                continue
            arrival_day = 1 + quote["transit_days"]
            limit = quote["capacity"]
            note = ""
            if quote["route"] == "transfer":
                spare = safe_to_send(projection, quote["source"], balance.product)
                if spare < limit:
                    note = f"Only {spare} units can leave {source_name(network, quote['source'])} without creating a shortage there."
                limit = min(limit, spare)
            elif limit < balance.missed:
                note = f"Supplier capacity {limit} is below the shortage of {balance.missed}."
            if arrival_day > scenario.horizon:
                limit = 0
                note = "Arrives after the planning window."
            candidates.append((quote, arrival_day, limit, note))

        def part(quote, arrival_day, units):
            return Part(quote["route"], quote["source"], source_name(network, quote["source"]), units, arrival_day,
                        scenario.start + timedelta(days=arrival_day - 1), units * quote["rupees_per_unit"])

        # Single-route options: the fewest units that give the lowest remaining shortage.
        for quote, arrival_day, limit, note in candidates:
            best_units, best_missed = 0, balance.missed
            for units in range(1, limit + 1):
                missed = missed_with_extra(network, scenario, projection, key, [(arrival_day, units)])
                if missed < best_missed:
                    best_units, best_missed = units, missed
                if missed == 0:
                    break
            label = ("Transfer from " if quote["route"] == "transfer" else "Order from ") + source_name(network, quote["source"])
            entry.options.append(Option(
                f"{key[0]}-{key[1]}-{quote['route']}-{quote['source']}", label,
                (part(quote, arrival_day, best_units),) if best_units else (),
                balance.missed, best_missed,
                note or ("Covers the whole shortage." if best_missed == 0 else "Leaves part of the shortage uncovered."),
            ))

        # Combined option: only when no single route covers everything and two routes are usable.
        usable = [c for c in candidates if c[2] > 0]
        if all(option.missed_after > 0 for option in entry.options) and len(usable) >= 2:
            best = None
            for i in range(len(usable)):
                for j in range(i + 1, len(usable)):
                    (qa, da, la, _), (qb, db, lb, _) = usable[i], usable[j]
                    for ua in range(la + 1):
                        for ub in range(lb + 1):
                            if not (ua or ub):
                                continue
                            missed = missed_with_extra(network, scenario, projection, key, [(da, ua), (db, ub)])
                            cost = ua * qa["rupees_per_unit"] + ub * qb["rupees_per_unit"]
                            rank = (missed, cost, ua + ub)
                            if best is None or rank < best[0]:
                                best = (rank, (qa, da, ua), (qb, db, ub))
            if best and best[0][0] < min(option.missed_after for option in entry.options):
                parts = tuple(part(q, d, u) for q, d, u in best[1:] if u)
                entry.options.append(Option(
                    f"{key[0]}-{key[1]}-combined", "Combine both routes", parts, balance.missed, best[0][0],
                    "Covers the whole shortage." if best[0][0] == 0 else "Leaves part of the shortage uncovered.",
                ))
        entry.options.sort(key=lambda option: (option.missed_after, option.cost, option.arrival_day))
        recommendations.append(entry)
    return recommendations
