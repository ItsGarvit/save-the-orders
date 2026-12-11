"""
Step 1-3 of the demand model: look at the data, split it by time, measure baselines.
Run from the project folder:  python train_demand.py
Needs:  pip install pandas scikit-learn
"""
import pandas as pd

# ---------- STEP 1: load and look at the data ----------
df = pd.read_csv("data/demand.csv", parse_dates=["date"])
print("Rows:", len(df))
print("Dates:", df["date"].min().date(), "to", df["date"].max().date())
print("Warehouses:", sorted(df["warehouse"].unique()))
print("Products:", df["product"].nunique())
print("Average units per day:", round(df["units"].mean(), 2))

# One example series, to see the pattern with your own eyes
example = df[(df["warehouse"] == "W1") & (df["product"] == "P08")]
print("\nLast 14 days of W1 / P08:")
print(example.tail(14)[["date", "units"]].to_string(index=False))

# ---------- STEP 2: split by TIME (never randomly) ----------
# The model learns from the past and is tested on a future it has never seen.
last_day = df["date"].max()
cutoff = last_day - pd.Timedelta(days=21)      # last 3 weeks = test set
train = df[df["date"] <= cutoff].copy()
test = df[df["date"] > cutoff].copy()
print("\nTrain rows:", len(train), "| Test rows:", len(test))
print("Train ends:", train["date"].max().date(), "| Test starts:", test["date"].min().date())

# ---------- STEP 3: baselines (the scores your model must beat) ----------
def mae(actual, predicted):
    """Mean Absolute Error: on average, how many units are we wrong by per day?"""
    return (actual - predicted).abs().mean()

# Baseline A: always predict the overall average
overall_avg = train["units"].mean()
test["pred_avg"] = overall_avg

# Baseline B: average for that weekday (same for every product) - what the old report did
train["weekday"] = train["date"].dt.day_of_week
test["weekday"] = test["date"].dt.day_of_week
by_weekday = train.groupby("weekday")["units"].mean()
test["pred_weekday"] = test["weekday"].map(by_weekday)

# Baseline B2: average for that weekday, separately for every warehouse AND product.
# This is what the old report (projection.py) does, so it is the fair method to beat.
by_series = train.groupby(["warehouse", "product", "weekday"])["units"].mean().rename("pred_series").reset_index()
test = test.merge(by_series, on=["warehouse", "product", "weekday"], how="left")

print("\nBaseline errors on the test set (lower is better):")
print("  A) overall average              MAE =", round(mae(test["units"], test["pred_avg"]), 3))
print("  B) weekday average (all items)  MAE =", round(mae(test["units"], test["pred_weekday"]), 3))
print("  B2) weekday average per item    MAE =", round(mae(test["units"], test["pred_series"]), 3))

# ---------- STEP 4: train real models ----------
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import Ridge

# Features = the clues. Models only understand numbers, so text columns
# (warehouse, product) are turned into 0/1 columns: "one-hot encoding".
def make_features(frame):
    X = pd.DataFrame({"weekday": frame["date"].dt.day_of_week})
    X = X.join(pd.get_dummies(frame["warehouse"], prefix="wh").astype(int))
    X = X.join(pd.get_dummies(frame["product"], prefix="prod").astype(int))
    X = X.join(pd.get_dummies(X.pop("weekday"), prefix="dow").astype(int))
    return X

X_train = make_features(train)
X_test = make_features(test).reindex(columns=X_train.columns, fill_value=0)
y_train = train["units"]

# Model C: Ridge regression. Each clue adds or subtracts a fixed amount.
# It CANNOT learn "product P08 is high only on weekends" (a combination of clues).
ridge = Ridge(alpha=1.0).fit(X_train, y_train)
test["pred_ridge"] = ridge.predict(X_test)

# Model D: Random forest. Many decision trees ask questions like
# "is it product P08? is it Saturday?" so it CAN learn combinations.
forest = RandomForestRegressor(n_estimators=200, random_state=42).fit(X_train, y_train)
test["pred_forest"] = forest.predict(X_test)

print("  C) Ridge regression             MAE =", round(mae(test["units"], test["pred_ridge"]), 3))
print("  D) Random forest                MAE =", round(mae(test["units"], test["pred_forest"]), 3))

# ---------- STEP 5: a risk-aware forecast (90th percentile) and saving it ----------
# For shortage planning, the AVERAGE is the wrong target: half the time demand is higher.
# A "90th percentile" model predicts a level that real demand stays under on ~9 days out of 10.
import json
from sklearn.ensemble import GradientBoostingRegressor

def make_q90():
    # loss="quantile" + alpha=0.9 means: be too low only 10% of the time.
    return GradientBoostingRegressor(loss="quantile", alpha=0.9, n_estimators=300,
                                     max_depth=4, random_state=42)

q90 = make_q90().fit(X_train, y_train)
test["pred_q90"] = q90.predict(X_test)

# Check 1 - coverage: how often did real demand stay at or below the prediction? Target is about 0.90.
coverage = (test["units"] <= test["pred_q90"]).mean()
# Check 2 - how much stock would we hold on average? Lower is cheaper, as long as coverage holds.
# Compare with a simple baseline: the 90th percentile of each series' past sales on that weekday.
q90_table = train.groupby(["warehouse", "product", "weekday"])["units"].quantile(0.9).rename("base_q90").reset_index()
test = test.merge(q90_table, on=["warehouse", "product", "weekday"], how="left")
base_cov = (test["units"] <= test["base_q90"]).mean()

print("\nRisk-aware (90th percentile) forecast on the test set:")
print("  Your GB model:        coverage =", round(coverage, 3), "| avg planned units/day =", round(test["pred_q90"].mean(), 2))
print("  Simple q90 baseline:  coverage =", round(base_cov, 3), "| avg planned units/day =", round(test["base_q90"].mean(), 2))
print("  (actual average demand was", round(test["units"].mean(), 2), "units/day)")

# Final models: now that testing is done, re-train on ALL the history and forecast the scenario window.
scenario = json.load(open("data/scenario.json"))
start = pd.Timestamp(scenario["start"])
future = [(start + pd.Timedelta(days=i)) for i in range(scenario["horizon"])]
combos = df[["warehouse", "product"]].drop_duplicates()
future_df = pd.DataFrame([{"date": d, "warehouse": w, "product": p}
                          for d in future for w, p in combos.itertuples(index=False)])

X_all = make_features(df)
X_future = make_features(future_df).reindex(columns=X_all.columns, fill_value=0)
final_mean = RandomForestRegressor(n_estimators=200, random_state=42).fit(X_all, df["units"])
final_q90 = make_q90().fit(X_all, df["units"])
future_df["mean"] = final_mean.predict(X_future)
future_df["p90"] = final_q90.predict(X_future)

forecast = {}
for row in future_df.itertuples():
    series = forecast.setdefault(row.warehouse + "|" + row.product, {})
    series[row.date.strftime("%Y-%m-%d")] = {"mean": round(float(row.mean), 2), "p90": round(float(row.p90), 2)}

out = {
    "note": "Forecast from models trained on data/demand.csv (simulated history). Made by train_demand.py.",
    "trained_on": {"from": str(df["date"].min().date()), "to": str(df["date"].max().date())},
    "test_check": {"p90_coverage": round(float(coverage), 3), "mean_model_mae": round(float(mae(test["units"], test["pred_forest"])), 3)},
    "forecast": forecast,
}
with open("data/forecast.json", "w") as f:
    json.dump(out, f, indent=1)
print("\nSaved data/forecast.json with", len(forecast), "series x", scenario["horizon"], "days")
