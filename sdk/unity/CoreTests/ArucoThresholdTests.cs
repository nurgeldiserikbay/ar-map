using System;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.CoreTests
{
    /// <summary>
    /// The fused row-order threshold in ArucoDetector must give exactly what cv.js adaptiveThreshold(2, 7)
    /// followed by binaryBorder gives. The reference below is the plain column-walk port it replaced.
    /// </summary>
    public class ArucoThresholdTests
    {
        private static readonly int[] Mult = { 1, 171, 205, 293, 57, 373, 79, 137, 241, 27, 391, 357, 41, 19, 283, 265 };
        private static readonly int[] Shift = { 0, 9, 10, 11, 9, 12, 10, 11, 12, 9, 13, 13, 10, 9, 13, 13 };

        private static void StackBoxBlur(int[] src, int[] dst, int width, int height, int kernelSize)
        {
            int heightMinus1 = height - 1, widthMinus1 = width - 1;
            int size = kernelSize + kernelSize + 1, radius = kernelSize + 1;
            int mult = Mult[kernelSize], shift = Shift[kernelSize];
            var stack = new int[size];
            int pos = 0, s, sum, p, color, start;
            for (int y = 0; y < height; ++y)
            {
                start = pos; color = src[pos]; sum = radius * color; s = 0;
                for (int i = 0; i < radius; ++i) { stack[s] = color; if (++s == size) s = 0; }
                for (int i = 1; i < radius; ++i) { stack[s] = src[pos + i]; sum += stack[s]; if (++s == size) s = 0; }
                s = 0;
                for (int x = 0; x < width; ++x)
                {
                    dst[pos++] = (int)((uint)(sum * mult) >> shift);
                    p = x + radius; p = start + (p < widthMinus1 ? p : widthMinus1);
                    sum -= stack[s] - src[p]; stack[s] = src[p];
                    if (++s == size) s = 0;
                }
            }
            for (int x = 0; x < width; ++x)
            {
                pos = x; start = pos + width; color = dst[pos]; sum = radius * color; s = 0;
                for (int i = 0; i < radius; ++i) { stack[s] = color; if (++s == size) s = 0; }
                for (int i = 1; i < radius; ++i) { stack[s] = dst[start]; sum += stack[s]; if (++s == size) s = 0; start += width; }
                s = 0;
                for (int y = 0; y < height; ++y)
                {
                    dst[pos] = (int)((uint)(sum * mult) >> shift);
                    p = y + radius; p = x + (p < heightMinus1 ? p : heightMinus1) * width;
                    sum -= stack[s] - dst[p]; stack[s] = dst[p];
                    if (++s == size) s = 0;
                    pos += width;
                }
            }
        }

        private static int[] Reference(int[] grey, int width, int height)
        {
            var thres = new int[grey.Length];
            StackBoxBlur(grey, thres, width, height, 2);
            for (int i = 0; i < grey.Length; i++) thres[i] = grey[i] - thres[i] <= -7 ? 255 : 0;
            var bin = new int[(width + 2) * (height + 2)];
            int pd = 0, ps = 0;
            for (int j = -2; j < width; ++j) bin[pd++] = 0;
            for (int i = 0; i < height; ++i)
            {
                bin[pd++] = 0;
                for (int j = 0; j < width; ++j) bin[pd++] = thres[ps++] == 0 ? 0 : 1;
                bin[pd++] = 0;
            }
            for (int j = -2; j < width; ++j) bin[pd++] = 0;
            return bin;
        }

        [TestCase(3, 3, 1)]
        [TestCase(4, 7, 2)]
        [TestCase(17, 5, 3)]
        [TestCase(64, 48, 4)]
        [TestCase(321, 239, 5)]
        public void SameAsColumnWalk(int width, int height, int seed)
        {
            var rnd = new Random(seed);
            var grey = new int[width * height];
            // Blocks plus noise, so both flat areas and edges are covered.
            for (int y = 0; y < height; y++)
                for (int x = 0; x < width; x++)
                    grey[y * width + x] = (((x / 5) + (y / 3)) % 2 == 0 ? 60 : 190) + rnd.Next(-30, 31);
            for (int i = 0; i < 20; i++) grey[rnd.Next(grey.Length)] = rnd.Next(256);

            var expected = Reference(grey, width, height);
            var got = new int[expected.Length];
            ArucoDetector.ThresholdBinary(grey, new int[grey.Length], new int[width * 5], new int[width], width, height, got);
            Assert.That(got, Is.EqualTo(expected));
            Assert.That(Array.IndexOf(expected, 1), Is.GreaterThanOrEqualTo(0), "the image should have dark pixels");
        }
    }
}
