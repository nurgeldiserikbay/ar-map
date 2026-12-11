namespace ArMap.Sdk
{
    public enum VoState { Initializing, Tracking, Limited, Lost }

    /// <summary>
    /// A visual-odometry tracker as the pose provider of MarkerSpatialSession: same mapping as
    /// sdk/web/src/vo-source.ts (STANDARD; the session frame is the VO frame, which the tracker anchors to the room
    /// at its marker, so T_session_from_room is constant). Tracking/Limited → world tracking with a fix (or a
    /// conflict), Initializing → Limited without a fix, Lost → Lost (the next pose opens a new epoch).
    /// </summary>
    public static class VoSource
    {
        public static FrameSample Sample(double captureMonotonicMs, VoState state, bool hasPose, Consistency consistency, RigidPose? roomInVo = null)
        {
            var room = roomInVo ?? Poses.Identity;
            if (!room.IsRigid) throw new System.ArgumentException("roomInVo is not rigid");
            var world = state == VoState.Tracking ? WorldTracking.Tracking : state == VoState.Lost ? WorldTracking.Lost : WorldTracking.Limited;
            bool posed = hasPose && (state == VoState.Tracking || state == VoState.Limited);
            var fix = !posed ? RoomFix.NoFix : consistency == Consistency.Conflict ? RoomFix.ConflictFix : RoomFix.Ok(room, consistency);
            return new FrameSample(captureMonotonicMs, world, fix);
        }
    }
}
