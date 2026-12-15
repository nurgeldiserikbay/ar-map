using System;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>The managed declarations of tracker ABI 1 match the native layout (no native library needed).</summary>
    public class NativeTrackerLayoutTests
    {
        [Test]
        public void StructsMatchTheNativeLayout()
        {
            if (IntPtr.Size != 8) Assert.Ignore("tracker ABI 1 is for 64-bit processes");
            Assert.That(NativeTrackerAbi.LayoutProblem(), Is.Null);
        }
    }
}
