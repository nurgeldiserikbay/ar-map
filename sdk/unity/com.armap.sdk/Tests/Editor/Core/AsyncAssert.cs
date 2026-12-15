using System;
using System.Threading.Tasks;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>
    /// Awaiting replacement for NUnit's Assert.ThrowsAsync, which blocks the calling thread:
    /// inside Unity that thread is the main thread, the awaited code continues on it, and the
    /// editor hangs. Awaiting works the same in Unity and under dotnet test.
    /// </summary>
    internal static class AsyncAssert
    {
        public static async Task<T> ThrowsAsync<T>(Func<Task> code) where T : Exception
        {
            try
            {
                await code();
            }
            catch (T e)
            {
                return e;
            }
            catch (Exception e)
            {
                Assert.Fail("expected " + typeof(T).Name + " but got " + e.GetType().Name + ": " + e.Message);
            }
            Assert.Fail("expected " + typeof(T).Name + " but nothing was thrown");
            return null;
        }
    }
}
