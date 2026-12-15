using System;
using System.Collections.Generic;
using System.Linq;

namespace ArMap.Sdk
{
    /// <summary>
    /// Hand occlusion: the player's hand (or a pet, a child leaning in) close to the camera hides
    /// the virtual objects behind it, with the sharp edge of a segmentation mask.
    /// Engine-free and segmenter-free: the game runs any person / pet segmenter on a small camera
    /// frame and passes the binary mask (rows top to bottom). Exact port of
    /// prototypes/visual-tracking/src/hand-occluder.ts (golden vectors: sdk/vectors/hand-occlusion-v0.json).
    /// </summary>
    public sealed class HandOcclusionOptions
    {
        /// <summary>Blobs smaller than this share of the picture are noise.</summary>
        public double MinShare = 0.004;
        /// <summary>Depth probes per blob.</summary>
        public int Probes = 20;
        /// <summary>Nearer than this, m, a blob is "in front of the virtual objects".</summary>
        public double NearM = 1.3;
        /// <summary>Without depth, a hand is assumed this far, m (arm's length).</summary>
        public double HandGuessM = 0.45;
        /// <summary>A mask older than this, ms, is dropped (stretched on slow segmenters).</summary>
        public double MaskTtlMs = 450;
        /// <summary>Without depth readings this long, ms, the phone is taken to have no depth.</summary>
        public double DepthTtlMs = 600;
    }

    /// <summary>A connected blob of the mask.</summary>
    public sealed class MaskBlob
    {
        /// <summary>Cells of the blob (index y * w + x, rows top to bottom).</summary>
        public List<int> Cells = new List<int>();
        /// <summary>Touches the bottom, left or right edge: hands come into the picture from there.</summary>
        public bool FromEdge;
        /// <summary>A few cells spread over the blob, for reading its depth.</summary>
        public List<int> Probes = new List<int>();
    }

    public struct OccluderCard
    {
        /// <summary>Distance along the camera's forward axis, m.</summary>
        public double DistanceM;
        /// <summary>Card size, m: covers the whole view at that distance, with a margin.</summary>
        public double WidthM, HeightM;
    }

    /// <summary>What to draw now.</summary>
    public sealed class HandOcclusionFrame
    {
        /// <summary>0/255 per cell, rows top to bottom, same size as the segmenter's mask.</summary>
        public byte[] Mask;
        public int W, H;
        /// <summary>Where to put the card, m.</summary>
        public double DistanceM;
        /// <summary>How many blobs hide the virtual objects.</summary>
        public int Blobs;
    }

    public static class HandMask
    {
        /// <summary>Connected blobs of the mask (non-zero = foreground), 4-neighbour, largest first.</summary>
        public static List<MaskBlob> Blobs(IReadOnlyList<byte> mask, int w, int h, HandOcclusionOptions o = null)
        {
            o ??= new HandOcclusionOptions();
            if (mask == null) throw new ArgumentNullException(nameof(mask));
            if (w <= 0 || h <= 0 || mask.Count < w * h) throw new ArgumentException("mask must hold w × h cells");
            var seen = new bool[w * h];
            var outp = new List<MaskBlob>();
            var stack = new Stack<int>();
            int min = Math.Max(4, (int)Math.Round(w * h * o.MinShare, MidpointRounding.AwayFromZero));
            for (int start = 0; start < w * h; start++)
            {
                if (mask[start] == 0 || seen[start]) continue;
                var b = new MaskBlob();
                seen[start] = true;
                stack.Push(start);
                while (stack.Count > 0)
                {
                    int i = stack.Pop();
                    b.Cells.Add(i);
                    int x = i % w, y = i / w;
                    if (y == h - 1 || x == 0 || x == w - 1) b.FromEdge = true;
                    if (x > 0 && mask[i - 1] != 0 && !seen[i - 1]) { seen[i - 1] = true; stack.Push(i - 1); }
                    if (x < w - 1 && mask[i + 1] != 0 && !seen[i + 1]) { seen[i + 1] = true; stack.Push(i + 1); }
                    if (y > 0 && mask[i - w] != 0 && !seen[i - w]) { seen[i - w] = true; stack.Push(i - w); }
                    if (y < h - 1 && mask[i + w] != 0 && !seen[i + w]) { seen[i + w] = true; stack.Push(i + w); }
                }
                if (b.Cells.Count < min) continue;
                int step = Math.Max(1, b.Cells.Count / o.Probes);
                for (int k = step / 2; k < b.Cells.Count && b.Probes.Count < o.Probes; k += step) b.Probes.Add(b.Cells[k]);
                outp.Add(b);
            }
            return outp.OrderByDescending(b => b.Cells.Count).ToList();
        }

        /// <summary>
        /// Depth of each blob from a depth function (u, v in 0..1, rows top-down → metres, 0 or NaN
        /// where unknown): the median of its probes, NaN with fewer than 3 valid readings.
        /// </summary>
        public static double[] Depths(IReadOnlyList<MaskBlob> blobs, int w, int h, Func<double, double, double> depthAt)
        {
            return blobs.Select(b =>
            {
                var v = new List<double>();
                foreach (int i in b.Probes)
                {
                    int x = i % w, y = i / w;
                    double d;
                    try { d = depthAt((x + 0.5) / w, (y + 0.5) / h); }
                    catch (Exception) { d = 0; }
                    if (d > 0.05 && !double.IsNaN(d) && !double.IsInfinity(d)) v.Add(d);
                }
                if (v.Count < 3) return double.NaN;
                v.Sort();
                return v[v.Count / 2];
            }).ToArray();
        }

        /// <summary>
        /// Which blobs hide the virtual objects, and how far the hiding card goes. depths null: the
        /// phone has no depth, only blobs coming in from the edges count.
        /// </summary>
        public static (List<MaskBlob> Keep, double DistanceM) PickOccluders(IReadOnlyList<MaskBlob> blobs, double[] depths, HandOcclusionOptions o = null)
        {
            o ??= new HandOcclusionOptions();
            if (depths == null) return (blobs.Where(b => b.FromEdge).ToList(), o.HandGuessM);
            var keep = new List<MaskBlob>();
            double far = 0;
            for (int i = 0; i < blobs.Count; i++)
            {
                double d = depths[i];
                if (double.IsNaN(d))
                {
                    if (blobs[i].FromEdge) { keep.Add(blobs[i]); far = Math.Max(far, o.HandGuessM); }
                    continue;
                }
                if (d > 0.08 && d < o.NearM) { keep.Add(blobs[i]); far = Math.Max(far, d); }
            }
            return (keep, far != 0 ? far : o.HandGuessM);
        }

        /// <summary>The mask to draw: kept blobs as 255, grown by <paramref name="grow"/> cells.</summary>
        public static byte[] Paint(IEnumerable<MaskBlob> keep, int w, int h, int grow = 1)
        {
            var o = new byte[w * h];
            foreach (var b in keep)
                foreach (int i in b.Cells)
                {
                    int x = i % w, y = i / w;
                    for (int dy = -grow; dy <= grow; dy++)
                    {
                        int yy = y + dy;
                        if (yy < 0 || yy >= h) continue;
                        for (int dx = -grow; dx <= grow; dx++)
                        {
                            int xx = x + dx;
                            if (xx >= 0 && xx < w) o[yy * w + xx] = 255;
                        }
                    }
                }
            return o;
        }

        /// <summary>
        /// Which segmenter classes count as foreground: person, cat and dog when the model has them
        /// (DeepLab); otherwise anything but class 0 (a selfie or hand model).
        /// </summary>
        public static bool[] ForegroundClasses(IReadOnlyList<string> labels, IEnumerable<string> foreground = null)
        {
            var fg = new HashSet<string>((foreground ?? new[] { "person", "cat", "dog" }).Select(s => s.ToLowerInvariant()));
            var ls = labels.Select(l => l.ToLowerInvariant()).ToArray();
            return ls.Any(fg.Contains) ? ls.Select(fg.Contains).ToArray() : ls.Select((_, i) => i != 0).ToArray();
        }

        /// <summary>A binary mask (1 = foreground) from a segmenter's category mask.</summary>
        public static byte[] FromCategories(IReadOnlyList<byte> categories, bool[] isForeground)
        {
            var o = new byte[categories.Count];
            for (int i = 0; i < o.Length; i++) o[i] = categories[i] < isForeground.Length && isForeground[categories[i]] ? (byte)1 : (byte)0;
            return o;
        }

        /// <summary>
        /// A card facing the camera at distanceM that covers the view; tanHalfX/Y are tangents of the
        /// half field of view. The margin covers off-centre lenses and the mask's own lag.
        /// </summary>
        public static OccluderCard Card(double distanceM, double tanHalfX, double tanHalfY, double nearM = 0.05, double margin = 1.4)
        {
            double d = Math.Max(distanceM, nearM * 1.5);
            return new OccluderCard { DistanceM = d, WidthM = 2 * d * tanHalfX * margin, HeightM = 2 * d * tanHalfY * margin };
        }
    }

    /// <summary>
    /// Hand occlusion over time. Feed it each segmenter answer (<see cref="PushMask"/>) and, on
    /// phones with a depth map, depth readings (<see cref="PushDepth"/>); ask <see cref="Current"/>
    /// every render frame.
    /// </summary>
    public sealed class HandOcclusion
    {
        private readonly HandOcclusionOptions _o;
        private List<MaskBlob> _blobs = new List<MaskBlob>();
        private int _w, _h;
        private double _maskAt = double.NegativeInfinity, _depthAt = double.NegativeInfinity;
        private double[] _depths;
        private HandOcclusionFrame _frame;
        private double _latency, _intervalMs;

        public HandOcclusion(HandOcclusionOptions o = null) { _o = o ?? new HandOcclusionOptions(); }

        /// <summary>
        /// A segmenter answer (non-zero = person/pet, rows top to bottom). sentAtMs (when the frame
        /// went to the segmenter) and intervalMs (how often frames are sent) stretch the lifetime
        /// on slow phones.
        /// </summary>
        public void PushMask(IReadOnlyList<byte> mask, int w, int h, double nowMs, double? sentAtMs = null, double? intervalMs = null)
        {
            _blobs = HandMask.Blobs(mask, w, h, _o);
            _w = w; _h = h;
            _maskAt = nowMs;
            _depths = null;
            if (sentAtMs.HasValue) _latency = Math.Max(0, nowMs - sentAtMs.Value);
            if (intervalMs.HasValue) _intervalMs = intervalMs.Value;
            _frame = nowMs - _depthAt > _o.DepthTtlMs ? Build(null) : null;
        }

        /// <summary>The segmenter found nothing (or failed): nothing hides the virtual objects.</summary>
        public void Clear()
        {
            _blobs = new List<MaskBlob>();
            _frame = null;
        }

        /// <summary>A depth map is available this frame (u, v in 0..1, rows top-down → metres).</summary>
        public void PushDepth(Func<double, double, double> depthAt, double nowMs)
        {
            _depthAt = nowMs;
            if (_depths != null || _blobs.Count == 0) return;
            _depths = HandMask.Depths(_blobs, _w, _h, depthAt);
            _frame = Build(_depths);
        }

        /// <summary>What to draw now, or null: hide the card.</summary>
        public HandOcclusionFrame Current(double nowMs)
        {
            if (_frame == null) return null;
            double ttl = Math.Max(_o.MaskTtlMs, _intervalMs + 2 * _latency);
            return nowMs - _maskAt > ttl ? null : _frame;
        }

        private HandOcclusionFrame Build(double[] depths)
        {
            var (keep, dist) = HandMask.PickOccluders(_blobs, depths, _o);
            if (keep.Count == 0) return null;
            return new HandOcclusionFrame { Mask = HandMask.Paint(keep, _w, _h), W = _w, H = _h, DistanceM = dist, Blobs = keep.Count };
        }
    }
}
