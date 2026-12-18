// Optional desktop MCP transport. The host owns the path, schema and file checks.
// No caller-controlled file paths, shell commands, network access or diagnostic logs.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal static class LocalReader
{
    const string Modern = "2026-07-28";
    static readonly string[] Legacy = {"2025-11-25","2025-06-18","2025-03-26","2024-11-05"};
    static readonly string Versions = "[\"" + Modern + "\",\"" + String.Join("\",\"", Legacy) + "\"]";
    const string Server = "{\"name\":\"position-check\",\"version\":\"2.1.0\"}";
    const string Capabilities = "\"capabilities\":{\"tools\":{\"listChanged\":false}}";
    const string Tool = "\"tools\":[{\"name\":\"get_portfolio\"," +
        "\"description\":\"Read the last saved private local portfolio including quantities only on request. Report observation time and warn when stale. Never treat it as a live feed.\"," +
        "\"inputSchema\":{\"type\":\"object\",\"properties\":{},\"additionalProperties\":false}," +
        "\"annotations\":{\"readOnlyHint\":true,\"destructiveHint\":false,\"idempotentHint\":true,\"openWorldHint\":false}}]";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly CultureInfo Culture = CultureInfo.InvariantCulture;

    // Bounded JSON syntax reader for the request only. No CLR type resolution
    // or deserialization. Arrays and non-integer numbers are valid JSON but
    // can't supply method names, IDs, options or tool arguments.
    sealed class Request
    {
        readonly string text;
        int pos, count;
        static readonly object Other = new object();
        static readonly Regex Number = new Regex(@"\G-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
        public Request(string line) { text = line; }
        void White() { while (pos < text.Length && " \t\r\n".IndexOf(text[pos]) >= 0) pos++; }
        bool Eat(char c)
        {
            if (pos == text.Length || text[pos] != c) return false;
            pos++;
            return true;
        }
        string StringValue()
        {
            if (!Eat('"')) throw new FormatException();
            var value = new StringBuilder();
            while (!Eat('"'))
            {
                char c = text[pos++];
                if (c < ' ') throw new FormatException();
                if (c == '\\')
                {
                    c = text[pos++];
                    if (c == 'u')
                    {
                        c = (char)UInt16.Parse(text.Substring(pos, 4), NumberStyles.AllowHexSpecifier, Culture);
                        pos += 4;
                    }
                    else
                    {
                        int index = "\"\\/bfnrt".IndexOf(c);
                        if (index < 0) throw new FormatException();
                        c = "\"\\/\b\f\n\r\t"[index];
                    }
                }
                value.Append(c);
            }
            string result = value.ToString();
            Utf8.GetByteCount(result); // Reject unpaired Unicode escapes.
            return result;
        }
        object Value(int depth)
        {
            if (depth > 24 || ++count > 4096) throw new FormatException();
            White();
            if (text[pos] == '"') return StringValue();
            if (Eat('{'))
            {
                var fields = new Map(StringComparer.Ordinal);
                White();
                if (!Eat('}'))
                {
                    do
                    {
                        White();
                        string key = StringValue();
                        White();
                        if (!Eat(':')) throw new FormatException();
                        fields.Add(key, Value(depth+1)); // Reject duplicate keys.
                        White();
                    } while (Eat(','));
                    if (!Eat('}')) throw new FormatException();
                }
                return fields;
            }
            if (Eat('['))
            {
                White();
                if (!Eat(']'))
                {
                    do { Value(depth+1); White(); } while (Eat(','));
                    if (!Eat(']')) throw new FormatException();
                }
                return Other;
            }
            char start = text[pos];
            if (start == 'n' || start == 't' || start == 'f')
            {
                string literal = start == 'n' ? "null" : start == 't' ? "true" : "false";
                foreach (char c in literal) if (!Eat(c)) throw new FormatException();
                return Other;
            }
            Match number = Number.Match(text, pos);
            if (!number.Success) throw new FormatException();
            pos += number.Length;
            long integer;
            if (Int64.TryParse(number.Value, NumberStyles.AllowLeadingSign, Culture, out integer) &&
                integer >= -9007199254740991L && integer <= 9007199254740991L) return integer;
            return Other;
        }
        public Map Parse()
        {
            Map data = Value(0) as Map;
            White();
            if (pos != text.Length) throw new FormatException();
            return data;
        }
    }

    static string Quote(string text)
    {
        var sb = new StringBuilder(text.Length + 2);
        sb.Append('"');
        foreach (char c in text)
        {
            if (c == '\n') sb.Append("\\n");
            else if (c < ' ' || c == '\u2028' || c == '\u2029') sb.Append("\\u").Append(((int)c).ToString("x4",Culture));
            else
            {
                if (c == '\\' || c == '"') sb.Append('\\');
                sb.Append(c);
            }
        }
        return sb.Append('"').ToString();
    }
    static string Failure(int code, string message, string id = "null", string data = null)
    {
        return "{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"error\":{\"code\":" + code.ToString(Culture) +
            ",\"message\":" + Quote(message) + (data == null ? "" : ",\"data\":" + data) + "}}";
    }
    static string Success(string id, bool modern, string fields)
    {
        if (modern) fields = "\"resultType\":\"complete\",\"ttlMs\":0,\"cacheScope\":\"private\"" +
            (fields.Length != 0 ? "," + fields : "");
        return "{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"result\":{" + fields + "}}";
    }
    static string Portfolio()
    {
        try
        {
            DateTime observed;
            string json = NativeHost.ReadLocalSnapshot(out observed);
            TimeSpan age = DateTime.UtcNow - observed;
            if (age < TimeSpan.Zero) throw new InvalidDataException();
            bool stale = age > TimeSpan.FromMinutes(20);
            string message = stale ? "STALE. More than 20 minutes old. Only use as historical data."
                : "Last observed snapshot. May have changed since this page read.";
            // NativeHost has validated the entire JSON object, including its
            // closing brace and final LF. Append only computed freshness fields.
            string data = json.Substring(0, json.Length-2) + ",\"age_seconds\":" +
                ((long)age.TotalSeconds).ToString(Culture) + ",\"stale\":" +
                (stale ? "true" : "false") + ",\"status\":" + Quote(message) + "}";
            return "\"content\":[{\"type\":\"text\",\"text\":" + Quote(data) + "}],\"isError\":false";
        }
        catch
        {
            return "\"content\":[{\"type\":\"text\",\"text\":\"Snapshot unavailable or invalid. Check the linked local file and run Position Check again.\"}],\"isError\":true";
        }
    }
    static string Field(Map obj, string key)
    {
        object value;
        return obj.TryGetValue(key, out value) ? value as string : null;
    }
    sealed class Session
    {
        bool initialized;
        readonly Stopwatch clock = Stopwatch.StartNew();
        readonly Queue<long> reads = new Queue<long>();
        public string Reply(byte[] bytes, int length)
        {
            Map req;
            try { req = new Request(Utf8.GetString(bytes, 0, length)).Parse(); }
            catch { return Failure(-32700, "Parse error"); }
            if (req == null || Field(req, "jsonrpc") != "2.0" || Field(req, "method") == null)
                return Failure(-32600, "Invalid request");
            object raw;
            if (!req.TryGetValue("id", out raw)) return null; // No notification triggers a read.
            if (!(raw is long || raw is string)) return Failure(-32600, "Invalid request");
            string id = raw is string ? Quote((string)raw) : ((long)raw).ToString(Culture);
            string method = Field(req, "method");
            Map p = req.TryGetValue("params", out raw) ? raw as Map : new Map();
            if (p == null) return Failure(-32602, "Invalid params", id);
            Map meta = p.TryGetValue("_meta", out raw) ? raw as Map : new Map();
            if (meta == null) return Failure(-32602, "Invalid params", id);
            const string versionKey = "io.modelcontextprotocol/protocolVersion";
            bool modern = meta.ContainsKey(versionKey);
            if (modern && Field(meta, versionKey) != Modern)
            {
                string version = Field(meta, versionKey);
                return Failure(-32022, "Unsupported protocol version", id,
                    "{\"supported\":" + Versions + ",\"requested\":" + (version == null ? "null" : Quote(version)) + "}");
            }
            if (!modern && method == "initialize")
            {
                initialized = true;
                string requested = Field(p, "protocolVersion");
                string supported = Array.IndexOf(Legacy, requested) >= 0 ? requested : Legacy[0];
                return Success(id, false, "\"protocolVersion\":" + Quote(supported) + "," + Capabilities + ",\"serverInfo\":" + Server);
            }
            if (modern && method == "server/discover")
                return Success(id, true, "\"supportedVersions\":" + Versions + "," + Capabilities +
                    ",\"_meta\":{\"io.modelcontextprotocol/serverInfo\":" + Server + "}");
            if (method == "ping") return Success(id, modern, "");
            if (!modern && !initialized) return Failure(-32600, "Initialize first", id);
            if (method == "tools/list") return Success(id, modern, Tool);
            if (method != "tools/call") return Failure(-32601, "Method not found", id);
            const string bad = "Only get_portfolio with no arguments is supported";
            Map args = p.TryGetValue("arguments", out raw) ? raw as Map : new Map();
            if (Field(p, "name") != "get_portfolio" || args == null || args.Count != 0)
                return Failure(-32602, bad, id);
            foreach (string key in p.Keys)
                if (key != "name" && key != "arguments" && key != "_meta") return Failure(-32602, bad, id);
            long now = clock.ElapsedMilliseconds;
            while (reads.Count > 0 && now - reads.Peek() >= 60000) reads.Dequeue();
            if (reads.Count >= 30) return Failure(-32000, "Too many reads. Try again later.", id);
            reads.Enqueue(now);
            return Success(id, modern, Portfolio());
        }
    }

    public static int Run()
    {
        try
        {
            var session = new Session();
            using (var input = Console.OpenStandardInput())
            using (var output = Console.OpenStandardOutput())
            {
                byte[] chunk = new byte[8192], line = new byte[65536];
                int n, used = 0;
                while ((n = input.Read(chunk, 0, chunk.Length)) > 0)
                {
                    for (int i = 0; i < n; i++)
                    {
                        if (chunk[i] != '\n')
                        {
                            line[used++] = chunk[i];
                            if (used == line.Length) return 1;
                            continue;
                        }
                        if (used == 0) continue;
                        string reply = session.Reply(line, used);
                        used = 0;
                        if (reply == null) continue;
                        byte[] result = Utf8.GetBytes(reply + "\n");
                        output.Write(result, 0, result.Length);
                        output.Flush();
                    }
                }
            }
            return 0;
        }
        catch { return 1; }
    }
}
