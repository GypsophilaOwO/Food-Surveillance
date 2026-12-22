"""Research-only replay, with no network, public accounts or operational side effects."""
import argparse
from pathlib import Path

from . import evidence as e, evaluate, fit
from .policy import require

RESULTS = e.DOC / "results.json"


def run(action):
    if action == "extract":
        e.extract()
        return
    manifest, rules = fit.frozen(create=action == "fit")
    if action == "fit":
        print("Development rules:", rules)
        return
    from . import report
    examples = []
    result = evaluate.replay(manifest, rules, emit=(
        lambda name, *args: examples.extend(report.examples(*args)) if name == fit.DEV else None
    ) if action == "report" else None)
    summary = dict(kind="historical_only", development=fit.DEV,
                   rules=e.s.c.sha(e.DOC / "rules.json"), evaluator=e.s.c.sha(Path(evaluate.__file__)),
                   **result)
    if action == "report":
        e.s.freeze(RESULTS, summary)
        report.render(summary, examples)
        print(e.PRIVATE / "index.html")
    else:
        require(summary == e.s.c.load(RESULTS), "Historical results differ from the frozen report")
        print("Reproduced all five windows, selection budgets and paired intervals.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("extract", "fit", "report", "check"))
    run(**vars(parser.parse_args()))
