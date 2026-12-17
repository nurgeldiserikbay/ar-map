using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace ArMap.Sdk
{
    /// <summary>A map point with its brief256-v1 descriptor (8 words; bit i is bit i mod 32 of word i / 32).</summary>
    public readonly struct MapLandmark
    {
        public readonly V3 X;
        public readonly int Seen;
        public readonly bool Anchored;
        public readonly uint[] Descriptor;
        public MapLandmark(V3 x, int seen, bool anchored, uint[] descriptor)
        {
            if (descriptor == null || descriptor.Length != 8) throw new ArgumentException("descriptor must have 8 words");
            X = x; Seen = seen; Anchored = anchored; Descriptor = descriptor;
        }
    }

    /// <summary>
    /// Writes a map draft (map-draft-v1, schemas/map-draft-v1.schema.json; format owned by docs/contracts/map-v1.md)
    /// from a tracker's map with descriptors, as the web MapBuilder does: what a device sends for review, never camera
    /// images. Selection here is deliberately simple (points seen at least <see cref="Options.MinSeen"/> times, inside
    /// the schema's ±1000 m box, at most 10000, most-seen first); the web builder's coverage thinning is not ported.
    /// </summary>
    public static class MapDraft
    {
        public sealed class Options
        {
            public string SpaceId, MapId, FrameId;
            public string BaseRevision;
            /// <summary>"device" for a phone, "synthetic" for the bench.</summary>
            public string Producer = "device";
            public int MinSeen = 3;
            public int MaxLandmarks = 10000;
        }

        /// <summary>brief256-v1 wire encoding: words little endian, 64 lowercase hex characters (as mapping.ts).</summary>
        public static string DescriptorToHex(uint[] d)
        {
            if (d == null || d.Length != 8) throw new ArgumentException("descriptor must have 8 words");
            var sb = new StringBuilder(64);
            foreach (uint w in d)
                for (int b = 0; b < 4; b++) sb.Append(((w >> (8 * b)) & 0xff).ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }

        public static uint[] DescriptorFromHex(string h)
        {
            if (h == null || h.Length != 64) throw new ArgumentException("descriptor must be 64 lowercase hex chars");
            var d = new uint[8];
            for (int w = 0; w < 8; w++)
                for (int b = 0; b < 4; b++)
                {
                    string pair = h.Substring(8 * w + 2 * b, 2);
                    if (!IsLowerHex(pair[0]) || !IsLowerHex(pair[1])) throw new ArgumentException("descriptor must be 64 lowercase hex chars");
                    d[w] |= (uint)Convert.ToByte(pair, 16) << (8 * b);
                }
            return d;
        }

        private static bool IsLowerHex(char c) => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');

        private static bool IsId(string s)
        {
            if (string.IsNullOrEmpty(s) || s.Length > 80) return false;
            foreach (char c in s)
                if (!(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '_' || c == '-')) return false;
            return true;
        }

        /// <summary>The landmarks that go into the draft, in draft order.</summary>
        public static List<MapLandmark> Select(IReadOnlyList<MapLandmark> map, Options o)
        {
            var keep = new List<MapLandmark>();
            foreach (var l in map)
            {
                if (l.Seen < o.MinSeen) continue;
                if (!(Math.Abs(l.X.X) <= 1000 && Math.Abs(l.X.Y) <= 1000 && Math.Abs(l.X.Z) <= 1000)) continue;
                keep.Add(l);
            }
            // Most-seen first; ties keep the tracker's order (stable).
            var idx = new int[keep.Count];
            for (int i = 0; i < idx.Length; i++) idx[i] = i;
            var sorted = new List<MapLandmark>(keep);
            Array.Sort(idx, (a, b) => keep[b].Seen != keep[a].Seen ? keep[b].Seen.CompareTo(keep[a].Seen) : a.CompareTo(b));
            sorted.Clear();
            for (int i = 0; i < idx.Length && i < o.MaxLandmarks; i++) sorted.Add(keep[idx[i]]);
            return sorted;
        }

        /// <summary>
        /// The landmarks of a map draft or a published revision body, for <see cref="NativeTracker.LoadPriorMap"/> (as
        /// mapping.ts priorFromDraft): in file order, landmarks without a descriptor skipped. Throws
        /// SdkException(InvalidArgument) when the JSON is malformed, the convention is not RH_Y_UP, the map has no
        /// brief256-v1 descriptors, or a landmark breaks the draft's rules (position outside ±1000 m, bad hex).
        /// </summary>
        public static List<MapLandmark> PriorFromJson(string json)
        {
            try
            {
                var o = (Dictionary<string, object>)StrictJson.Parse(json);
                if (!(o.TryGetValue("convention", out var c) && c as string == "RH_Y_UP")) throw Bad("unsupported convention");
                if (!(o.TryGetValue("descriptorAlgorithm", out var a) && a as string == "brief256-v1"))
                    throw Bad("map has no brief256-v1 descriptors: cannot relocalise against it");
                var list = new List<MapLandmark>();
                foreach (var lv in (List<object>)o["landmarks"])
                {
                    var l = (Dictionary<string, object>)lv;
                    if (!l.TryGetValue("descriptor", out var dv) || dv == null) continue;
                    var p = (List<object>)l["position"];
                    if (p.Count != 3) throw Bad("position");
                    var x = new double[3];
                    for (int i = 0; i < 3; i++)
                    {
                        x[i] = (double)p[i];
                        if (!(Math.Abs(x[i]) <= 1000)) throw Bad("position");
                    }
                    int seen = 1;
                    if (l.TryGetValue("observations", out var ov) && ov is double od && od >= 1 && od <= 1000000 && od == Math.Floor(od)) seen = (int)od;
                    uint[] d;
                    try { d = DescriptorFromHex((string)dv); }
                    catch (ArgumentException) { throw Bad("descriptor"); }
                    list.Add(new MapLandmark(new V3(x[0], x[1], x[2]), seen, true, d));
                }
                if (list.Count == 0) throw Bad("no landmarks with descriptors");
                return list;
            }
            catch (StrictJson.JsonException e) { throw Bad(e.Message); }
            catch (InvalidCastException) { throw Bad("type"); }
            catch (KeyNotFoundException) { throw Bad("missing field"); }
            catch (NullReferenceException) { throw Bad("type"); }
        }

        private static SdkException Bad(string what) => new SdkException(SdkErrorCode.InvalidArgument, "map draft: " + what, false);

        /// <summary>The draft as JSON. Throws when an id is malformed or nothing is left to send (the schema needs ≥ 1 landmark).</summary>
        public static string ToJson(IReadOnlyList<MapLandmark> map, Options o)
        {
            if (o == null) throw new ArgumentNullException(nameof(o));
            if (!IsId(o.SpaceId) || !IsId(o.MapId) || !IsId(o.FrameId) || (o.BaseRevision != null && !IsId(o.BaseRevision)))
                throw new ArgumentException("spaceId, mapId, frameId and baseRevision must be 1–80 characters of A–Z a–z 0–9 _ -");
            if (o.Producer != "device" && o.Producer != "synthetic") throw new ArgumentException("producer must be device or synthetic");
            var sel = Select(map, o);
            if (sel.Count == 0) throw new InvalidOperationException("no map points seen often enough for a draft");
            var inv = CultureInfo.InvariantCulture;
            var sb = new StringBuilder();
            sb.Append("{\"schema\":1,\"spaceId\":\"").Append(o.SpaceId).Append("\",\"mapId\":\"").Append(o.MapId)
              .Append("\",\"baseRevision\":").Append(o.BaseRevision == null ? "null" : "\"" + o.BaseRevision + "\"")
              .Append(",\"frameId\":\"").Append(o.FrameId).Append("\",\"convention\":\"RH_Y_UP\",\"producer\":\"").Append(o.Producer)
              .Append("\",\"descriptorAlgorithm\":\"brief256-v1\",\"landmarks\":[");
            for (int i = 0; i < sel.Count; i++)
            {
                var l = sel[i];
                if (i > 0) sb.Append(',');
                sb.Append("{\"id\":\"lm-").Append(i.ToString(inv)).Append("\",\"position\":[")
                  .Append(l.X.X.ToString("R", inv)).Append(',').Append(l.X.Y.ToString("R", inv)).Append(',').Append(l.X.Z.ToString("R", inv))
                  .Append("],\"descriptor\":\"").Append(DescriptorToHex(l.Descriptor)).Append("\",\"observations\":")
                  .Append(Math.Max(1, Math.Min(1000000, l.Seen)).ToString(inv)).Append('}');
            }
            sb.Append("]}");
            return sb.ToString();
        }
    }
}
