# P0-01 — Spatial frames v1 (proposed normative contract)
Date: 2026-12-11. Review by Claude required before adoption. Supersedes ambiguous ENU examples in anchor-format only after migration; existing prototype files are untouched.

## Conventions
Local room, marker-gravity and tracking frames: right-handed, metres, +Y up, +X defined by registration, +Z = X cross Y. A room need not know geographic north. Geographic frames: WGS84 geodetic latitude/longitude in degrees and ellipsoidal height in metres; ECEF and tangent ENU are right-handed, ENU = east/north/up. Floor-relative height is NOT ellipsoidal height. Do not invent georeference for a room. Use float64 for global transforms and recenter rendering in local coordinates.

Pose T_parent_from_child maps p_parent = R(q)p_child + t. Hamilton active quaternion [x,y,z,w], unit norm; q and -q equivalent. Composition T_A_C = T_A_B T_B_C; inverse = (R^T,-R^T t). Reject nonfinite, non-unit (tolerance 1e-6), reflection and scale in rigid pose. Serialize explicit frame IDs, epoch/revision, timestamps and convention ID; no implicit frame inference. A camera optical frame (+X right,+Y down,+Z forward) differs from a graphics camera (+X right,+Y up,-Z forward): basis C=diag(1,-1,-1).

## Conversion
For an aligned local geographic frame (+X east,+Y up,+Z south), ENU from local is B=[[1,0,0],[0,0,-1],[0,1,0]], determinant +1. Vector (x,y,z) maps to (x,-z,y). When both parent and child bases are converted, R'=B R B^T, t'=B t. When only parent changes, R'=B R; general formula R'=B_parent R B_child^-1. Add georeference translation and heading only when independently estimated, with uncertainty. An arbitrary room requires a measured T_ENU_from_room; the basis conversion alone is NOT localization.
Unity adapter uses S=diag(1,1,-1) for both bases, t'=S t, R'=S R S. Quaternion maps (-qx,-qy,qz,qw) up to sign; do not represent S itself as a quaternion. Transform normals and triangle winding consistently. Model forward axis is an asset convention, not a world convention.

ENU from ECEF delta at reference latitude phi, longitude lambda:
east=(-sin lambda,cos lambda,0);
north=(-sin phi cos lambda,-sin phi sin lambda,cos phi);
up=(cos phi cos lambda,cos phi sin lambda,sin phi).
Rows form E; p_ENU=E(p_ECEF-origin_ECEF). WGS84 a=6378137 m, f=1/298.257223563; N=a/sqrt(1-e² sin² phi), e²=f(2-f); ECEF=((N+h)cos phi cos lambda,(N+h)cos phi sin lambda,(N(1-e²)+h)sin phi). Inverse via tested geodesy library. No lat/lon arithmetic for distances.

## Frame graph and revisions
FrameRef = {kind,id,revision,convention}; session frames ephemeral and epoch-bound. Map and anchor revisions immutable, optimistic write precondition. Anchor pose stored relative to stable map frame; global map adjustment changes map-to-global edge, not all anchor coordinates. If local map frame changes, publish explicit old-to-new transform and migrate atomically or return revision mismatch. Never compose edges across unknown revisions. Marker binding references map, dictionary, marker id, physical instance id, size, version and status; same printed ID is not globally unique. A single moved marker cannot verify room identity. Keep historical binding identity even if payload archived.

## Migration
Existing prototype local Y-up poses retain numeric values; old schema 1 examples labeled ENU are ambiguous. Only migrate records with known producer convention; quarantine unknown records rather than guessing. New schema 2 explicitly declares frame references. Bench v1 errorVec remains Y-up. Add new fields via versioned contract, not silent reinterpretation.

## Acceptance
Cross-platform fixtures in tests/contracts/frame-vectors.json; compare translations 1e-9 m and quaternion angular distance 1e-7 rad for double precision. Include inverse, composition, basis changes, q/-q, near-pole ECEF, invalid values and stale revisions. Float32 adapters use separate measured tolerances. No claim of field accuracy from transform tests.
