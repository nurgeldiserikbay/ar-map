using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    /// <summary>Image point in pixels (x right, y down, origin at the top-left pixel corner).</summary>
    public readonly struct Px
    {
        public readonly double X, Y;
        public Px(double x, double y) { X = x; Y = y; }
        public override string ToString() => $"({X}, {Y})";
    }

    /// <summary>A printed marker found in an image: id and corners TL, TR, BR, BL of the printed marker.</summary>
    public sealed class ArucoMarker
    {
        public int Id { get; }
        public Px[] Corners { get; }
        /// <summary>Bit errors corrected (0 = exact code).</summary>
        public int HammingDistance { get; }
        public ArucoMarker(int id, Px[] corners, int hammingDistance) { Id = id; Corners = corners; HammingDistance = hammingDistance; }
    }

    /// <summary>
    /// Printed-marker detector without ARCore: exact C# port of js-aruco2 2.0.0 (MIT,
    /// Copyright (c) 2020 Damiano Falcioni, (c) 2011 Juan Mellado), which the web SDK uses
    /// (prototypes/marker-core/src/detector.ts). Dictionary ARUCO_MIP_36h12 (250 ids). Same
    /// images give the same ids and corners as the web (golden vectors sdk/vectors/aruco-v0.json).
    /// Steps: grey → adaptive threshold (box blur 5, −7) → contours → convex quads → 49×49 warp
    /// → Otsu → 8×8 bit grid → dictionary in 4 rotations.
    /// Not thread-safe: one detector per thread (it keeps its work buffers).
    /// </summary>
    public sealed class ArucoDetector
    {
        public const string DictionaryName = "ARUCO_MIP_36h12";
        public const int MarkSize = 8;
        private const int NBits = 36;
        private const int WarpSize = 49;

        private static readonly long[] Codes =
        {
            0xd2b63a09dL, 0x6001134e5L, 0x1206fbe72L, 0xff8ad6cb4L, 0x85da9bc49L, 0xb461afe9cL, 0x6db51fe13L, 0x5248c541fL,
            0x8f34503L, 0x8ea462eceL, 0xeac2be76dL, 0x1af615c44L, 0xb48a49f27L, 0x2e4e1283bL, 0x78b1f2fa8L, 0x27d34f57eL,
            0x89222fff1L, 0x4c1669406L, 0xbf49b3511L, 0xdc191cd5dL, 0x11d7c3f85L, 0x16a130e35L, 0xe29f27effL, 0x428d8ae0cL,
            0x90d548477L, 0x2319cbc93L, 0xc3b0c3dfcL, 0x424bccc9L, 0x2a081d630L, 0x762743d96L, 0xd0645bf19L, 0xf38d7fd60L,
            0xc6cbf9a10L, 0x3c1be7c65L, 0x276f75e63L, 0x4490a3f63L, 0xda60acd52L, 0x3cc68df59L, 0xab46f9daeL, 0x88d533d78L,
            0xb6d62ec21L, 0xb3c02b646L, 0x22e56d408L, 0xac5f5770aL, 0xaaa993f66L, 0x4caa07c8dL, 0x5c9b4f7b0L, 0xaa9ef0e05L,
            0x705c5750L, 0xac81f545eL, 0x735b91e74L, 0x8cc35cee4L, 0xe44694d04L, 0xb5e121de0L, 0x261017d0fL, 0xf1d439eb5L,
            0xa1a33ac96L, 0x174c62c02L, 0x1ee27f716L, 0x8b1c5ece9L, 0x6a05b0c6aL, 0xd0568dfcL, 0x192d25e5fL, 0x1adbeccc8L,
            0xcfec87f00L, 0xd0b9dde7aL, 0x88dcef81eL, 0x445681cb9L, 0xdbb2ffc83L, 0xa48d96df1L, 0xb72cc2e7dL, 0xc295b53fL,
            0xf49832704L, 0x9968edc29L, 0x9e4e1af85L, 0x8683e2d1bL, 0x810b45c04L, 0x6ac44bfe2L, 0x645346615L, 0x3990bd598L,
            0x1c9ed0f6aL, 0xc26729d65L, 0x83993f795L, 0x3ac05ac5dL, 0x357adff3bL, 0xd5c05565L, 0x2f547ef44L, 0x86c115041L,
            0x640fd9e5fL, 0xce08bbcf7L, 0x109bb343eL, 0xc21435c92L, 0x35b4dfce4L, 0x459752cf2L, 0xec915b82cL, 0x51881eed0L,
            0x2dda7dc97L, 0x2e0142144L, 0x42e890f99L, 0x9a8856527L, 0x8e80d9d80L, 0x891cbcf34L, 0x25dd82410L, 0x239551d34L,
            0x8fe8f0c70L, 0x94106a970L, 0x82609b40cL, 0xfc9caf36L, 0x688181d11L, 0x718613c08L, 0xf1ab7629L, 0xa357bfc18L,
            0x4c03b7a46L, 0x204dedce6L, 0xad6300d37L, 0x84cc4cd09L, 0x42160e5c4L, 0x87d2adfa8L, 0x7850e7749L, 0x4e750fc7cL,
            0xbf2e5dfdaL, 0xd88324da5L, 0x234b52f80L, 0x378204514L, 0xabdf2ad53L, 0x365e78ef9L, 0x49caa6ca2L, 0x3c39ddf3L,
            0xc68c5385dL, 0x5bfcbbf67L, 0x623241e21L, 0xabc90d5ccL, 0x388c6fe85L, 0xda0e2d62dL, 0x10855dfe9L, 0x4d46efd6bL,
            0x76ea12d61L, 0x9db377d3dL, 0xeed0efa71L, 0xe6ec3ae2fL, 0x441faee83L, 0xba19c8ff5L, 0x313035eabL, 0x6ce8f7625L,
            0x880dab58dL, 0x8d3409e0dL, 0x2be92ee21L, 0xd60302c6cL, 0x469ffc724L, 0x87eebeed3L, 0x42587ef7aL, 0x7a8cc4e52L,
            0x76a437650L, 0x999e41ef4L, 0x7d0969e42L, 0xc02baf46bL, 0x9259f3e47L, 0x2116a1dc0L, 0x9f2de4d84L, 0xeffac29L,
            0x7b371ff8cL, 0x668339da9L, 0xd010aee3fL, 0x1cd00b4c0L, 0x95070fc3bL, 0xf84c9a770L, 0x38f863d76L, 0x3646ff045L,
            0xce1b96412L, 0x7a5d45da8L, 0x14e00ef6cL, 0x5e95abfd8L, 0xb2e9cb729L, 0x36c47dd7L, 0xb8ee97c6bL, 0xe9e8f657L,
            0xd4ad2ef1aL, 0x8811c7f32L, 0x47bde7c31L, 0x3adadfb64L, 0x6e5b28574L, 0x33e67cd91L, 0x2ab9fdd2dL, 0x8afa67f2bL,
            0xe6a28fc5eL, 0x72049cdbdL, 0xae65dac12L, 0x1251a4526L, 0x1089ab841L, 0xe2f096ee0L, 0xb0caee573L, 0xfd6677e86L,
            0x444b3f518L, 0xbe8b3a56aL, 0x680a75cfcL, 0xac02baea8L, 0x97d815e1cL, 0x1d4386e08L, 0x1a14f5b0eL, 0xe658a8d81L,
            0xa3868efa7L, 0x3668a9673L, 0xe8fc53d85L, 0x2e2b7edd5L, 0x8b2470f13L, 0xf69795f32L, 0x4589ffc8eL, 0x2e2080c9cL,
            0x64265f7dL, 0x3d714dd10L, 0x1692c6ef1L, 0x3e67f2f49L, 0x5041dad63L, 0x1a1503415L, 0x64c18c742L, 0xa72eec35L,
            0x1f0f9dc60L, 0xa9559bc67L, 0xf32911d0dL, 0x21c0d4ffcL, 0xe01cef5b0L, 0x4e23a3520L, 0xaa4f04e49L, 0xe1c4fcc43L,
            0x208e8f6e8L, 0x8486774a5L, 0x9e98c7558L, 0x2c59fb7dcL, 0x9446a4613L, 0x8292dcc2eL, 0x4d61631L, 0xd05527809L,
            0xa0163852dL, 0x8f657f639L, 0xcca6c3e37L, 0xcb136bc7aL, 0xfc5a83e53L, 0x9aa44fc30L, 0xbdec1bd3cL, 0xe020b9f7cL,
            0x4b8f35fb0L, 0xb8165f637L, 0x33dc88d69L, 0x10a2f7e4dL, 0xc8cb5ff53L, 0xde259ff6bL, 0x46d070dd4L, 0x32d3b9741L,
            0x7075f1c04L, 0x4d58dbea0L
        };

        private static string[] _codeBits;
        // Code value → index; for a repeated value the last index wins, as in js-aruco2's lookup object.
        private static Dictionary<long, int> _codeIndex;

        /// <summary>Marker count of the dictionary.</summary>
        public static int Count => Codes.Length;

        private readonly int _tau;
        private int[] _grey = new int[0], _blur = new int[0], _ring = new int[0], _sums = new int[0], _binary = new int[0];
        private readonly int[] _warp = new int[WarpSize * WarpSize];
        // Contour points of all contours in one growing buffer (no allocation per contour).
        private Pt[] _pts = new Pt[4096];
        private int _ptCount;
        private readonly List<(int, int)> _segs = new List<(int, int)>();
        private readonly List<Pt> _poly = new List<Pt>(16);
        private readonly Stack<(int, int)> _stack = new Stack<(int, int)>();

        private void AddPt(int x, int y)
        {
            if (_ptCount == _pts.Length) Array.Resize(ref _pts, _pts.Length * 2);
            _pts[_ptCount++] = new Pt(x, y);
        }

        /// <summary>
        /// <paramref name="maxHammingDistance"/> as in the web wrapper (default 2). As in js-aruco2 a code
        /// is accepted when its distance is strictly below it, so 2 corrects one bit error.
        /// </summary>
        public ArucoDetector(int maxHammingDistance = 2)
        {
            _tau = maxHammingDistance;
            InitCodes();
        }

        private static void InitCodes()
        {
            if (_codeIndex != null) return;
            var bits = new string[Codes.Length];
            var idx = new Dictionary<long, int>(Codes.Length);
            for (int i = 0; i < Codes.Length; i++)
            {
                bits[i] = Convert.ToString(Codes[i], 2).PadLeft(NBits, '0');
                idx[Codes[i]] = i;
            }
            _codeBits = bits;
            _codeIndex = idx;
        }

        /// <summary>Bit grid of a marker including the black border: 8×8, 1 = white (for printing and tests).</summary>
        public static int[,] Grid(int id)
        {
            InitCodes();
            if (id < 0 || id >= Codes.Length) throw new ArgumentOutOfRangeException(nameof(id));
            var g = new int[MarkSize, MarkSize];
            const int inner = MarkSize - 2;
            for (int r = 1; r < MarkSize - 1; r++)
                for (int c = 1; c < MarkSize - 1; c++)
                    g[r, c] = _codeBits[id][(r - 1) * inner + (c - 1)] == '1' ? 1 : 0;
            return g;
        }

        /// <summary>Markers in an RGBA image (width×height×4, rows top → bottom).</summary>
        public List<ArucoMarker> Detect(int width, int height, byte[] rgba)
        {
            if (rgba == null || rgba.Length < width * height * 4) throw new ArgumentException("rgba must hold width*height*4 bytes");
            int n = width * height;
            Ensure(n, width, height);
            for (int i = 0, j = 0; j < n; i += 4)
                _grey[j++] = (int)(rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114 + 0.5) & 0xff;
            return Run(width, height);
        }

        /// <summary>Markers in a grey image (width×height, rows top → bottom).</summary>
        public List<ArucoMarker> DetectGray(int width, int height, byte[] grey)
        {
            if (grey == null || grey.Length < width * height) throw new ArgumentException("grey must hold width*height bytes");
            int n = width * height;
            Ensure(n, width, height);
            for (int j = 0; j < n; j++) _grey[j] = grey[j];
            return Run(width, height);
        }

        private void Ensure(int n, int width, int height)
        {
            if (width < 3 || height < 3) throw new ArgumentException("image too small");
            if (_grey.Length != n) { _grey = new int[n]; _blur = new int[n]; }
            if (_sums.Length != width) { _sums = new int[width]; _ring = new int[width * RingRows]; }
            int nb = (width + 2) * (height + 2);
            if (_binary.Length != nb) _binary = new int[nb];
        }

        private List<ArucoMarker> Run(int width, int height)
        {
            ThresholdBinary(_grey, _blur, _ring, _sums, width, height, _binary);
            FindContours(width, height, _binary);
            var candidates = FindCandidates(width * 0.01, 0.05, 10);
            ClockwiseCorners(candidates);
            candidates = NotTooNear(candidates, 10);
            var markers = new List<ArucoMarker>();
            foreach (var c in candidates)
            {
                Warp(_grey, width, height, _warp, c, WarpSize);
                int t = Otsu(_warp);
                for (int i = 0; i < _warp.Length; i++) _warp[i] = _warp[i] <= t ? 0 : 255;
                var m = GetMarker(_warp, WarpSize, c);
                if (m != null) markers.Add(m);
            }
            return markers;
        }

        // ---- CV (port of js-aruco2 cv.js) ----

        private static readonly int[] BlurMult = { 1, 171, 205, 293, 57, 373, 79, 137, 241, 27, 391, 357, 41, 19, 283, 265 };
        private static readonly int[] BlurShift = { 0, 9, 10, 11, 9, 12, 10, 11, 12, 9, 13, 13, 10, 9, 13, 13 };

        private const int BlurKernel = 2, ThresholdC = 7, RingRows = BlurKernel + BlurKernel + 1;

        /// <summary>
        /// js-aruco2 adaptiveThreshold(kernel 2, threshold 7) + binaryBorder in one pass, with the same integer
        /// results. The vertical box-blur pass runs row by row (a ring of rows per column instead of a column
        /// walk), which keeps memory access sequential. <paramref name="binary"/> is (width+2)×(height+2):
        /// 1 where the pixel is darker than its blurred neighbourhood by at least the threshold, 0 elsewhere
        /// and on the border.
        /// </summary>
        internal static void ThresholdBinary(int[] src, int[] blur, int[] ring, int[] sums, int width, int height, int[] binary)
        {
            const int size = RingRows, radius = BlurKernel + 1;
            int mult = BlurMult[BlurKernel], shift = BlurShift[BlurKernel];
            int widthMinus1 = width - 1, heightMinus1 = height - 1;
            Span<int> stack = stackalloc int[size];

            // Horizontal pass, as StackBoxBlur in cv.js.
            int pos = 0;
            for (int y = 0; y < height; ++y)
            {
                int start = pos, color = src[pos], sum = radius * color, s = 0;
                for (int i = 0; i < radius; ++i) { stack[s] = color; if (++s == size) s = 0; }
                for (int i = 1; i < radius; ++i) { stack[s] = src[pos + i]; sum += stack[s]; if (++s == size) s = 0; }
                s = 0;
                for (int x = 0; x < width; ++x)
                {
                    blur[pos++] = (int)((uint)(sum * mult) >> shift);
                    int p = x + radius;
                    p = start + (p < widthMinus1 ? p : widthMinus1);
                    sum -= stack[s] - src[p];
                    stack[s] = src[p];
                    if (++s == size) s = 0;
                }
            }

            // Vertical pass: every column keeps its own stack in ring[s * width + x]; all columns step together.
            for (int x = 0; x < width; ++x)
            {
                int color = blur[x], sum = radius * color, s = 0, row = width;
                for (int i = 0; i < radius; ++i) { ring[s * width + x] = color; if (++s == size) s = 0; }
                for (int i = 1; i < radius; ++i) { int v = blur[row + x]; ring[s * width + x] = v; sum += v; if (++s == size) s = 0; row += width; }
                sums[x] = sum;
            }

            int w2 = width + 2, pd = 0;
            for (int j = 0; j < w2; ++j) binary[pd++] = 0;
            int sr = 0;
            for (int y = 0; y < height; ++y)
            {
                int rowStart = y * width, slot = sr * width;
                int p = y + radius;
                int ahead = (p < heightMinus1 ? p : heightMinus1) * width;
                binary[pd++] = 0;
                for (int x = 0; x < width; ++x)
                {
                    int sum = sums[x];
                    int b = (int)((uint)(sum * mult) >> shift);
                    binary[pd++] = src[rowStart + x] - b <= -ThresholdC ? 1 : 0;
                    int v = blur[ahead + x];
                    sums[x] = sum - (ring[slot + x] - v);
                    ring[slot + x] = v;
                }
                binary[pd++] = 0;
                if (++sr == size) sr = 0;
            }
            for (int j = 0; j < w2; ++j) binary[pd++] = 0;
        }

        private static int Otsu(int[] src)
        {
            int len = src.Length;
            Span<int> hist = stackalloc int[256];
            for (int i = 0; i < len; ++i) hist[src[i]]++;
            double sum = 0, sumB = 0, wB = 0, wF, max = 0, mu, between;
            int threshold = 0;
            for (int i = 0; i < 256; ++i) sum += hist[i] * i;
            for (int i = 0; i < 256; ++i)
            {
                wB += hist[i];
                if (wB != 0)
                {
                    wF = len - wB;
                    if (wF == 0) break;
                    sumB += hist[i] * i;
                    mu = sumB / wB - (sum - sumB) / wF;
                    between = wB * wF * mu * mu;
                    if (between > max) { max = between; threshold = i; }
                }
            }
            return threshold;
        }

        private struct Pt { public int X, Y; public Pt(int x, int y) { X = x; Y = y; } }

        private static readonly int[,] Neighborhood = { { 1, 0 }, { 1, -1 }, { 0, -1 }, { -1, -1 }, { -1, 0 }, { -1, 1 }, { 0, 1 }, { 1, 1 } };

        /// <summary>cv.js findContours on a bordered binary image from <see cref="ThresholdBinary"/>.</summary>
        private void FindContours(int width, int height, int[] src)
        {

            Span<int> deltas = stackalloc int[16];
            for (int i = 0; i < 8; i++) deltas[i] = deltas[i + 8] = Neighborhood[i, 0] + Neighborhood[i, 1] * (width + 2);

            _ptCount = 0;
            _segs.Clear();
            int pos = width + 3, nbd = 1;
            for (int i = 0; i < height; ++i, pos += 2)
            {
                for (int j = 0; j < width; ++j, ++pos)
                {
                    int pix = src[pos];
                    if (pix != 0)
                    {
                        bool outer = false, hole = false;
                        if (pix == 1 && src[pos - 1] == 0) outer = true;
                        else if (pix >= 1 && src[pos + 1] == 0) hole = true;
                        if (outer || hole)
                        {
                            ++nbd;
                            int start = _ptCount;
                            BorderFollowing(src, pos, nbd, j, i, hole, deltas);
                            _segs.Add((start, _ptCount - start));
                        }
                    }
                }
            }
        }

        private void BorderFollowing(int[] src, int pos, int nbd, int px, int py, bool hole, Span<int> deltas)
        {
            int pos1 = 0, pos3, pos4, s, sEnd;
            s = sEnd = hole ? 0 : 4;
            do
            {
                s = (s - 1) & 7;
                pos1 = pos + deltas[s];
                if (src[pos1] != 0) break;
            } while (s != sEnd);

            if (s == sEnd)
            {
                src[pos] = -nbd;
                AddPt(px, py);
            }
            else
            {
                pos3 = pos;
                while (true)
                {
                    sEnd = s;
                    do { pos4 = pos3 + deltas[++s]; } while (src[pos4] == 0);
                    s &= 7;
                    if ((uint)(s - 1) < (uint)sEnd) src[pos3] = -nbd;
                    else if (src[pos3] == 1) src[pos3] = nbd;
                    AddPt(px, py);
                    px += Neighborhood[s, 0];
                    py += Neighborhood[s, 1];
                    if (pos4 == pos && pos3 == pos1) break;
                    pos3 = pos4;
                    s = (s + 4) & 7;
                }
            }
        }

        private List<Pt> ApproxPolyDP(Pt[] buf, int off, int len, double epsilon)
        {
            int sliceStart = 0, sliceEnd = 0, rightStart = 0, rightEnd = 0;
            var poly = _poly;
            poly.Clear();
            var stack = _stack;
            stack.Clear();
            Pt pt, startPt = default, endPt;
            double dist, maxDist = 0, dx, dy;
            bool leEps;
            epsilon *= epsilon;
            int k = 0;

            for (int i = 0; i < 3; ++i)
            {
                maxDist = 0;
                k = (k + rightStart) % len;
                startPt = buf[off + k];
                if (++k == len) k = 0;
                for (int j = 1; j < len; ++j)
                {
                    pt = buf[off + k];
                    if (++k == len) k = 0;
                    dx = pt.X - startPt.X;
                    dy = pt.Y - startPt.Y;
                    dist = dx * dx + dy * dy;
                    if (dist > maxDist) { maxDist = dist; rightStart = j; }
                }
            }

            if (maxDist <= epsilon)
            {
                poly.Add(startPt);
            }
            else
            {
                sliceStart = k;
                sliceEnd = (rightStart += sliceStart);
                rightStart -= rightStart >= len ? len : 0;
                rightEnd = sliceStart;
                if (rightEnd < rightStart) rightEnd += len;
                stack.Push((rightStart, rightEnd));
                stack.Push((sliceStart, sliceEnd));
            }

            while (stack.Count != 0)
            {
                (sliceStart, sliceEnd) = stack.Pop();
                endPt = buf[off + sliceEnd % len];
                k = sliceStart % len;
                startPt = buf[off + k];
                if (++k == len) k = 0;
                if (sliceEnd <= sliceStart + 1)
                {
                    leEps = true;
                }
                else
                {
                    maxDist = 0;
                    dx = endPt.X - startPt.X;
                    dy = endPt.Y - startPt.Y;
                    for (int i = sliceStart + 1; i < sliceEnd; ++i)
                    {
                        pt = buf[off + k];
                        if (++k == len) k = 0;
                        dist = Math.Abs((pt.Y - startPt.Y) * dx - (pt.X - startPt.X) * dy);
                        if (dist > maxDist) { maxDist = dist; rightStart = i; }
                    }
                    leEps = maxDist * maxDist <= epsilon * (dx * dx + dy * dy);
                }

                if (leEps)
                {
                    poly.Add(startPt);
                }
                else
                {
                    rightEnd = sliceEnd;
                    sliceEnd = rightStart;
                    stack.Push((rightStart, rightEnd));
                    stack.Push((sliceStart, sliceEnd));
                }
            }
            return poly;
        }

        private static bool IsContourConvex(List<Pt> c)
        {
            int orientation = 0, len = c.Count, j = 0;
            Pt prev = c[len - 1], cur = c[0];
            double dx0 = cur.X - prev.X, dy0 = cur.Y - prev.Y;
            for (int i = 0; i < len; ++i)
            {
                if (++j == len) j = 0;
                prev = cur;
                cur = c[j];
                double dx = cur.X - prev.X, dy = cur.Y - prev.Y;
                double dxdy0 = dx * dy0, dydx0 = dy * dx0;
                orientation |= dydx0 > dxdy0 ? 1 : (dydx0 < dxdy0 ? 2 : 3);
                if (orientation == 3) return false;
                dx0 = dx;
                dy0 = dy;
            }
            return true;
        }

        private static double Perimeter(Pt[] poly)
        {
            double p = 0;
            for (int i = 0, j = poly.Length - 1; i < poly.Length; j = i++)
            {
                double dx = poly[i].X - poly[j].X, dy = poly[i].Y - poly[j].Y;
                p += Math.Sqrt(dx * dx + dy * dy);
            }
            return p;
        }

        private static double MinEdgeLength(List<Pt> poly)
        {
            double min = double.PositiveInfinity;
            for (int i = 0, j = poly.Count - 1; i < poly.Count; j = i++)
            {
                double dx = poly[i].X - poly[j].X, dy = poly[i].Y - poly[j].Y;
                double d = dx * dx + dy * dy;
                if (d < min) min = d;
            }
            return Math.Sqrt(min);
        }

        private List<Pt[]> FindCandidates(double minSize, double epsilon, double minLength)
        {
            var candidates = new List<Pt[]>();
            foreach (var (start, count) in _segs)
            {
                if (count >= minSize)
                {
                    var poly = ApproxPolyDP(_pts, start, count, count * epsilon);
                    if (poly.Count == 4 && IsContourConvex(poly) && MinEdgeLength(poly) >= minLength)
                        candidates.Add(poly.ToArray());
                }
            }
            return candidates;
        }

        private static void ClockwiseCorners(List<Pt[]> candidates)
        {
            foreach (var c in candidates)
            {
                double dx1 = c[1].X - c[0].X, dy1 = c[1].Y - c[0].Y, dx2 = c[2].X - c[0].X, dy2 = c[2].Y - c[0].Y;
                if (dx1 * dy2 - dy1 * dx2 < 0) { var t = c[1]; c[1] = c[3]; c[3] = t; }
            }
        }

        private static List<Pt[]> NotTooNear(List<Pt[]> candidates, double minDist)
        {
            int len = candidates.Count;
            var tooNear = new bool[len];
            for (int i = 0; i < len; ++i)
                for (int j = i + 1; j < len; ++j)
                {
                    double dist = 0;
                    for (int k = 0; k < 4; ++k)
                    {
                        double dx = candidates[i][k].X - candidates[j][k].X, dy = candidates[i][k].Y - candidates[j][k].Y;
                        dist += dx * dx + dy * dy;
                    }
                    if (dist / 4 < minDist * minDist)
                    {
                        if (Perimeter(candidates[i]) < Perimeter(candidates[j])) tooNear[i] = true;
                        else tooNear[j] = true;
                    }
                }
            var res = new List<Pt[]>();
            for (int i = 0; i < len; ++i) if (!tooNear[i]) res.Add(candidates[i]);
            return res;
        }

        /// <summary>JavaScript ToUint32.</summary>
        private static double JsU32(double x)
        {
            if (double.IsNaN(x) || double.IsInfinity(x)) return 0;
            double t = Math.Truncate(x) % 4294967296.0;
            if (t < 0) t += 4294967296.0;
            return t;
        }

        /// <summary>JavaScript (x &amp; 0xff).</summary>
        private static int JsByte(double x)
        {
            if (double.IsNaN(x) || double.IsInfinity(x)) return 0;
            double t = Math.Truncate(x) % 4294967296.0;
            if (t < 0) t += 4294967296.0;
            return (int)((long)t & 0xff);
        }

        private static void Warp(int[] src, int width, int height, int[] dst, Pt[] q, int warpSize)
        {
            Span<double> m = stackalloc double[9];
            PerspectiveTransform(q, warpSize - 1, m);
            double r = m[8], s = m[2], t = m[5];
            int pos = 0;
            long len = src.Length;
            for (int i = 0; i < warpSize; ++i)
            {
                r += m[7];
                s += m[1];
                t += m[4];
                double u = r, v = s, w = t;
                for (int j = 0; j < warpSize; ++j)
                {
                    u += m[6];
                    v += m[0];
                    w += m[3];
                    double x = v / u, y = w / u;
                    // Fast paths give the same numbers as the JavaScript conversions for ordinary values.
                    double sx1 = x >= 0 && x < 4294967296.0 ? Math.Truncate(x) : JsU32(x);
                    double sx2 = sx1 == width - 1 ? sx1 : sx1 + 1;
                    double dx1 = x - sx1, dx2 = 1.0 - dx1;
                    double sy1 = y >= 0 && y < 4294967296.0 ? Math.Truncate(y) : JsU32(y);
                    double sy2 = sy1 == height - 1 ? sy1 : sy1 + 1;
                    double dy1 = y - sy1, dy2 = 1.0 - dy1;
                    double p1 = sy1 * width, p3 = sy2 * width;
                    double val = dy2 * (dx2 * At(src, len, p1 + sx1) + dx1 * At(src, len, p1 + sx2)) +
                                 dy1 * (dx2 * At(src, len, p3 + sx1) + dx1 * At(src, len, p3 + sx2));
                    dst[pos++] = val >= 0 && val < 2147483648.0 ? (int)val & 0xff : JsByte(val);
                }
            }
        }

        /// <summary>Array read with JavaScript semantics: outside the array → NaN (undefined in arithmetic).</summary>
        private static double At(int[] a, long len, double index) => index >= 0 && index < len ? a[(long)index] : double.NaN;

        private static void PerspectiveTransform(Pt[] src, double size, Span<double> sq)
        {
            double px = src[0].X - src[1].X + src[2].X - src[3].X;
            double py = src[0].Y - src[1].Y + src[2].Y - src[3].Y;
            if (px == 0 && py == 0)
            {
                sq[0] = src[1].X - src[0].X;
                sq[1] = src[2].X - src[1].X;
                sq[2] = src[0].X;
                sq[3] = src[1].Y - src[0].Y;
                sq[4] = src[2].Y - src[1].Y;
                sq[5] = src[0].Y;
                sq[6] = 0;
                sq[7] = 0;
                sq[8] = 1;
            }
            else
            {
                double dx1 = src[1].X - src[2].X, dx2 = src[3].X - src[2].X, dy1 = src[1].Y - src[2].Y, dy2 = src[3].Y - src[2].Y;
                double den = dx1 * dy2 - dx2 * dy1;
                sq[6] = (px * dy2 - dx2 * py) / den;
                sq[7] = (dx1 * py - px * dy1) / den;
                sq[8] = 1;
                sq[0] = src[1].X - src[0].X + sq[6] * src[1].X;
                sq[1] = src[3].X - src[0].X + sq[7] * src[3].X;
                sq[2] = src[0].X;
                sq[3] = src[1].Y - src[0].Y + sq[6] * src[1].Y;
                sq[4] = src[3].Y - src[0].Y + sq[7] * src[3].Y;
                sq[5] = src[0].Y;
            }
            sq[0] /= size; sq[1] /= size; sq[3] /= size; sq[4] /= size; sq[6] /= size; sq[7] /= size;
        }

        private static int CountNonZero(int[] src, int stride, int x0, int y0, int w, int h)
        {
            int pos = x0 + y0 * stride, span = stride - w, nz = 0;
            for (int i = 0; i < h; ++i)
            {
                for (int j = 0; j < w; ++j) if (src[pos++] != 0) ++nz;
                pos += span;
            }
            return nz;
        }

        private ArucoMarker GetMarker(int[] img, int imgWidth, Pt[] candidate)
        {
            int width = imgWidth / MarkSize, minZero = (width * width) >> 1;
            for (int i = 0; i < MarkSize; ++i)
            {
                int inc = (i == 0 || i == MarkSize - 1) ? 1 : MarkSize - 1;
                for (int j = 0; j < MarkSize; j += inc)
                    if (CountNonZero(img, imgWidth, j * width, i * width, width, width) > minZero) return null;
            }
            const int n = MarkSize - 2;
            var bits = _bits;
            for (int i = 0; i < n; ++i)
                for (int j = 0; j < n; ++j)
                    bits[i * n + j] = CountNonZero(img, imgWidth, (j + 1) * width, (i + 1) * width, width, width) > minZero ? 1 : 0;

            int foundId = -1, foundDist = int.MaxValue, rot = 0;
            for (int i = 0; i < 4; i++)
            {
                if (Find(Pack(bits), out int id, out int d) && (foundId < 0 || d < foundDist))
                {
                    foundId = id; foundDist = d; rot = i;
                    if (d == 0) break;
                }
                Rotate(bits, _rot);
                Array.Copy(_rot, bits, bits.Length);
            }
            if (foundId < 0) return null;
            var corners = new Px[4];
            int r2 = 4 - rot;
            for (int i = 0; i < 4; i++) { var p = candidate[(r2 + i) % 4]; corners[i] = new Px(p.X, p.Y); }
            return new ArucoMarker(foundId, corners, foundDist);
        }

        private const int Inner = MarkSize - 2;
        private readonly int[] _bits = new int[Inner * Inner], _rot = new int[Inner * Inner];

        /// <summary>dst = src turned as js-aruco2 rotate(): dst[i][j] = src[n-j-1][i].</summary>
        private static void Rotate(int[] src, int[] dst)
        {
            const int n = Inner;
            for (int i = 0; i < n; ++i)
                for (int j = 0; j < n; ++j)
                    dst[i * n + j] = src[(n - j - 1) * n + i];
        }

        /// <summary>Row-major bits, first bit most significant: the code value js-aruco2 compares as a string.</summary>
        private static long Pack(int[] bits)
        {
            long v = 0;
            for (int k = 0; k < bits.Length; k++) v = (v << 1) | (bits[k] == 1 ? 1L : 0L);
            return v;
        }

        private static int PopCount(long x)
        {
            ulong v = (ulong)x;
            v -= (v >> 1) & 0x5555555555555555UL;
            v = (v & 0x3333333333333333UL) + ((v >> 2) & 0x3333333333333333UL);
            v = (v + (v >> 4)) & 0x0F0F0F0F0F0F0F0FUL;
            return (int)((v * 0x0101010101010101UL) >> 56);
        }

        private bool Find(long val, out int id, out int distance)
        {
            if (_codeIndex.TryGetValue(val, out id)) { distance = 0; return true; }
            id = -1;
            distance = int.MaxValue;
            for (int i = 0; i < Codes.Length; i++)
            {
                int d = PopCount(val ^ Codes[i]);
                if (d < _tau && (id < 0 || distance > d)) { id = _codeIndex[Codes[i]]; distance = d; }
            }
            return id >= 0;
        }
    }
}
