"""v2.6.0 phase one. Default status is local and read-only."""
import argparse
from pathlib import Path

from . import blind, independent, sources as s
from .diagnosis import prior, require

HISTORY = s.DOC / "history.json"


def overview(report, ratings=None):
    if ratings is None and (s.PRIVATE / "ratings-summary.json").exists():
        key = s.c.load(s.PRIVATE / "key.json")
        ratings = s.c.load(s.PRIVATE / "ratings-summary.json")
        require(ratings["batch"] == key["batch"], "Stale ratings summary")
    blind.render(s.PRIVATE, "overview", dict(report=report, ratings=ratings))


def run(action, file=None):
    if action == "status":
        print("v2.6.0 phase 1 | historical diagnosis only")
        print("Evaluation plan:", "present" if independent.LOCK.exists() else "missing")
        print(*s.MONTHS, "| capture from", s.OPEN, "UTC |",
              "sealed" if independent.today() < s.OPEN else "eligible for manual capture")
        print("Independent results:", "present" if (s.HOLDOUT / "evaluation.json").exists() else "pending")
        return
    if action in ("capture", "evaluate"):
        independent.run(capture=action == "capture")
        return
    if action == "review":
        report = s.c.load(HISTORY)
        require(report["plan"] == s.c.sha(independent.LOCK), "Historical plan changed")
        overview(report, blind.collect(file))
        return
    frames, catalog, (_, _, excluded) = s.load_history()
    plan = independent.verify_plan(excluded, seal=action == "seal")
    if action == "seal":
        print("Plan SHA256", plan)
        return
    packets = []
    windows = s.historical(frames, catalog, prior.REPS, lambda *items: packets.append(items))
    report = dict(kind="retrospective", plan=plan, months=list(s.MONTHS), not_before=s.OPEN.isoformat(),
                  history=excluded["history"], windows=windows)
    if action == "check":
        require(report == s.c.load(HISTORY), "Historical results have changed")
        print("Verified historical results and protocol")
        return
    s.freeze(HISTORY, report)
    blind.publish(*packets[0])
    overview(report)
    print(s.PRIVATE / "overview.html")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("status", "seal", "replay", "check", "capture", "evaluate", "review"),
                        nargs="?", default="status")
    parser.add_argument("--file", type=Path, help="Local review JSON export, only for review")
    args = parser.parse_args()
    if (args.action == "review") != bool(args.file):
        parser.error("Only 'review' accepts and requires --file")
    try:
        run(**vars(args))
    except (ValueError, FileNotFoundError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
