# Start here

Read [PS.md](PS.md) for the challenge. You can extend this starter, reuse parts of it, or build your own tool from scratch.

To try the starter, run this command from this folder with Python 3.10 or newer.

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Open [the pickup desk](http://127.0.0.1:8000/). If port 8000 is in use, change it in both places.

1. In **Purchasing**, check that all six pickups are covered. Choose **Record supplier cancellation**. The timeline puts the first shortage at Rau on 26 March at 12:00.
2. Use **Switch workspace** to open **Shop staff**. Check the Rau queue, then select Vijay Nagar to see its own commitments.
3. Switch to **Warehouse**. Record a manual dispatch of six units to Rau. Check the stock and dispatch log, then return to Rau to see which pickup the transfer covers.

**Reset supplier status** restores the supplier schedule. Refresh the page to reset the whole demo, including manual dispatches.

Edit `data/pickups.json` to try a different deadline, arrival, opening balance, or budget. See [README.md](README.md) for the data rules and [IDEAS.md](IDEAS.md) for possible directions.

## What was added (hackathon build)

- **Recovery planner** (`operations.mjs`: `planRecovery`): searches every split of units across the warehouse route and backup supplier, limited by stock, route capacity, budget and real shop demand. It compares "Keep the most pickups", "Keep the most units", "Earliest deadlines first" and "Do nothing", and explains where they disagree.
- **What-if panel**: change the budget, any quote arrival or any pickup deadline. Plans recalculate and an approved plan is withdrawn so it is reviewed again.
- **Cannot slip flag**: protected orders are saved first, and the manager is warned if one cannot be saved.
- **Approve and pass on**: an approved plan appears as incoming stock in Shop staff, as instructions for Warehouse and Purchasing, and as a call list (with partial-pickup offer and next restock time) for pickups it cannot save.
- **Legacy report fixes**: supplier lead time is now weeks x 7 days, in-transit deliveries now count as arrivals, and demand uses a per-weekday average instead of one flat average.
- Tests: `node operations.test.mjs`.

Demo path: Record supplier cancellation, set budget to 400, tick "Cannot slip" on PU-219, compare plans, approve, then open Shop staff and Warehouse.

All data is the supplied simulated data. No external AI/ML API is used.
