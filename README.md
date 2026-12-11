# Save the Orders

A pickup desk for a retailer with two shops (Rau, Vijay Nagar) and one warehouse (Indore). When a supplier pauses dispatches, scheduled deliveries are cancelled and some customer pickup promises are at risk. This tool shows what is at risk, compares ways to recover, and tells each team what to do.

All data is supplied demo data (`data/pickups.json`). Nothing is connected to a real supplier or shop system.

## Run it

Python 3.10+ and Node.js (for tests only) are needed. No packages to install.

```sh
python serve.py
```

Open <http://127.0.0.1:8000/>. Pass another port with `python serve.py 8001`.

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
| `plan.py`, `projection.py`, `sheets.py`, `report.py` | Older warehouse report (`python plan.py`, then open `out/report.html`) |

## Older warehouse report: fixes

- Supplier lead time is read in weeks and is now converted to days (weeks x 7).
- Deliveries already in transit now count as arrivals.
- Demand uses a per-weekday average from history instead of one flat average.

## AI and ML

No external AI or ML API is used. The planner is a deterministic exact search, and the report's demand estimate is an average computed from the supplied history. AI assistance was used while developing this project.

## Known limits

- One product and one warehouse in the scenario. The exhaustive search would need a smarter solver for many routes.
- Partial pickups are suggested on the call list, but the stock rules still treat orders as whole.
- Plans live in the open page only.
- The older report still does not use `lane_quotes.csv`, and `explain.py` is an empty stub.

## Future scope

Printable hand-off of the approved plan and call list, more products, a walk-in stock reserve trained on the sales history, and use of the older lane quotes.
