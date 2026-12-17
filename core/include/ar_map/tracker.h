#ifndef AR_MAP_TRACKER_H
#define AR_MAP_TRACKER_H
#include <stdint.h>
#include "ar_map/spatial.h"
#ifdef __cplusplus
extern "C" {
#endif
/* Native camera tracker behind an opaque handle (owner: Claude; plan C3 in
   docs/plans/claude-2026-12-15.md, ABI rules agreed with ChatGPT on PR #180).
   For engines without a JS runtime (Unity on phones without ARCore).
   Additive to ABI v1: new symbols only, no existing function or struct changes.
   Reference implementation: prototypes/visual-tracking/src/tracker.ts.

   DRAFT, tracker ABI 1. Not frozen until ChatGPT's review of the header PR.

   Lifecycle and ownership
   - ar_tracker_create allocates a handle and returns it through *out (status
     AR_OK). On failure *out is unchanged and nothing is allocated.
   - ar_tracker_destroy frees a handle created by ar_tracker_create. NULL is a
     no-op. Destroying a handle twice, or using it after destroy, is undefined:
     the owning wrapper (Unity: a SafeHandle-style Dispose) must make its own
     Dispose idempotent and forbid use after free.
   - One thread at a time per handle: calls on the same handle must be
     serialized by the caller. Independent handles may be used from different
     threads at the same time. The tracker starts no threads of its own.
   - No I/O, no network, no upload. All memory is bounded by the config
     (max_width, max_height, max_markers) and allocated in create; push_frame
     does not allocate (checked by core/test/tracker_test.cpp).
   - Targets: tracker ABI 1 is for 64-bit targets (arm64-v8a, x86_64,
     desktop). Elsewhere create returns AR_RANGE. Struct sizes and every field
     offset are pinned in tracker.cpp; managed wrappers check the same numbers
     (Marshal.SizeOf / Marshal.OffsetOf).

   Calls and failure
   - Every function except destroy returns ar_status. On AR_INVALID (bad
     argument, wrong struct_size/version, non-monotonic timestamp, image larger
     than the config, inconsistent sizes) the tracker state and all outputs are
     unchanged. AR_RANGE: a value is valid but outside what this build supports.
   - Input buffers are borrowed for the duration of the call only. The caller
     guarantees that data really holds data_len readable bytes, that markers
     holds marker_count entries, and that no input aliases the result.
     The tracker reads only stride_bytes * (height - 1) + width bytes of data.
   - The tracking state is reported in the result, not as ar_status: a frame in
     which the camera is lost is a successful call with state AR_TRACK_LOST.

   Frames and units
   - Map frame: right-handed, Y up, metres (spatial-frames-v1). The printed
     marker with config.marker_id defines it as in marker.ts: origin at the
     marker centre, +X = marker +X, +Y = marker normal (out of the paper; up for
     a marker on the floor), +Z = X × Y.
   - Camera frame of the output pose: +X right, +Y up, looking along -Z
     (graphics axes). Pixels: x right, y down, origin at the top-left corner of
     the top-left pixel; pinhole intrinsics fx, fy, cx, cy in the same pixels.
   - Pixels and intrinsics: an undistorted (rectified) pinhole image; lens
     distortion is handled before the call, outside this API. Orientation,
     size and intrinsics describe the very buffer passed in this frame; they may
     change from frame to frame (rotation of the phone, resolution switch).
   - Timestamps: one monotonic clock per handle (e.g. the camera's capture
     clock), microseconds, strictly increasing (a repeat or a step back is
     AR_INVALID). reset forgets it.
   - Reset starts a new pose epoch: poses and anchors from before the reset
     are not comparable with later ones, and the wrapper must invalidate them.
   - Markers: ARUCO_MIP_36h12 ids 0..249 (others are AR_INVALID). Corners in
     the printed marker's own order TL, TR, BR, BL after the detector decoded
     its orientation (ArucoDetector / js-aruco2 output), not in screen order.
   - A marker pose is accepted only if: the projected quad is convex, wound as
     a marker seen from its printed side, sides >= 8 px and area >= 100 px^2,
     no near-collinear corners; all four corners support the refined fit; the
     rotation is proper and finite; every corner is >= 1 cm in front of the
     camera. An RMS under 2 px gives TRACKING, otherwise LIMITED; it is a
     fit-quality gate, not a statement of metric accuracy.
   - Uncertainty: negative = unknown. Unknown is never reported as 0; wrappers
     map it to null. ABI 1 (marker only) always reports unknown; the meaning of
     the scalar sigmas will be defined before any value is reported, and they
     are not a covariance.
   - Scope: these structs are enough for the marker-only tracker. Visual
     odometry, the map and IMU input will come as new versioned structs and
     functions (with their own limits and memory budget), never by changing v1.
   - A pose is only valid when pose_valid = 1 (states TRACKING and LIMITED).
     LOST and INITIALIZING never carry a pose (map_from_camera is identity and
     must not be used). */

#define AR_TRACKER_ABI_VERSION 1u

typedef struct ar_tracker ar_tracker; /* opaque */

typedef enum {
  AR_TRACK_INITIALIZING = 0, /* no pose yet in this session (or since reset) */
  AR_TRACK_TRACKING = 1,     /* pose valid and within the confidence gates */
  AR_TRACK_LIMITED = 2,      /* pose valid but weak (few inliers, high uncertainty) */
  AR_TRACK_LOST = 3          /* had a pose, lost it; no pose */
} ar_track_state;

typedef enum {
  AR_POSE_NONE = 0,
  AR_POSE_MARKER = 1,     /* from the printed marker alone */
  AR_POSE_MARKER_MAP = 2, /* marker fused with the map */
  AR_POSE_MAP = 3,        /* from the map (visual odometry), marker not used */
  AR_POSE_RELOC = 4       /* map relocalisation */
} ar_pose_source;

typedef enum { AR_PIXEL_GRAY8 = 1 } ar_pixel_format;

typedef struct {
  uint32_t struct_size;  /* sizeof(ar_tracker_config_v1) */
  uint32_t version;      /* 1 */
  int32_t marker_id;     /* ARUCO_MIP_36h12 id that defines the map, 0..249 */
  uint32_t max_width;    /* largest frame accepted, pixels, 16..4096 */
  uint32_t max_height;   /* 16..4096 */
  uint32_t max_markers;  /* largest detection list accepted per frame, 1..64 */
  double marker_size_m;  /* printed side of the black square, (0, 10] */
  uint32_t flags;        /* AR_TRACKER_CONFIG_* bits (0: defaults); unknown bits are refused */
  uint32_t reserved;     /* must be 0 */
} ar_tracker_config_v1;

/* Outdoor mode (AR_TRACKER_CAP_OUTDOOR, additive to ABI 1): the map's floor
   (y = 0, where the marker lies) holds the metric scale over long walks with far
   points and carries the pose through a turn on the spot (street). The app
   chooses it: a long hall looks like a street to the depth statistics, and the
   floor prior makes rooms worse. Builds without the bit refuse the flag. */
#define AR_TRACKER_CONFIG_OUTDOOR 0x1u

typedef struct {
  int32_t id;            /* 0..249 */
  uint32_t reserved;     /* must be 0 */
  double corners[8];     /* printed TL, TR, BR, BL (see Markers above): x0 y0 x1 y1 ... (pixels) */
} ar_tracker_marker_v1;

typedef struct {
  uint32_t struct_size;  /* sizeof(ar_tracker_frame_v1) */
  uint32_t version;      /* 1 */
  int64_t timestamp_us;  /* monotonic capture time, strictly increasing */
  uint32_t format;       /* ar_pixel_format */
  uint32_t width;        /* pixels, 16..config.max_width */
  uint32_t height;       /* 16..config.max_height */
  uint32_t stride_bytes; /* width .. width + 4096 */
  uint64_t data_len;     /* >= stride_bytes * (height - 1) + width */
  const uint8_t* data;   /* borrowed for the call */
  double fx, fy, cx, cy; /* intrinsics of this image, pixels; fx, fy > 0 */
  uint32_t markers_detected; /* 1: the detector ran on this frame (markers may be empty); 0: it did not */
  uint32_t marker_count;     /* <= config.max_markers; 0 when markers_detected = 0 */
  const ar_tracker_marker_v1* markers; /* borrowed; may be NULL when marker_count = 0 */
} ar_tracker_frame_v1;

typedef struct {
  uint32_t struct_size;  /* sizeof(ar_tracker_result_v1), set by the caller */
  uint32_t version;      /* 1, set by the caller */
  int64_t timestamp_us;  /* the frame's */
  uint32_t state;        /* ar_track_state */
  uint32_t source;       /* ar_pose_source; AR_POSE_NONE without a pose */
  uint32_t pose_valid;   /* 1 only for TRACKING / LIMITED */
  uint32_t marker_used;  /* the defining marker produced this frame's pose */
  ar_pose map_from_camera; /* valid only when pose_valid = 1 */
  double reproj_rms_px;  /* of the pose's correspondences; < 0 unknown */
  double position_std_m; /* 1 sigma, < 0 unknown */
  double rotation_std_rad; /* 1 sigma, < 0 unknown */
  uint32_t inliers;      /* correspondences supporting the pose */
  uint32_t reserved;
} ar_tracker_result_v1;

/* Tracker ABI version (AR_TRACKER_ABI_VERSION of the build). */
uint32_t ar_tracker_abi_version(void);

/* What this build can do, as AR_TRACKER_CAP_* bits. A wrapper checks the bits
   it needs instead of guessing from the version; later phases add bits (and
   their own versioned structs) without changing v1. Unknown bits are ignored. */
#define AR_TRACKER_CAP_MARKER_POSE 0x1u /* pose from the defining marker (phase 1) */
#define AR_TRACKER_CAP_VISUAL_ODOMETRY 0x2u /* pose from the tracked map without the marker (phase 2) */
#define AR_TRACKER_CAP_GYRO 0x4u /* ar_tracker_set_imu / ar_tracker_push_imu (gyroscope-aided prediction) */
#define AR_TRACKER_CAP_MAP_POINTS 0x8u /* ar_tracker_map_points (sparse map read-out) */
#define AR_TRACKER_CAP_MAP_EXPORT 0x10u /* ar_tracker_map_export (map points with brief256-v1 descriptors) */
#define AR_TRACKER_CAP_PRIOR_MAP 0x20u /* ar_tracker_load_prior_map (find the camera in a saved map) */
#define AR_TRACKER_CAP_OUTDOOR 0x40u /* ar_tracker_config_v1.flags AR_TRACKER_CONFIG_OUTDOOR */
uint32_t ar_tracker_capabilities(void);

ar_status ar_tracker_create(const ar_tracker_config_v1* config, ar_tracker** out);

/* Process one frame. On AR_OK *out is fully written. */
ar_status ar_tracker_push_frame(ar_tracker* tracker, const ar_tracker_frame_v1* frame, ar_tracker_result_v1* out);

/* Back to INITIALIZING: forgets the map, the pose, the last timestamp. The
   next session never inherits a pose from before the reset. */
ar_status ar_tracker_reset(ar_tracker* tracker);

void ar_tracker_destroy(ar_tracker* tracker);

/* ---- IMU input (AR_TRACKER_CAP_GYRO), additive to ABI 1 ------------------

   Optional. Without it the tracker behaves exactly as before. This version
   uses the gyroscope only: it replaces the rotation of the motion-model
   prediction between frames (fast turns, short dropouts). The accelerometer
   is accepted and checked but not used yet. The gyroscope bias is learnt
   online from frames tracked with good confidence; reset forgets it and the
   buffered samples, set_imu keeps neither.

   Clocks: IMU timestamps may run on another clock than the frames; the
   sample for camera time t carries t + imu_minus_camera_us. The offset must
   be known (device profile or platform sensor clock); this version does not
   estimate it.

   Memory: the last 1024 samples are kept in a fixed ring buffer allocated in
   ar_tracker_create; push_imu never allocates. Samples older than the frame
   being predicted from are dropped silently once the buffer is full. */

typedef struct {
  uint32_t struct_size;  /* sizeof(ar_tracker_imu_config_v1) */
  uint32_t version;      /* 1 */
  double camera_from_device[9]; /* rotation CV camera <- IMU (device) frame, row-major, proper (det +1) */
  int64_t imu_minus_camera_us;  /* IMU stamp - camera stamp of the same instant, |x| <= 1 s */
  uint32_t flags;        /* reserved, must be 0 */
  uint32_t reserved;     /* must be 0 */
} ar_tracker_imu_config_v1;

typedef struct {
  int64_t timestamp_us;  /* IMU clock, strictly increasing across calls */
  double gyro_rad_s[3];  /* angular rate in the device frame, |w| <= 50 rad/s */
  double accel_m_s2[3];  /* specific force in the device frame, |a| <= 500 m/s^2 (not used yet) */
} ar_tracker_imu_sample_v1;

typedef struct {
  uint32_t struct_size;  /* sizeof(ar_tracker_imu_batch_v1) */
  uint32_t version;      /* 1 */
  uint32_t count;        /* 1..256 */
  uint32_t reserved;     /* must be 0 */
  const ar_tracker_imu_sample_v1* samples; /* borrowed for the call */
} ar_tracker_imu_batch_v1;

/* Turn the IMU input on (or change its calibration). Forgets buffered
   samples and the learnt bias. Invalid input: AR_INVALID, nothing changes. */
ar_status ar_tracker_set_imu(ar_tracker* tracker, const ar_tracker_imu_config_v1* config);

/* Append samples. AR_INVALID (nothing stored) before set_imu, for a
   malformed batch, a non-finite or out-of-range value, or a timestamp not
   strictly after the previous sample's. */
ar_status ar_tracker_push_imu(ar_tracker* tracker, const ar_tracker_imu_batch_v1* batch);

/* ---- Map read-out (AR_TRACKER_CAP_MAP_POINTS), additive to ABI 1 ---------

   Copies the tracker's current sparse map: the 3D points (landmarks) it
   tracks with, in the map frame (right-handed, +Y up, metres; the marker
   defines it). For room geometry, colliders and occlusion on the app side.
   The map changes every frame (new points, BA, loop corrections), so this is
   a snapshot; call it between push_frame calls on the same thread.

   *count receives the number of points in the map; min(capacity, *count)
   are written to out in an unspecified but stable order. capacity 0 (out
   may then be NULL) only asks for the count. Never allocates. AR_INVALID
   (outputs unchanged) for a NULL tracker or count, or out NULL with
   capacity > 0. */

#define AR_TRACKER_POINT_ANCHORED 0x1u /* made or re-verified while the marker was in view */

typedef struct {
  double position[3];    /* map frame, metres */
  uint32_t seen;         /* frames the point was used in (few = less reliable) */
  uint32_t flags;        /* AR_TRACKER_POINT_* */
} ar_tracker_map_point_v1;

ar_status ar_tracker_map_points(const ar_tracker* tracker, ar_tracker_map_point_v1* out, uint32_t capacity,
                                uint32_t* count);

/* ---- Map export (AR_TRACKER_CAP_MAP_EXPORT), additive to ABI 1 -----------

   As ar_tracker_map_points, with each point's brief256-v1 descriptor (taken
   when the point was made; docs/map-building.md): what a map draft
   (map-draft-v1, descriptorAlgorithm "brief256-v1") needs, so another device
   can find itself in this map. Descriptor words are as in the draft's wire
   encoding: bit i of the descriptor is bit (i mod 32) of word i / 32. Same
   rules as ar_tracker_map_points: snapshot between push_frame calls, never
   allocates, *count = points in the map, min(capacity, *count) written in the
   same order as ar_tracker_map_points. Proposed in issue #251; not yet
   agreed with the contract owner. */

typedef struct {
  double position[3];    /* map frame, metres */
  uint32_t seen;         /* frames the point was used in */
  uint32_t flags;        /* AR_TRACKER_POINT_* */
  uint32_t descriptor[8];
} ar_tracker_map_landmark_v1;

ar_status ar_tracker_map_export(const ar_tracker* tracker, ar_tracker_map_landmark_v1* out, uint32_t capacity,
                                uint32_t* count);

/* ---- Prior map (AR_TRACKER_CAP_PRIOR_MAP), additive to ABI 1 -------------

   Starts a new session from a saved map (for example a published map
   revision, or ar_tracker_map_export of another device), in the same records
   as ar_tracker_map_export: position, descriptor and seen are used, flags are
   ignored. Behaves as ar_tracker_reset, then the points become frozen map
   points: they are never refined, moved by corrections or evicted. The
   session's map frame is the saved map's; no marker is needed. From the next
   push_frame the tracker searches for the map by descriptors (at several
   image scales until the first pose) and reports AR_TRACK_INITIALIZING until
   it finds it, then AR_POSE_RELOC. New points are added to the map as usual.
   A marker in view before the first map pose still gives a marker pose, as
   in an ordinary session; afterwards it is checked against the map.

   count 1..AR_TRACKER_MAX_PRIOR_POINTS. AR_INVALID (nothing changes) for a
   NULL tracker or points, count 0, or a position that is not finite or
   outside ±1000 m. AR_RANGE (nothing changes) for count above the maximum
   (pass the most-seen points first and cut the list) or when the search
   buffers cannot be allocated: unlike every other call except create, the
   first successful load allocates them (about 7 floats per pixel of the
   configured maximum frame), and they are kept until destroy. IMU
   configuration is kept, its samples and learnt state are cleared as by
   reset. Proposed in issue #251; not yet agreed with the contract owner. */

#define AR_TRACKER_MAX_PRIOR_POINTS 3000u

ar_status ar_tracker_load_prior_map(ar_tracker* tracker, const ar_tracker_map_landmark_v1* points, uint32_t count);
#ifdef __cplusplus
}
#endif
#endif
