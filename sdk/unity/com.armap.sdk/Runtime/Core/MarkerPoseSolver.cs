using System;

namespace ArMap.Sdk
{
    /// <summary>Pinhole intrinsics in pixels (rows top → bottom).</summary>
    public readonly struct CameraIntrinsics
    {
        public readonly double Fx, Fy, Cx, Cy;
        public readonly int Width, Height;
        public CameraIntrinsics(double fx, double fy, double cx, double cy, int width, int height) { Fx = fx; Fy = fy; Cx = cx; Cy = cy; Width = width; Height = height; }

        /// <summary>Intrinsics from a horizontal field of view, principal point at the centre, square pixels.</summary>
        public static CameraIntrinsics FromHfov(int width, int height, double hfovRad)
        {
            double f = width / 2.0 / Math.Tan(hfovRad / 2);
            return new CameraIntrinsics(f, f, width / 2.0, height / 2.0, width, height);
        }
    }

    /// <summary>Pose of a square marker in the CV camera frame (x right, y down, z forward).</summary>
    public readonly struct MarkerPoseResult
    {
        /// <summary>CV camera ← marker (marker frame: centre, +X right, +Y up the page, +Z out of the paper).</summary>
        public readonly RigidPose CvFromMarker;
        /// <summary>RMS reprojection error of the 4 corners, pixels.</summary>
        public readonly double ReprojRmsPx;
        public MarkerPoseResult(RigidPose p, double rms) { CvFromMarker = p; ReprojRmsPx = rms; }
    }

    /// <summary>
    /// Square marker pose from its 4 image corners: port of prototypes/marker-core/src/pose.ts
    /// (homography4 + markerPoseFromCorners: Zhang's decomposition, Gram–Schmidt). Matches the web
    /// to ~1e-9 (golden vectors sdk/vectors/aruco-v0.json).
    /// </summary>
    public static class MarkerPoseSolver
    {
        /// <summary>Marker corners in the marker frame, detector order (TL, TR, BR, BL).</summary>
        public static V3[] MarkerCorners(double sizeM)
        {
            double h = sizeM / 2;
            return new[] { new V3(-h, h, 0), new V3(h, h, 0), new V3(h, -h, 0), new V3(-h, -h, 0) };
        }

        public static Px ProjectCv(CameraIntrinsics k, V3 p) => new Px(k.Fx * p.X / p.Z + k.Cx, k.Fy * p.Y / p.Z + k.Cy);

        /// <summary>Homography (row-major 3×3, h22 = 1) mapping 4 source points to 4 destination points.</summary>
        public static double[] Homography4(Px[] src, Px[] dst)
        {
            if (src == null || dst == null || src.Length != 4 || dst.Length != 4) throw new ArgumentException("need 4 correspondences");
            var a = new double[8, 9];
            for (int i = 0; i < 4; i++)
            {
                double x = src[i].X, y = src[i].Y, u = dst[i].X, v = dst[i].Y;
                double[] r1 = { x, y, 1, 0, 0, 0, -u * x, -u * y, u };
                double[] r2 = { 0, 0, 0, x, y, 1, -v * x, -v * y, v };
                for (int c = 0; c < 9; c++) { a[2 * i, c] = r1[c]; a[2 * i + 1, c] = r2[c]; }
            }
            var h = Solve(a, 8);
            return new[] { h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1.0 };
        }

        /// <summary>Gaussian elimination with partial pivoting on an n×(n+1) augmented matrix.</summary>
        private static double[] Solve(double[,] m, int n)
        {
            for (int c = 0; c < n; c++)
            {
                int piv = c;
                for (int r = c + 1; r < n; r++) if (Math.Abs(m[r, c]) > Math.Abs(m[piv, c])) piv = r;
                if (Math.Abs(m[piv, c]) < 1e-12) throw new ArgumentException("singular system");
                if (piv != c) for (int k = 0; k <= n; k++) { var t = m[c, k]; m[c, k] = m[piv, k]; m[piv, k] = t; }
                for (int r = c + 1; r < n; r++)
                {
                    double f = m[r, c] / m[c, c];
                    for (int k = c; k <= n; k++) m[r, k] -= f * m[c, k];
                }
            }
            var x = new double[n];
            for (int r = n - 1; r >= 0; r--)
            {
                double s = m[r, n];
                for (int k = r + 1; k < n; k++) s -= m[r, k] * x[k];
                x[r] = s / m[r, r];
            }
            return x;
        }

        private static double Norm(double x, double y, double z) => Math.Sqrt(x * x + y * y + z * z);

        /// <summary>Planar pose from the 4 corners (TL, TR, BR, BL) of a marker of side <paramref name="sizeM"/>.</summary>
        public static MarkerPoseResult FromCorners(CameraIntrinsics k, Px[] cornersPx, double sizeM)
        {
            var objV = MarkerCorners(sizeM);
            var obj = new Px[4];
            var n2 = new Px[4];
            for (int i = 0; i < 4; i++)
            {
                obj[i] = new Px(objV[i].X, objV[i].Y);
                n2[i] = new Px((cornersPx[i].X - k.Cx) / k.Fx, (cornersPx[i].Y - k.Cy) / k.Fy);
            }
            var H = Homography4(obj, n2);
            double[] h1 = { H[0], H[3], H[6] }, h2 = { H[1], H[4], H[7] }, h3 = { H[2], H[5], H[8] };
            double lambda = 2 / (Norm(h1[0], h1[1], h1[2]) + Norm(h2[0], h2[1], h2[2]));
            if (h3[2] * lambda < 0) lambda = -lambda; // marker in front of the camera (z > 0)
            for (int i = 0; i < 3; i++) { h1[i] *= lambda; h2[i] *= lambda; h3[i] *= lambda; }
            double n1 = Norm(h1[0], h1[1], h1[2]);
            double[] r1 = { h1[0] / n1, h1[1] / n1, h1[2] / n1 };
            double d = r1[0] * h2[0] + r1[1] * h2[1] + r1[2] * h2[2];
            double[] r2 = { h2[0] - r1[0] * d, h2[1] - r1[1] * d, h2[2] - r1[2] * d };
            double nr2 = Norm(r2[0], r2[1], r2[2]);
            for (int i = 0; i < 3; i++) r2[i] /= nr2;
            double[] r3 = { r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0] };
            var R = new[] { r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2] };
            var pose = new RigidPose(new V3(h3[0], h3[1], h3[2]), QuatFromMatrix(R));
            double se = 0;
            for (int i = 0; i < 4; i++)
            {
                var pr = ProjectCv(k, pose.Apply(objV[i]));
                se += (pr.X - cornersPx[i].X) * (pr.X - cornersPx[i].X) + (pr.Y - cornersPx[i].Y) * (pr.Y - cornersPx[i].Y);
            }
            return new MarkerPoseResult(pose, Math.Sqrt(se / 4));
        }

        /// <summary>Row-major 3×3 rotation → unit quaternion (Shepperd), as marker-core math.ts.</summary>
        public static Q4 QuatFromMatrix(double[] m)
        {
            double m00 = m[0], m01 = m[1], m02 = m[2], m10 = m[3], m11 = m[4], m12 = m[5], m20 = m[6], m21 = m[7], m22 = m[8];
            double tr = m00 + m11 + m22, x, y, z, w, s;
            if (tr > 0) { s = Math.Sqrt(tr + 1) * 2; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s; w = 0.25 * s; }
            else if (m00 > m11 && m00 > m22) { s = Math.Sqrt(1 + m00 - m11 - m22) * 2; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s; w = (m21 - m12) / s; }
            else if (m11 > m22) { s = Math.Sqrt(1 + m11 - m00 - m22) * 2; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s; w = (m02 - m20) / s; }
            else { s = Math.Sqrt(1 + m22 - m00 - m11) * 2; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s; w = (m10 - m01) / s; }
            double n = Math.Sqrt(x * x + y * y + z * z + w * w);
            return new Q4(x / n, y / n, z / n, w / n);
        }
    }
}
