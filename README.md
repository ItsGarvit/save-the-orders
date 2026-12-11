# Save the Orders

A pickup desk for a retailer with two shops (Rau, Vijay Nagar) and one warehouse (Indore). When a supplier pauses dispatches, scheduled deliveries are cancelled and some customer pickup promises are at risk. This tool shows what is at risk, compares ways to recover, and tells each team what to do.

The repo has two parts that work together:

- **Disruption Planner (ML)**: the supplier-shutdown report for three warehouses and 12 products. A demand model we trained ourselves forecasts demand, shortages are flagged, and the planner approves or rejects recommended actions (transfers and alternate suppliers).
- **Pickup Desk**: the customer-pickup side (Purchasing, Shop staff, Warehouse), where individual pickup promises are protected and instructions are passed to each team.

All data is supplied demo data (`data/*.csv`, `data/pickups.json`). Nothing is connected to a real supplier or shop system.

## Run it

Python 3.10+ runs the app with no packages to install. Node.js is needed only for the tests, and `pandas` and `scikit-learn` only to retrain the model.

```sh
python serve.py
```

Open <http://127.0.0.1:8000/>. Pass another port with `python serve.py 8001`. The **Disruption Planner (ML)** tab in the top bar opens the planner report. `serve.py` rebuilds it on every start from `data/forecast.json`.

To retrain the demand model (needs `pip install pandas scikit-learn`):

```sh
python train_demand.py
```

To build the planner report on its own, or compare demand sources:

```sh
python plan.py                    # cautious forecast (90th percentile), default
python plan.py --demand mean      # expected demand from the trained model
python plan.py --demand weekday   # old weekday average, no model
```

`serve.py` is used instead of `python -m http.server` because some Windows setups serve `.mjs` files as `text/plain`, and browsers then refuse to load the page. If the page sticks on "Loading pickup orders", do a hard refresh (Ctrl+Shift+R).

Tests:

```sh
node operations.test.mjs
```

## How to use it

1. **Purchasing** opens on 0 of 6 pickups at risk. Choose **Record supplier cancellation**. The banner shows how many pickups are at risk and the first one (PU-216 at Rau, 6 units short).
2. **What if...?** Change the budget, a quote's arrival time or any pickup deadline. Tick **Cannot slip** on orders that must be kept. Everything recalculates.
3. **Recovery options** shows four cards: Do nothing, Keep the most pickups, Keep the most units, Earliest deadlines first. Each lists saved orders, lost orders, spend, budget left and the exact transfers and purchases. A sentence explains where the priorities agree or disagree, and a warning appears if a protected order cannot be saved.
4. **Approve this plan.** The plan becomes incoming stock for the shops and the warehouse log, and instruction slips appear for Warehouse, Purchasing and each shop. Orders the plan cannot save go on a call list with a partial pickup to offer now and the next restock time.
5. **Shop staff** and **Warehouse** (Switch workspace) show the approved plan together with any manual dispatch. Any what-if change or supplier toggle withdraws the plan so it is reviewed again.

Refreshing the page resets the session.

## How the planner decides

`planRecovery` in `operations.mjs` tries every feasible number of units on each route-to-shop combination, limited by warehouse stock, route capacity, remaining budget and each shop's real demand. Each candidate is simulated with the same `pickupBoard` rule the screens use, then ranked by the chosen priority, with protected orders first and lowest cost as the final tie-break. The problem is small and exact, so an exhaustive search always finds the true best plan and is fully explainable.

## Stock rules

Times are local Indore time. A supplier pause cancels scheduled deliveries whose dispatch date falls inside the pause window; deliveries already in transit still count. Incoming stock is available at its ETA. Each shop checks whole pickups in deadline order; a pickup that cannot be filled is flagged short and the stock stays available for later pickups.

## Code layout

| File | Role |
| --- | --- |
| `operations.mjs` | All rules and planning logic (pure functions) |
| `operations.test.mjs` | Tests for baseline risk, planner cases, late arrivals, call list |
| `desk.mjs`, `index.html`, `desk.css` | The three workspaces |
| `serve.py` | Local server with the correct JavaScript MIME type |
| `data/pickups.json` | Scenario for the pickup desk |
| `train_demand.py` | Trains and validates the demand models, writes `data/forecast.json` |
| `recommend.py`, `actions_view.py` | Recovery options from `lane_quotes.csv` and the approve/reject section of the report |
| `plan.py`, `projection.py`, `sheets.py`, `report.py` | Disruption Planner report (`python plan.py`, then open `out/report.html`) |

## Older warehouse report: fixes

- Supplier lead time is read in weeks and is now converted to days (weeks x 7).
- Deliveries already in transit now count as arrivals.
- Demand uses a per-weekday average from history instead of one flat average.

## AI and ML

No external AI or ML API is used. The models are trained locally by `train_demand.py` on the supplied sales history (`data/demand.csv`: 90 days, 3 warehouses, 12 products, 3,240 rows) and run offline.

**Task.** Forecast daily demand for each warehouse and product over the supplier shutdown window (23 to 29 March 2027), so shortages are found before they happen.

**Features.** Weekday, warehouse and product (one-hot encoded).

**Validation.** Time split: trained on 23 Dec to 1 Mar, tested on the last 21 days (2 to 22 Mar), which the models never saw. Final models are then re-trained on all 90 days to produce `data/forecast.json`.

**Results on the held-out 21 days** (MAE = average units per day the forecast is wrong by; lower is better):

| Method | MAE |
| --- | --- |
| A. Overall average | 2.137 |
| B. Weekday average, all items together | 2.139 |
| B2. Weekday average per warehouse and product (what the old report did) | 0.927 |
| C. Ridge regression | 1.873 |
| D. Random forest | 0.927 |

**What this shows, honestly.** The supplied sales history is a fixed weekly pattern per product plus random noise. The random forest learns that pattern (MAE 0.927 against 2.137 for a plain average) but only ties the per-item weekday average. We also tried demand 7 and 14 days ago, a rolling average, day of month and a time trend, and none improved the error in a meaningful way. About 0.93 units a day looks like the noise floor of this dataset, so we do not claim the model is more accurate than the simple method.

**Cautious (90th percentile) forecast.** Planning on average demand under-protects against shortages, so a second model (gradient boosting with quantile loss, alpha 0.9) predicts a level that demand should stay under 9 days in 10. On the held-out days its coverage was 0.889 (target 0.90), planning for 11.57 units a day while actual demand averaged 9.63. A simple 90th-percentile baseline did slightly better (coverage 0.913 at 10.91 units a day). The model is kept because it is trained on our data and shows the planner both the expected and the cautious case.

**Effect on the planner.** With the cautious forecast the report flags 3 stock lines instead of 2 and shows Rau P08 as a 60-unit risk from day 5, where the average forecast shows 10 units from day 6. The planner can compare them with `--demand`.

AI assistance (Claude) was used while developing this project, including writing code and learning the ML steps. The numbers above come from running `train_demand.py` on this repo's data.

## Recommended actions

`recommend.py` turns each shortage into options built from `data/lane_quotes.csv`: a transfer from another warehouse (limited to stock the sender does not need itself), an order from an alternate supplier (limited by quoted capacity), or both combined when neither alone covers the shortage. Each option shows units, cost, arrival date and how many missed units remain. On the dashboard the planner approves one option per line or rejects it; approved options become instructions for Warehouse and Purchasing, with a call-customers line for any gap.

Assumptions: the decision is made on day 1, a route arrives on day 1 plus its transit days, alternate suppliers are not affected by the shutdown, and all quotes and stock are simulated.

## Known limits

- The demand data is simulated and short (90 days), and follows a fixed weekly pattern. The trained model ties the simple weekday average rather than beating it.
- The Disruption Planner and the Pickup Desk use different scenarios (food products across three warehouses, and one cable product across two shops). They are linked by navigation, not by shared data.
- Recommendations treat each stock line separately. Several lines drawing on the same warehouse or supplier are not optimised together.
- Pickup Desk: one product and one warehouse. The exhaustive search would need a smarter solver for many routes. Partial pickups are suggested on the call list, but the stock rules still treat orders as whole.
- Approvals and plans live in the open page only. Refreshing resets them.

## Future scope

Use one shared scenario for both parts, optimise all lines together, use real sales history to find patterns the weekday model cannot (promotions, trends), add a walk-in stock reserve to the Pickup Desk planner from the forecast, and a printable hand-off of the approved plan.
