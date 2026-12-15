"""Summarize Trivy records and unique CVEs; never waive release review."""
import collections
import json
import sys

def summarize(report):
    results = report.get("Results")
    if not isinstance(results, list) or not results:
        raise ValueError("missing Trivy results")
    rows = []
    for result in results:
        vulnerabilities = result.get("Vulnerabilities") or []
        if not isinstance(vulnerabilities, list):
            raise ValueError("invalid vulnerabilities")
        for v in vulnerabilities:
            if not isinstance(v.get("VulnerabilityID"), str) or not v["VulnerabilityID"]:
                raise ValueError("missing vulnerability identifier")
            severity = v.get("Severity", "UNKNOWN")
            if severity not in ("CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"):
                raise ValueError("unexpected severity")
            rows.append((severity, v["VulnerabilityID"], bool(v.get("FixedVersion")), result.get("Class", "unknown")))
    summary = {}
    for severity in ("CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"):
        matching = [r for r in rows if r[0] == severity]
        summary[severity] = {
            "records": len(matching),
            "unique_ids": len({r[1] for r in matching}),
            "records_with_fix": sum(r[2] for r in matching),
            "classes": dict(sorted(collections.Counter(r[3] for r in matching).items())),
        }
    return {"severity": summary, "review_required": bool(rows), "note": "Scanner findings are not exploitability or release acceptance."}

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: trivy-summary.py report.json")
    with open(sys.argv[1], encoding="utf-8") as source:
        print(json.dumps(summarize(json.load(source)), indent=2, sort_keys=True))
