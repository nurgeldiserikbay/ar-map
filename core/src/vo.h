// Visual odometry behind the tracker handle (internal; not part of any ABI).
//
// A minimal port of prototypes/visual-tracking/src/tracker.ts: pyramidal KLT tracks refined against their first
// patch, pose from the tracked map points (robust Gauss–Newton from a constant-velocity prediction), marker fusion
// with the drift gates, two-view triangulation of new points and their ray-accumulator refinement, local bundle
// adjustment over a keyframe window, relocalisation by brief256-v1 descriptors when lost. Not ported yet: RANSAC
// re-initialisation of a tracked pose, accelerometer / tightly coupled IMU, loop closure, smoothing. The
// gyroscope, when given, only replaces the rotation of the constant-velocity prediction.
//
// Every buffer is allocated in vo_create for the configured maximum frame size; vo_step allocates nothing and
// cannot fail.
#ifndef AR_MAP_VO_H
#define AR_MAP_VO_H
#include <stddef.h>
#include <stdint.h>

namespace ar_map_internal {

struct Vo;

struct VoMarker {
  bool posed;        // the defining marker passed the phase 1 gates
  double T[12];      // its cam_from_map (CV axes): R row-major, t
  double corners[8]; // pixels, TL TR BR BL
  double rms;        // reprojection RMS of the four corners, px
};

constexpr uint32_t kVoMaxCands = 4;

struct VoFrame {
  int64_t ts_us;
  const uint8_t* data;
  uint32_t width, height, stride;
  double K[4];  // fx, fy, cx, cy
  // Posed copies of the defining marker. duplicate: the image holds more than one copy; then no copy is taken on its
  // own, only the one the live map pose of this frame agrees with.
  VoMarker cands[kVoMaxCands];
  uint32_t n_cands;
  bool duplicate;
  // Gyroscope (optional): the camera rotation since the previous frame given to vo_step, as
  // R_cam_from_map(this frame) = gyro_dR · R_cam_from_map(previous frame). Bias already removed.
  bool has_gyro;
  double gyro_dR[9];
};

enum VoState { kVoNone = 0, kVoTracking = 1, kVoLimited = 2 };
enum VoSource { kVoSrcNone = 0, kVoSrcMarker = 1, kVoSrcMarkerMap = 2, kVoSrcMap = 3, kVoSrcReloc = 4 };

struct VoResult {
  int state;   // VoState; kVoNone: no pose this frame
  int source;  // VoSource
  bool marker_used;
  double T[12];  // cam_from_map when posed
  double rms;    // reprojection RMS of the correspondences behind the pose, px
  uint32_t inliers;
  uint32_t tracks, landmarks, new_landmarks;  // diagnostics
  bool ba;                                    // a local BA adjusted this frame
  bool loop;                                  // a markerless loop closure corrected the map this frame
};

// nullptr when the buffers cannot be allocated.
// outdoor: floor prior and floor seeding (AR_TRACKER_CONFIG_OUTDOOR).
Vo* vo_create(uint32_t max_width, uint32_t max_height, double marker_size_m, bool outdoor);
void vo_destroy(Vo* vo);
void vo_reset(Vo* vo);
void vo_step(Vo* vo, const VoFrame& f, VoResult* out);

struct VoMapPoint {
  double X[3];
  int32_t seen;
  bool anchored;
  uint32_t desc[8];  // brief256-v1 at creation
};
// Landmark slots in use (high-water mark) and one slot: false when the slot holds no live landmark.
uint32_t vo_landmark_slots(const Vo* vo);
uint32_t vo_landmarks_alive(const Vo* vo);
bool vo_landmark(const Vo* vo, uint32_t slot, VoMapPoint* out);
// Start a new session from a prior map (tracker.ts loadPriorMap): vo_prior_begin resets (false, nothing changed: the
// multi-scale search buffers, allocated by the first call only, cannot be allocated); each vo_prior_add makes one
// frozen landmark (X, desc, seen used; false when kVoMaxPriorPoints are already in). The tracker then searches for
// them from the next frame, at several image scales until the first pose.
constexpr uint32_t kVoMaxPriorPoints = 3000;
bool vo_prior_begin(Vo* vo);
bool vo_prior_add(Vo* vo, const VoMapPoint& p);

}  // namespace ar_map_internal
#endif
