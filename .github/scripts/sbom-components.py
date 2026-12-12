#!/usr/bin/env python3
"""Print the sorted component set (purl + SHA-512) of a CycloneDX SBOM.

Used by CI to check that the committed server SBOM still describes the lockfile;
timestamps and serial numbers are ignored because they change on every run."""
import json, sys

bom = json.load(open(sys.argv[1]))
rows = []
for c in bom.get("components", []):
    hashes = sorted(h["content"] for h in c.get("hashes", []) if h.get("alg") == "SHA-512")
    rows.append(f'{c.get("purl") or c["name"] + "@" + c["version"]} {",".join(hashes)}')
print("\n".join(sorted(rows)))
