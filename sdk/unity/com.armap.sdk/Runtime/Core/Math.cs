using System;

namespace ArMap.Sdk
{
    public readonly struct V3
    {
        public readonly double X, Y, Z;
        public V3(double x, double y, double z) { X = x; Y = y; Z = z; }
        public static V3 operator +(V3 a, V3 b) => new V3(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
        public static V3 operator -(V3 a, V3 b) => new V3(a.X - b.X, a.Y - b.Y, a.Z - b.Z);
        public static V3 operator -(V3 a) => new V3(-a.X, -a.Y, -a.Z);
        public double Length => Math.Sqrt(X * X + Y * Y + Z * Z);
        public bool IsFinite => Fin(X) && Fin(Y) && Fin(Z);
        internal static bool Fin(double v) => !double.IsNaN(v) && !double.IsInfinity(v);
        public override string ToString() => $"({X:R}, {Y:R}, {Z:R})";
    }

    /// <summary>Hamilton quaternion [x, y, z, w], active rotation.</summary>
    public readonly struct Q4
    {
        public readonly double X, Y, Z, W;
        public Q4(double x, double y, double z, double w) { X = x; Y = y; Z = z; W = w; }
        public static readonly Q4 Identity = new Q4(0, 0, 0, 1);
        public double Norm => Math.Sqrt(X * X + Y * Y + Z * Z + W * W);
        public bool IsFinite => V3.Fin(X) && V3.Fin(Y) && V3.Fin(Z) && V3.Fin(W);

        public V3 Rotate(V3 v)
        {
            double tx = 2 * (Y * v.Z - Z * v.Y), ty = 2 * (Z * v.X - X * v.Z), tz = 2 * (X * v.Y - Y * v.X);
            return new V3(v.X + W * tx + (Y * tz - Z * ty), v.Y + W * ty + (Z * tx - X * tz), v.Z + W * tz + (X * ty - Y * tx));
        }

        /// <summary>|dot| == 1 within tol: q and -q are the same rotation.</summary>
        public static double AngleBetween(Q4 a, Q4 b)
        {
            double d = Math.Abs(a.X * b.X + a.Y * b.Y + a.Z * b.Z + a.W * b.W);
            return 2 * Math.Acos(Math.Min(1, d));
        }
    }

    /// <summary>Rigid transform p_parent = R(Q) p_child + T (spatial-frames-v1).</summary>
    public readonly struct RigidPose
    {
        public readonly V3 T;
        public readonly Q4 Q;
        public RigidPose(V3 t, Q4 q) { T = t; Q = q; }
        public V3 Apply(V3 p) => Q.Rotate(p) + T;
        /// <summary>Finite and unit quaternion (tolerance 1e-6, spatial-frames-v1).</summary>
        public bool IsRigid => T.IsFinite && Q.IsFinite && Math.Abs(Q.Norm - 1) <= 1e-6;
    }

    public static class Angles
    {
        /// <summary>Angle in (-π, π].</summary>
        public static double Normalize(double a)
        {
            a %= 2 * Math.PI;
            if (a <= -Math.PI) a += 2 * Math.PI;
            else if (a > Math.PI) a -= 2 * Math.PI;
            return a;
        }
    }
}

namespace ArMap.Sdk
{
    public static class Poses
    {
        public static readonly RigidPose Identity = new RigidPose(new V3(0, 0, 0), Q4.Identity);

        /// <summary>a ∘ b: T_x_from_z = T_x_from_y ∘ T_y_from_z.</summary>
        public static RigidPose Compose(RigidPose a, RigidPose b) => new RigidPose(a.Q.Rotate(b.T) + a.T, RoomFix.Mul(a.Q, b.Q));

        /// <summary>T_y_from_x of T_x_from_y.</summary>
        public static RigidPose Invert(RigidPose p)
        {
            var qi = new Q4(-p.Q.X, -p.Q.Y, -p.Q.Z, p.Q.W);
            return new RigidPose(-qi.Rotate(p.T), qi);
        }
    }
}
