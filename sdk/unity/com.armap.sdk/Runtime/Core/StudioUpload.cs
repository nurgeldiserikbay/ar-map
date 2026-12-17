using System;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace ArMap.Sdk
{
    /// <summary>
    /// What the device says about one Studio capture (docs/contracts/studio-capture-v1.md). The task fields
    /// (<see cref="TaskId"/>, scope, <see cref="BaseRevision"/>, <see cref="Generation"/>) come from the task the server
    /// assigned. Everything here is an untrusted client claim: the server checks it again.
    /// </summary>
    public sealed class StudioCaptureInfo
    {
        /// <summary>Stable id of this capture: keep it for every retry of the same bytes (<see cref="StudioUpload.NewCaptureId"/>).</summary>
        public string CaptureId;
        public string TaskId, SpaceId, MapId, FrameId;
        /// <summary>The map head the task was assigned on; null for a new map.</summary>
        public string BaseRevision;
        public long Generation;
        /// <summary>android, ios, web, unity-android or unity-ios.</summary>
        public string Platform = "unity-android";
        /// <summary>arcore, arkit, webxr, native-vo, wasm-vo or marker (must fit <see cref="Platform"/>).</summary>
        public string Provider = "native-vo";
        /// <summary>The app build (e.g. a commit id); [A-Za-z0-9_-]{1,80}.</summary>
        public string BuildId;
        public long DurationMs;
        public long Frames, TrackingFrames;
        /// <summary>Heuristic share of the room looked at, 0..1; null when unknown (never 0 for unknown).</summary>
        public double? Coverage;
        /// <summary>Position error in metres; null when unknown.</summary>
        public double? PositionSigmaM;
        /// <summary>Only with a measured <see cref="PositionSigmaM"/>; a claim, not evidence.</summary>
        public bool Calibrated;
    }

    /// <summary>
    /// The Studio capture upload (docs/contracts/studio-upload-v1.md): 4 bytes big-endian manifest length, the
    /// studio-capture-v1 manifest as UTF-8 JSON (≤ 8192 bytes), then the exact UTF-8 bytes of the map-draft-v1.
    /// The map bytes are hashed and sent as they are (no re-serialisation), so a retry sends the same bytes.
    /// </summary>
    public static class StudioUpload
    {
        public const int MaxManifestBytes = 8192;
        public const int MaxMapBytes = 10485760;
        public const int MaxLandmarks = 10000;

        private static readonly Dictionary<string, string[]> Providers = new Dictionary<string, string[]>
        {
            ["android"] = new[] { "arcore", "native-vo", "marker" },
            ["ios"] = new[] { "arkit", "native-vo", "marker" },
            ["web"] = new[] { "webxr", "wasm-vo", "marker" },
            ["unity-android"] = new[] { "arcore", "native-vo", "marker" },
            ["unity-ios"] = new[] { "arkit", "native-vo", "marker" },
        };

        /// <summary>A new random capture id ("cap-" + 32 hex digits).</summary>
        public static string NewCaptureId()
        {
            var b = new byte[16];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(b);
            return "cap-" + Hex(b);
        }

        public static string Sha256Hex(byte[] bytes)
        {
            using (var h = SHA256.Create()) return Hex(h.ComputeHash(bytes));
        }

        /// <summary>
        /// The manifest for <paramref name="mapBytes"/> (a map-draft-v1 from <see cref="MapDraft.ToJson"/>, as UTF-8).
        /// Checks what the server checks first: fields of the manifest, producer "device", the draft's scope equal to
        /// the task's, and the landmark count (taken from the draft). Throws <see cref="SdkException"/> InvalidArgument.
        /// </summary>
        public static byte[] Manifest(StudioCaptureInfo c, byte[] mapBytes)
        {
            if (c == null) throw Bad("capture info");
            if (mapBytes == null || mapBytes.Length < 1 || mapBytes.Length > MaxMapBytes) throw Bad("map size");
            int landmarks = CheckDraft(mapBytes, c);
            foreach (var (k, v) in new[] { ("captureId", c.CaptureId), ("taskId", c.TaskId), ("spaceId", c.SpaceId), ("mapId", c.MapId), ("frameId", c.FrameId), ("buildId", c.BuildId) })
                if (!Ids.Valid(v)) throw Bad(k);
            if (c.BaseRevision != null && !Ids.Valid(c.BaseRevision)) throw Bad("baseRevision");
            if (c.Generation < 0 || c.Generation > Ids.MaxSafeInteger) throw Bad("generation");
            if (c.Platform == null || !Providers.TryGetValue(c.Platform, out var allowed)) throw Bad("platform");
            if (Array.IndexOf(allowed, c.Provider) < 0) throw Bad("provider/platform");
            if (c.DurationMs < 1 || c.DurationMs > 86400000) throw Bad("durationMs");
            if (c.Frames < 1 || c.Frames > 10000000) throw Bad("frames");
            if (c.TrackingFrames < 0 || c.TrackingFrames > c.Frames) throw Bad("trackingFrames");
            if (c.Coverage.HasValue && !(c.Coverage.Value >= 0 && c.Coverage.Value <= 1)) throw Bad("coverage");
            if (c.PositionSigmaM.HasValue && !(c.PositionSigmaM.Value >= 0 && c.PositionSigmaM.Value <= 1000)) throw Bad("positionSigmaM");
            if (c.Calibrated && !c.PositionSigmaM.HasValue) throw Bad("calibrated");

            var sb = new StringBuilder(512);
            sb.Append("{\"schema\":1,\"captureId\":\"").Append(c.CaptureId)
              .Append("\",\"taskId\":\"").Append(c.TaskId)
              .Append("\",\"spaceId\":\"").Append(c.SpaceId)
              .Append("\",\"mapId\":\"").Append(c.MapId)
              .Append("\",\"frameId\":\"").Append(c.FrameId)
              .Append("\",\"baseRevision\":").Append(c.BaseRevision == null ? "null" : "\"" + c.BaseRevision + "\"")
              .Append(",\"generation\":").Append(c.Generation.ToString(CultureInfo.InvariantCulture))
              .Append(",\"mapSha256\":\"").Append(Sha256Hex(mapBytes))
              .Append("\",\"platform\":\"").Append(c.Platform)
              .Append("\",\"provider\":\"").Append(c.Provider)
              .Append("\",\"buildId\":\"").Append(c.BuildId)
              .Append("\",\"durationMs\":").Append(c.DurationMs.ToString(CultureInfo.InvariantCulture))
              .Append(",\"quality\":{\"frames\":").Append(c.Frames.ToString(CultureInfo.InvariantCulture))
              .Append(",\"trackingFrames\":").Append(c.TrackingFrames.ToString(CultureInfo.InvariantCulture))
              .Append(",\"landmarks\":").Append(landmarks.ToString(CultureInfo.InvariantCulture))
              .Append(",\"coverage\":").Append(Num(c.Coverage))
              .Append(",\"positionSigmaM\":").Append(Num(c.PositionSigmaM))
              .Append(",\"calibrated\":").Append(c.Calibrated ? "true" : "false")
              .Append("}}");
            var bytes = new UTF8Encoding(false).GetBytes(sb.ToString());
            if (bytes.Length > MaxManifestBytes) throw Bad("manifest size");
            return bytes;
        }

        /// <summary>The upload body: length prefix, manifest, map bytes.</summary>
        public static byte[] Frame(byte[] manifest, byte[] mapBytes)
        {
            if (manifest == null || manifest.Length < 1 || manifest.Length > MaxManifestBytes) throw Bad("manifest size");
            if (mapBytes == null || mapBytes.Length < 1 || mapBytes.Length > MaxMapBytes) throw Bad("map size");
            var r = new byte[4 + manifest.Length + mapBytes.Length];
            r[0] = (byte)(manifest.Length >> 24); r[1] = (byte)(manifest.Length >> 16); r[2] = (byte)(manifest.Length >> 8); r[3] = (byte)manifest.Length;
            Buffer.BlockCopy(manifest, 0, r, 4, manifest.Length);
            Buffer.BlockCopy(mapBytes, 0, r, 4 + manifest.Length, mapBytes.Length);
            return r;
        }

        /// <summary>Landmark count of a device draft whose scope matches the task.</summary>
        private static int CheckDraft(byte[] mapBytes, StudioCaptureInfo c)
        {
            Dictionary<string, object> d;
            try { d = StrictJson.Parse(new UTF8Encoding(false, true).GetString(mapBytes)) as Dictionary<string, object>; }
            catch (Exception) { throw Bad("map is not strict UTF-8 JSON"); }
            if (d == null) throw Bad("map");
            if (!(d.TryGetValue("schema", out var s) && s is double sd && sd == 1)) throw Bad("map schema");
            if (!(d.TryGetValue("producer", out var p) && p as string == "device")) throw Bad("map producer must be device");
            foreach (var (k, v) in new[] { ("spaceId", c.SpaceId), ("mapId", c.MapId), ("frameId", c.FrameId), ("baseRevision", c.BaseRevision) })
            {
                if (!d.TryGetValue(k, out var dv)) throw Bad("map " + k);
                if (!Equals(dv as string, v) || (dv != null && !(dv is string))) throw Bad("map " + k + " differs from the task");
            }
            if (!(d.TryGetValue("landmarks", out var l) && l is List<object> list) || list.Count < 1 || list.Count > MaxLandmarks) throw Bad("map landmarks");
            return list.Count;
        }

        private static string Num(double? v) => v.HasValue ? v.Value.ToString("R", CultureInfo.InvariantCulture) : "null";

        private static string Hex(byte[] b)
        {
            var sb = new StringBuilder(b.Length * 2);
            foreach (var x in b) sb.Append(x.ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }

        private static SdkException Bad(string what) => new SdkException(SdkErrorCode.InvalidArgument, "studio capture: " + what, false);
    }
}
