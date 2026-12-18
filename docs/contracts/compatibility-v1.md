# Game integration compatibility policy (v1 pilot)

Status: compatibility baseline, not a production release or a promise of complete platform parity.
Baseline reviewed at main commit `95750a597a0ef947fadd1b69a922b51a49bffc7e` (2026-12-18).

## What is protected

- Documented SDK v1, SDK Server v1, versioned HTTP game routes, anchor schema 2 over HTTP v1,
  spatial frames and map draft schema 1. Existing game-facing semantics are the baseline;
  an unimplemented or explicitly experimental capability is not made available by this policy.
- Existing Web package imports and the documented Virtual World consumer operations tested
  by `examples/web-minimal/compat-v1.ts`. Keep the Web entry point and documented subpaths.
  Web package version 0.1.0 is still a pilot, not a claim of SemVer 1.0 stability.
- Current Unity implementation follows the same semantic contracts, with platform-specific
  wrappers; existing Unity conformance and live server checks apply. Android/iOS/native
  coverage and device acceptance are separate gates. Private/prototype APIs and unfinished
  place-print formats are not a stable public storage contract.

## Changes and versions

1. Add optional inputs with existing defaults and optional output fields only where legacy
   readers tolerate them. Do not add values to closed enums or required input fields, rename
   exports, remove methods, change default behavior relied upon by games, or change error,
   cancellation, tracking-loss, identity or authorization semantics incompatibly in v1.
2. Strict wire shapes (map-draft-v1, anchor schema 2 and exact-response consumers) are not
   extension points. A new property can break an existing strict reader. Use a negotiated
   new schema/route or another separately versioned resource; preserve legacy responses.
3. Preserve metres, Hamilton xyzw, RH Y-up, frame identity and transform direction;
   `T_map_from_anchor` and `T_map_from_object` must not silently change. Engine handedness
   conversion remains at the rendering boundary. Keep revision/generation checks and
   decimal-string anchor versions; old clients must not silently write into a different map.
4. For a genuinely incompatible change, open a joint issue before implementation (#251
   coordination). Describe affected games, old/new requests and responses, migration,
   rollback and tests. Introduce a parallel version (e.g. /v2 or a new SDK major contract);
   keep v1 available until game owners have actually migrated and agreed to its retirement.
   Do not regenerate or weaken baseline tests just to make a change pass.
5. Security fixes may require rejecting previously unsafe requests. Never maintain an insecure
   bypass for compatibility; document the exception, impact and safe upgrade path, coordinate
   urgently, and preserve legitimate existing requests when possible.

## Consumer release gate

- Game vendors the exact tested SDK archive, records its commit from BUILD.json and SHA-256,
  and keeps the previous archive for rollback. `sdk-latest` is a moving prerelease, not a
  dependency pin. Update in a separate game PR with typecheck, runtime tests and device checks.
- In AR Map, the Web SDK package workflow compiles a fixed consumer against the actual
  installed tarball before publication. The fixture imports the public root and subpaths and
  exercises the game-facing input/output types; it is typechecking, not a full game test.
- The map contract test compares the strict v1 JSON schema to the reviewed baseline copy,
  ignoring JSON formatting and key order. Schema-affecting changes need a separate version;
  retain the original v1 reader. This supplements, not replaces, semantic map validation.
- Server legacy HTTP tests exercise fixed v1 identity, map-head and anchor request/response
  shapes against the actual local listeners with test-only injected repositories.
  Existing cross-module and DB checks still apply. The tests do not simulate production
  identity, all endpoints, field devices, or every possible compatibility break.
- Before merge/release, inspect these and applicable existing CI checks. This policy is not
  itself a GitHub branch protection rule; configure required checks separately if available.

Game integration may start on a pinned pilot build, independently of real-device acceptance
or production infrastructure. Never advertise untested device support or enable public/private
map production access solely because these checks pass.
