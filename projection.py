from collections import defaultdict
from dataclasses import dataclass, field
from datetime import timedelta
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP


@dataclass(frozen=True)
class Delivery:
    order: object
    day: int | None
    note: str


@dataclass(frozen=True)
class DayRow:
    day: int
    date: object
    opening: int
    arriving: int
    demand: int
    served: int
    missed: int
    closing: int


@dataclass
class Balance:
    warehouse: str
    product: str
    cover: float | None
    rows: list

    @property
    def first_short(self):
        return next((row.day for row in self.rows if row.missed), None)

    @property
    def missed(self):
        return sum(row.missed for row in self.rows)

    @property
    def arriving(self):
        return sum(row.arriving for row in self.rows)

    @property
    def served(self):
        return sum(row.served for row in self.rows)


@dataclass
class Projection:
    balances: list
    deliveries: list
    history_days: int
    demand_source: str = "weekday average from sales history"
    demand: object = None
    receipts: object = None
    recommendations: list = field(default_factory=list)


class DemandBook:
    def __init__(self, records, start, forecast=None, mode="weekday"):
        # forecast: {"W1|P01": {"2027-03-23": {"mean": 8.1, "p90": 10.0}}} from train_demand.py
        self.forecast = forecast or {}
        self.mode = mode
        self.daily = defaultdict(list)
        self.by_weekday = defaultdict(list)
        self.dates = set()
        for record in records:
            if record.date >= start:
                continue
            key = record.warehouse, record.product
            self.daily[key].append(record.units)
            self.by_weekday[key, record.date.weekday()].append(record.units)
            self.dates.add(record.date)

    def baseline(self, key):
        units = self.daily[key]
        return Decimal(sum(units)) / len(units) if units else Decimal(0)

    def weekday_average(self, key, weekday):
        units = self.by_weekday.get((key, weekday))
        return Decimal(sum(units)) / len(units) if units else self.baseline(key)

    def estimate(self, key, when, percent):
        # Trained model: use its forecast for this line and day when we have one.
        point = self.forecast.get(key[0] + "|" + key[1], {}).get(when.isoformat())
        if self.mode in ("mean", "p90") and point:
            scaled = Decimal(str(point[self.mode])) * (1 + percent / Decimal(100))
            return int(scaled.to_integral_value(rounding=ROUND_HALF_UP))
        # Fallback: fitted weekday profile, mean of past sales on the same weekday.
        average = self.weekday_average(key, when.weekday())
        scaled = average * (1 + percent / Decimal(100))
        return int(scaled.to_integral_value(rounding=ROUND_CEILING))


def order_delivery(order, supplier, scenario):
    dispatch_day = (order.dispatch - scenario.start).days + 1
    if order.status == "planned" and scenario.is_offline(order.supplier, dispatch_day):
        return Delivery(order, None, "Dispatch held")
    if order.eta:
        arrival_index = (order.eta - scenario.start).days + 1
    else:
        arrival_index = dispatch_day + supplier.lead_days
    if arrival_index < 1:
        return Delivery(order, None, "Before start")
    if arrival_index > scenario.horizon:
        return Delivery(order, arrival_index, "After horizon")
    return Delivery(order, arrival_index, "Due in window")


def receipt_index(deliveries):
    # receipts = {delivery.day: delivery.order.units for delivery in deliveries}
    receipts = defaultdict(int)
    for delivery in deliveries:
        if delivery.note == "Due in window":
            order = delivery.order
            receipts[order.warehouse, order.product, delivery.day] += order.units
    return receipts


def run_balance(key, opening, demand, receipts, scenario):
    warehouse, product = key
    percent = scenario.increases.get(product, Decimal(0))
    baseline = demand.baseline(key) * (1 + percent / Decimal(100))
    # TODO: check this number against the stock sheet the desk uses.
    cover = float(opening / baseline) if baseline else None
    rows = []
    running = opening
    for index in range(1, scenario.horizon + 1):
        current = scenario.start + timedelta(days=index - 1)
        arriving = receipts[warehouse, product, index]
        requested = demand.estimate(key, current, percent)
        served = min(requested, running + arriving)
        closing = running + arriving - served
        rows.append(DayRow(index, current, running, arriving, requested, served,
                           requested - served, closing))
        running = closing

    return Balance(warehouse, product, cover, rows)


def project(network, scenario, forecast=None, mode="weekday"):
    demand = DemandBook(network.history, scenario.start, forecast, mode)
    deliveries = [
        order_delivery(order, network.suppliers[order.supplier], scenario)
        for order in network.orders
    ]
    receipts = receipt_index(deliveries)
    balances = []
    for warehouse in sorted(network.warehouses):
        for product in sorted(network.products):
            key = warehouse, product
            opening = network.opening.get(key, 0)
            balances.append(run_balance(key, opening, demand, receipts, scenario))
    source = {
        "mean": "trained model, expected demand (random forest)",
        "p90": "trained model, cautious demand (90th percentile, gradient boosting)",
    }.get(mode if forecast else "weekday", "weekday average from sales history")
    return Projection(balances, deliveries, len(demand.dates), source, demand, receipts)

