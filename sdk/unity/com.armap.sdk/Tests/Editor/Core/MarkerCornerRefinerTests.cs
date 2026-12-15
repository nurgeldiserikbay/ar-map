using System;
using System.Linq;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    public class MarkerCornerRefinerTests
    {
        private const int W = 320, H = 240;
        private const double Size = 0.15;

        /// <summary>Marker 9 frontal at distance z, centred, 3×3 samples per pixel; returns the grey image.</summary>
        private static byte[] Render(CameraIntrinsics k, double z, double shiftX, double shiftY)
        {
            var grid = ArucoDetector.Grid(9);
            double h = Size / 2, module = Size / 8;
            var grey = new byte[W * H];
            for (int v = 0; v < H; v++)
                for (int u = 0; u < W; u++)
                {
                    double sum = 0;
                    for (int sv = 0; sv < 3; sv++)
                        for (int su = 0; su < 3; su++)
                        {
                            double x = (u + (su + 0.5) / 3 - k.Cx) / k.Fx * z - shiftX, y = -(v + (sv + 0.5) / 3 - k.Cy) / k.Fy * z - shiftY;
                            double g = 150;
                            if (Math.Abs(x) <= h && Math.Abs(y) <= h)
                                g = grid[Math.Min(7, (int)Math.Floor((h - y) / module)), Math.Min(7, (int)Math.Floor((x + h) / module))] == 1 ? 230 : 25;
                            else if (Math.Abs(x) <= h + 3 * module && Math.Abs(y) <= h + 3 * module) g = 230;
                            sum += g;
                        }
                    grey[v * W + u] = (byte)Math.Round(sum / 9);
                }
            return grey;
        }

        [Test]
        public void SubPixelCornersBeatTheDetectorsIntegerOnes()
        {
            var k = new CameraIntrinsics(300, 300, 160, 120, W, H);
            const double z = 1.0, shift = 0.0123, shiftY = -0.0071;  // corners off the pixel grid
            var grey = Render(k, z, shift, shiftY);
            var m = new ArucoDetector().DetectGray(W, H, grey).Single();
            double h = Size / 2;
            // Image corners of the marker, in the refiner's convention (pixel centres at integer coordinates, as the
            // bilinear sampler): the image above puts pixel u's centre at u + 0.5 of the camera model.
            var truth = new[] { (-h, h), (h, h), (h, -h), (-h, -h) }
                .Select(p => new Px(k.Fx * (p.Item1 + shift) / z + k.Cx - 0.5, -k.Fy * (p.Item2 + shiftY) / z + k.Cy - 0.5)).ToArray();
            var refined = MarkerCornerRefiner.Refine(grey, W, H, m.Corners);
            Assert.That(refined, Is.Not.Null);
            double Err(Px[] c) => Enumerable.Range(0, 4).Max(i => truth.Min(t => Math.Sqrt((c[i].X - t.X) * (c[i].X - t.X) + (c[i].Y - t.Y) * (c[i].Y - t.Y))));
            double before = Err(m.Corners), after = Err(refined);
            Assert.That(after, Is.LessThan(0.35), $"refined corners {after:F3} px off");
            Assert.That(after, Is.LessThan(before), $"integer corners {before:F3} px off");
        }

        [Test]
        public void NoEdgesNoCorners()
        {
            var flat = new byte[W * H];
            var c = new[] { new Px(100, 80), new Px(140, 80), new Px(140, 120), new Px(100, 120) };
            Assert.That(MarkerCornerRefiner.Refine(flat, W, H, c), Is.Null);
            Assert.That(MarkerCornerRefiner.Refine(flat, W, H, c.Take(3).ToArray()), Is.Null);
            Assert.That(MarkerCornerRefiner.Refine(flat, W, H, new[] { new Px(0, 0), new Px(40, 0), new Px(40, 40), new Px(0, 40) }), Is.Null, "edge of the image");
        }
    }
}
