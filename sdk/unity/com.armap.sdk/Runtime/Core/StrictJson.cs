using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace ArMap.Sdk
{
    /// <summary>
    /// Minimal strict JSON reader for the small server responses of the anchor transport (no dependency on
    /// UnityEngine or Newtonsoft). Objects → Dictionary&lt;string, object&gt;, arrays → List&lt;object&gt;, numbers →
    /// double, plus string, bool and null. Rejects duplicate keys, trailing data and nesting deeper than 16.
    /// </summary>
    public static class StrictJson
    {
        public sealed class JsonException : Exception { public JsonException(string m) : base(m) { } }

        public static object Parse(string s)
        {
            int i = 0;
            var v = Value(s, ref i, 0);
            Ws(s, ref i);
            if (i != s.Length) throw new JsonException("trailing data");
            return v;
        }

        private static void Ws(string s, ref int i) { while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++; }

        private static object Value(string s, ref int i, int depth)
        {
            if (depth > 16) throw new JsonException("too deep");
            Ws(s, ref i);
            if (i >= s.Length) throw new JsonException("end");
            char c = s[i];
            if (c == '{')
            {
                i++;
                var o = new Dictionary<string, object>(StringComparer.Ordinal);
                Ws(s, ref i);
                if (i < s.Length && s[i] == '}') { i++; return o; }
                for (;;)
                {
                    Ws(s, ref i);
                    var k = Str(s, ref i);
                    if (o.ContainsKey(k)) throw new JsonException("duplicate key");
                    Ws(s, ref i);
                    if (i >= s.Length || s[i++] != ':') throw new JsonException("colon");
                    o[k] = Value(s, ref i, depth + 1);
                    Ws(s, ref i);
                    if (i >= s.Length) throw new JsonException("end");
                    char e = s[i++];
                    if (e == '}') return o;
                    if (e != ',') throw new JsonException("comma");
                }
            }
            if (c == '[')
            {
                i++;
                var a = new List<object>();
                Ws(s, ref i);
                if (i < s.Length && s[i] == ']') { i++; return a; }
                for (;;)
                {
                    a.Add(Value(s, ref i, depth + 1));
                    Ws(s, ref i);
                    if (i >= s.Length) throw new JsonException("end");
                    char e = s[i++];
                    if (e == ']') return a;
                    if (e != ',') throw new JsonException("comma");
                }
            }
            if (c == '"') return Str(s, ref i);
            if (Lit(s, ref i, "true")) return true;
            if (Lit(s, ref i, "false")) return false;
            if (Lit(s, ref i, "null")) return null;
            return Num(s, ref i);
        }

        private static bool Lit(string s, ref int i, string w)
        {
            if (string.CompareOrdinal(s, i, w, 0, w.Length) != 0) return false;
            i += w.Length;
            return true;
        }

        private static double Num(string s, ref int i)
        {
            int st = i;
            if (i < s.Length && s[i] == '-') i++;
            if (i >= s.Length) throw new JsonException("number");
            if (s[i] == '0') i++;
            else if (s[i] >= '1' && s[i] <= '9') while (i < s.Length && char.IsDigit(s[i])) i++;
            else throw new JsonException("number");
            if (i < s.Length && s[i] == '.') { i++; int d = i; while (i < s.Length && char.IsDigit(s[i])) i++; if (i == d) throw new JsonException("number"); }
            if (i < s.Length && (s[i] == 'e' || s[i] == 'E'))
            {
                i++;
                if (i < s.Length && (s[i] == '+' || s[i] == '-')) i++;
                int d = i; while (i < s.Length && char.IsDigit(s[i])) i++;
                if (i == d) throw new JsonException("number");
            }
            return double.Parse(s.Substring(st, i - st), NumberStyles.Float, CultureInfo.InvariantCulture);
        }

        private static string Str(string s, ref int i)
        {
            if (i >= s.Length || s[i] != '"') throw new JsonException("string");
            i++;
            var b = new StringBuilder();
            while (i < s.Length)
            {
                char c = s[i++];
                if (c == '"') return b.ToString();
                if (c < 0x20) throw new JsonException("control character");
                if (c != '\\') { b.Append(c); continue; }
                if (i >= s.Length) throw new JsonException("escape");
                char e = s[i++];
                switch (e)
                {
                    case '"': b.Append('"'); break;
                    case '\\': b.Append('\\'); break;
                    case '/': b.Append('/'); break;
                    case 'b': b.Append('\b'); break;
                    case 'f': b.Append('\f'); break;
                    case 'n': b.Append('\n'); break;
                    case 'r': b.Append('\r'); break;
                    case 't': b.Append('\t'); break;
                    case 'u':
                        if (i + 4 > s.Length || !int.TryParse(s.Substring(i, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var cp)) throw new JsonException("escape");
                        b.Append((char)cp); i += 4; break;
                    default: throw new JsonException("escape");
                }
            }
            throw new JsonException("unterminated string");
        }
    }
}
