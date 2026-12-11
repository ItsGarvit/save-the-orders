import argparse
import json
from pathlib import Path
import sys

from projection import project
from recommend import read_quotes, recommend
from report import print_summary, write_report
from sheets import InputError, read_network, read_scenario


ROOT = Path(__file__).resolve().parent


def arguments(argv=None):
    parser = argparse.ArgumentParser(
        description="Check warehouse stock over a supplier shutdown."
    )
    parser.add_argument("scenario", type=Path, nargs="?", default=ROOT / "data/scenario.json")
    parser.add_argument("--data", type=Path, default=ROOT / "data", help="Folder of input sheets")
    parser.add_argument("--output", type=Path, default=ROOT / "out/report.html")
    parser.add_argument("--forecast", type=Path, default=ROOT / "data/forecast.json",
                        help="Forecast file made by train_demand.py")
    parser.add_argument("--demand", choices=("p90", "mean", "weekday"), default="p90",
                        help="p90 = cautious model forecast, mean = expected model forecast, weekday = old average")
    return parser.parse_args(argv)


def load_forecast(path, scenario):
    # Returns the model forecast, or None (with a warning) so the old weekday average is used instead.
    try:
        series = json.loads(path.read_text(encoding="utf-8"))["forecast"]
    except (OSError, ValueError, KeyError):
        print(f"No usable forecast at {path}. Run train_demand.py. Using weekday averages.", file=sys.stderr)
        return None
    if scenario.start.isoformat() not in next(iter(series.values()), {}):
        print("Forecast does not cover the scenario dates. Re-run train_demand.py. Using weekday averages.", file=sys.stderr)
        return None
    return series


def main(argv=None):
    args = arguments(argv)
    try:
        network = read_network(args.data)
        scenario = read_scenario(args.scenario, network)
        forecast = load_forecast(args.forecast, scenario) if args.demand != "weekday" else None
        result = project(network, scenario, forecast, args.demand)
        result.recommendations = recommend(network, scenario, result, read_quotes(args.data / "lane_quotes.csv"))
        write_report(args.output, network, scenario, result)
    except (OSError, UnicodeError, InputError) as exc:
        print(f"Cannot run: {exc}", file=sys.stderr)
        return 2

    print_summary(network, scenario, result)
    print(f"Report: {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
