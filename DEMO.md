# Demo script (about 5 minutes) and likely questions

## Before you start

1. `python serve.py`, open http://127.0.0.1:8000/
2. Keep `out/report.html` reachable through the **Disruption Planner (ML)** tab.
3. Have the terminal open with `python train_demand.py` output ready to show.

## Part 1: the problem (30 seconds)

"A supplier, Narmada Provisions, stops dispatching for 7 days. We have 3 warehouses and 12 products.
Which products run out, when, and what should the planner do?"

## Part 2: the model (90 seconds)

1. Show the terminal output of `train_demand.py`.
2. "We trained on 90 days of sales and tested on the last 21 days the model never saw."
3. Point at the table: plain average 2.14, our random forest 0.93, units a day wrong.
4. Say it straight: "The data is a weekly pattern plus noise, so a simple per-item weekday average also scores 0.93. Our model matches it, it does not beat it. We checked extra features and none helped."
5. "For shortage planning, the average is not enough. Our second model predicts a cautious level, the 90th percentile. On the test days demand stayed under it 89% of the time."

## Part 3: the dashboard (2 minutes)

1. Open **Disruption Planner (ML)**. Scroll to **Recommended actions**.
2. "The model flags 3 lines. Rau P08 Sev pouch is the big one: 60 units at risk from day 5."
3. Show that the supplier route (50 units) and the transfer (30 units) each fall short, and the dashboard offers a combined option: 30 from Sanwer plus 30 from the supplier, INR 660, covers it.
4. Approve the combined option. Approve the suggested options on the other two lines.
5. Scroll to **Approved plan**: spend, what is still short, and one instruction per team. Click **Copy instructions**.
6. Show **Reject**: reject an option, and approve a different one. The summary updates and any remaining gap becomes a "call customers" line.

## Part 4: compare the forecasts (45 seconds)

In the terminal:

    python plan.py --demand weekday    # 2 lines flagged, Rau P08 shows 10 units
    python plan.py                     # 3 lines flagged, Rau P08 shows 60 units

"Planning on the average hides the weekend spike for P08. The cautious forecast shows the planner the real risk."

## Part 5: the Pickup Desk (optional, 45 seconds)

Back on the main page, click **Record supplier cancellation**, change the budget, tick **Cannot slip** on an order, approve a plan and open **Shop staff**.
"This is the customer side: which pickup promises survive, and what each shop does."

## Likely questions

**Does your model beat a simple method?**
No. It ties the per-item weekday average (MAE 0.927 both). The data is a weekly pattern plus noise, so there is little left to learn. We say so in the README. What the model adds is a cautious 90th-percentile forecast and a method that works from the data without us writing the rules.

**Why not use a more complex model?**
We tried gradient boosting, extra features such as last week's demand and a rolling average. None improved the held-out error meaningfully. A bigger model on 90 days of simple data would mostly fit noise.

**Why split by time instead of randomly?**
A random split lets the model see days after the ones it is tested on. In forecasting, you only know the past, so we train on earlier days and test on later ones.

**What does MAE mean?**
Mean Absolute Error: on average, how many units a day the forecast is off by. Lower is better.

**What is the 90th percentile model?**
It predicts a level that demand should stay under 9 days out of 10, instead of the average. We checked coverage on days it never saw: 89%. It plans for 11.6 units a day against 9.6 actual, which is the price of being cautious.

**Is any external AI used?**
No external AI or ML API. Models are trained locally with scikit-learn. AI assistance was used while writing code and learning the ML steps, as stated in the README.

**Where is the AI agent in your system?**
The planner pipeline reads demand, stock and supplier availability, forecasts demand with the trained model, finds shortages, builds options from the quotes and ranks them, and a human approves or rejects. It is one pipeline with the model at its core, not several chained AI services.

**Is the data real?**
No, it is the supplied simulated data. That is labelled in the README and on the dashboard.

**What would you do with more time?**
Use one scenario for both parts, optimise all lines together, train on real sales history that has promotions and trends, and connect to a real supplier feed.

**Why does the combined option exist?**
Under the cautious forecast neither route alone covers Rau P08. A real planner would split the order, so the tool offers it, cheapest mix first.
