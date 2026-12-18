// One Chromium native message per process. No browser-supplied path, executable,
// command, type name or script is ever used. Errors reveal no path or holdings.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

internal static class NativeHost
{
    const int Limit = 524288;
    const string Name = "Position-Check.json";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly Regex Symbol = new Regex(@"\A[A-Z0-9][A-Z0-9./_-]{0,24}(:CFD)?\z");
    static readonly Regex Quantity = new Regex(@"\A[0-9]{1,15}(\.[0-9]{1,18})?\z");
    static void Check(bool ok) { if (!ok) throw new InvalidDataException(); }
    static string Hash(byte[] bytes)
    {
        using (var h = SHA256.Create())
            return BitConverter.ToString(h.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    }

    // Only the envelope and configuration allow arbitrary JSON whitespace and
    // escapes. Saved snapshots must match the extension's compact or two-space
    // format, including its final newline. The schema fixes the nesting depth.
    sealed class Reader
    {
        readonly string input;
        readonly bool snapshot;
        readonly bool pretty;
        int at, depth;

        public Reader(string text, bool strict)
        {
            input = text;
            snapshot = strict;
            pretty = strict && input.StartsWith("{\n", StringComparison.Ordinal);
        }
        void White()
        {
            if (!snapshot)
                while (at < input.Length && " \r\n\t".IndexOf(input[at]) >= 0) at++;
        }
        void Take(char c) { Check(at < input.Length && input[at++] == c); }
        void Indent()
        {
            if (pretty)
            {
                Take('\n');
                for (int i = 0; i < 2 * depth; i++) Take(' ');
            }
            White();
        }
        string Str()
        {
            Take('"');
            var value = new StringBuilder();
            while (at < input.Length)
            {
                char c = input[at++];
                if (c == '"') return value.ToString();
                Check(c >= ' ');
                if (c == '\\')
                {
                    Check(!snapshot);
                    c = input[at++];
                    if (c == 'u')
                    {
                        c = (char)UInt16.Parse(input.Substring(at, 4), NumberStyles.AllowHexSpecifier,
                            CultureInfo.InvariantCulture);
                        at += 4;
                    }
                    else
                    {
                        int index = "\"\\/bfnrt".IndexOf(c);
                        Check(index >= 0);
                        c = "\"\\/\b\f\n\r\t"[index];
                    }
                }
                value.Append(c);
            }
            throw new InvalidDataException();
        }
        int Entries(bool map, Action<string> read)
        {
            Take(map ? '{' : '[');
            char close = map ? '}' : ']';
            var seen = map ? new HashSet<string>(StringComparer.Ordinal) : null;
            int count = 0;
            depth++;
            White();
            if (input[at] != close)
            {
                do
                {
                    if (count > 0) Take(',');
                    Check(++count <= (map ? 5 : 2000));
                    Indent();
                    string key = null;
                    if (map)
                    {
                        key = Str();
                        Check(seen.Add(key));
                        White();
                        Take(':');
                        if (pretty) Take(' ');
                        White();
                    }
                    read(key);
                    White();
                } while (input[at] == ',');
            }
            depth--;
            if (count > 0) Indent();
            Take(close);
            return count;
        }
        Dictionary<string, string> Fields(bool optional)
        {
            var fields = new Dictionary<string, string>(StringComparer.Ordinal);
            Entries(true, delegate(string key) {
                if (optional && input[at] == 'n')
                {
                    foreach (char c in "null") Take(c);
                    fields.Add(key, null);
                }
                else fields.Add(key, Str());
            });
            return fields;
        }
        public Dictionary<string, string> Envelope(bool config)
        {
            White();
            var result = Fields(config);
            White();
            Check(at == input.Length);
            return result;
        }
        void Rows(bool cfd)
        {
            var symbols = new HashSet<string>(StringComparer.Ordinal);
            int n = Entries(false, delegate {
                var p = Fields(false);
                Check(p.Count == (cfd ? 3 : 2));
                string ticker = p["ticker"], qty = p["quantity"];
                Check(Symbol.IsMatch(ticker) && ticker.EndsWith(":CFD", StringComparison.Ordinal) == cfd);
                Check(Quantity.IsMatch(qty) && Regex.IsMatch(qty, "[1-9]"));
                if (cfd) Check(p["direction"] == "Buy" || p["direction"] == "Sell");
                else Check(symbols.Add(ticker));
            });
            Check(cfd || n > 0);
        }
        public DateTime Validate(bool fresh)
        {
            string time = null;
            int count = Entries(true, delegate(string key) {
                switch (key)
                {
                    case "schema": Take('2'); break;
                    case "observed_at": time = Str(); break;
                    case "brokerage": Rows(false); break;
                    case "cfds": Rows(true); break;
                    default: throw new InvalidDataException();
                }
            });
            Take('\n');
            Check(count == 4 && at == input.Length && time != null && time.Length == 24);
            const string format = "yyyy-MM-dd'T'HH:mm:ss.fff'Z'";
            var observed = DateTime.ParseExact(time, format,
                CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal);
            Check(observed.ToString(format, CultureInfo.InvariantCulture) == time);
            double age = (DateTime.UtcNow - observed).TotalMilliseconds;
            Check(age >= 0 && (!fresh || age < 60000));
            return observed;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct FileInfo
    {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
        public uint Volume, HighSize, LowSize, Links, HighIndex, LowIndex;
    }
    [DllImport("kernel32.dll")]
    static extern bool GetFileInformationByHandle(SafeFileHandle h, out FileInfo info);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern uint GetFinalPathNameByHandle(SafeFileHandle h, StringBuilder path, uint size, uint flags);

    static void Location(string file)
    {
        Check(file != null && Regex.IsMatch(file, @"\A[A-Za-z]:\\[^:]+\z") &&
            Path.GetFileName(file) == Name && Path.GetFullPath(file) == file);
        foreach (string part in file.Substring(3).Split('\\'))
        {
            Check(part.Length > 0 && part.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 &&
                !Regex.IsMatch(part, @"[. ]\z|~[0-9]|\A(?:con|nul|prn|aux|com[0-9]|lpt[0-9])(?:\.|\z)",
                    RegexOptions.IgnoreCase | RegexOptions.CultureInvariant));
        }
        Check(Path.GetDirectoryName(file).Length > 3);
    }
    static void Folder(string path)
    {
        var volume = new DriveInfo(Path.GetPathRoot(path));
        Check(volume.DriveType == DriveType.Fixed && volume.DriveFormat == "NTFS");
        string dir = volume.RootDirectory.FullName;
        foreach (string part in Path.GetDirectoryName(path).Substring(3).Split('\\'))
        {
            dir = Path.Combine(dir, part);
            Check((File.GetAttributes(dir) & (FileAttributes.Directory | FileAttributes.ReparsePoint))
                == FileAttributes.Directory);
        }
    }
    static void Regular(FileStream f, string name)
    {
        FileInfo info;
        Check(GetFileInformationByHandle(f.SafeFileHandle, out info) && info.Links == 1 &&
            ((FileAttributes)info.Attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) == 0);
        var final = new StringBuilder(1024);
        uint n = GetFinalPathNameByHandle(f.SafeFileHandle, final, (uint)final.Capacity, 0);
        Check(n > 0 && n < final.Capacity &&
            String.Equals(final.ToString(), @"\\?\" + name, StringComparison.OrdinalIgnoreCase));
    }
    static byte[] ReadExact(Stream stream, int count)
    {
        var bytes = new byte[count];
        for (int off = 0; off < count;)
        {
            int n = stream.Read(bytes, off, count - off);
            Check(n > 0);
            off += n;
        }
        return bytes;
    }
    static byte[] Read(string path, bool optional)
    {
        Folder(path);
        FileAttributes flags;
        try { flags = File.GetAttributes(path); }
        catch (FileNotFoundException) { if (optional) return null; throw; }
        Check((flags & (FileAttributes.Directory | FileAttributes.ReparsePoint)) == 0);
        using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            Regular(f, path);
            Check(f.Length > 0 && f.Length <= Limit);
            byte[] data = ReadExact(f, (int)f.Length);
            Regular(f, path);
            return data;
        }
    }
    static string Destination(string target, string origin)
    {
        Check(target == "local" || target == "cloud");
        var raw = Read(Path.Combine(Root, "host-config.json"), false);
        var config = new Reader(Utf8.GetString(raw), false).Envelope(true);
        string id = config["extensionId"];
        Check(config.Count == 3 && Regex.IsMatch(id, @"\A[a-p]{32}\z") &&
            (origin == null || origin == "chrome-extension://" + id + "/"));
        string file = config[target], other = config[target == "local" ? "cloud" : "local"];
        Location(file);
        if (other != null)
        {
            Location(other);
            Check(!String.Equals(file, other, StringComparison.OrdinalIgnoreCase));
        }
        return file;
    }
    // The local MCP process has no browser origin. Never accept a path or a
    // target from a tool caller. A past observation is useful when labelled stale.
    internal static string ReadLocalSnapshot()
    {
        DateTime observed;
        return ReadLocalSnapshot(out observed);
    }
    internal static string ReadLocalSnapshot(out DateTime observed)
    {
        string path = Destination("local", null);
        string text = Utf8.GetString(Read(path, false));
        observed = new Reader(text, true).Validate(false);
        return text;
    }
    static string Save(string origin, string path, Dictionary<string, string> request)
    {
        string text = request["text"];
        byte[] bytes = Utf8.GetBytes(text);
        Check(bytes.Length <= Limit);
        DateTime observed = new Reader(text, true).Validate(true);
        string previous = request["previous"];
        byte[] prior = Read(path, true);
        Check(Hash(prior ?? new byte[0]) == previous);
        if (prior != null) Check(new Reader(Utf8.GetString(prior), true).Validate(false) <= observed);
        string temp = Path.Combine(Path.GetDirectoryName(path), ".position-check-" + Guid.NewGuid().ToString("N") + ".tmp");
        bool created = false;
        try
        {
            using (var f = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                Regular(f, temp);
                f.Write(bytes, 0, bytes.Length);
                f.Flush(true);
                Regular(f, temp);
            }
            Check(Destination(request["target"], origin) == path);
            string digest = Hash(bytes);
            Check(Hash(Read(temp, false)) == digest && Hash(Read(path, true) ?? new byte[0]) == previous);
            if (prior == null) File.Move(temp, path);
            else File.Replace(temp, path, null);
            created = false;
            return "{\"ok\":true,\"digest\":\"" + digest + "\"}";
        }
        finally { if (created) File.Delete(temp); }
    }
    static string Process(string[] args)
    {
        Check(args.Length == 1 || (args.Length == 2 && Regex.IsMatch(args[1], @"\A--parent-window=[0-9]{1,20}\z")));
        Check(args[0] != null);
        var input = Console.OpenStandardInput();
        int n = BitConverter.ToInt32(ReadExact(input, 4), 0);
        Check(n > 0 && n <= 2 * Limit);
        var msg = new Reader(Utf8.GetString(ReadExact(input, n)), false).Envelope(false);
        string op = msg["op"], target = msg["target"];
        Check((op == "probe" && msg.Count == 2) || (op == "save" && msg.Count == 5));
        string path = Destination(target, args[0]);
        string identity = Hash(Utf8.GetBytes(path.ToLowerInvariant()));
        if (op == "probe")
        {
            byte[] current = Read(path, true);
            if (current != null) new Reader(Utf8.GetString(current), true).Validate(false);
            return "{\"ok\":true,\"digest\":\"" + Hash(current ?? new byte[0]) +
                "\",\"exists\":" + (current == null ? "false" : "true") +
                ",\"identity\":\"" + identity + "\"}";
        }
        Check(msg["identity"] == identity);
        using (var guard = new FileStream(Path.Combine(Root, ".position-check.lock"),
            FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.DeleteOnClose))
            return Save(args[0], path, msg);
    }
    public static int Run(string[] args)
    {
        string reply;
        try { reply = Process(args); }
        catch { reply = "{\"ok\":false}"; }
        try
        {
            byte[] payload = Utf8.GetBytes(reply);
            using (var output = Console.OpenStandardOutput())
            {
                output.Write(BitConverter.GetBytes(payload.Length), 0, 4);
                output.Write(payload, 0, payload.Length);
                output.Flush();
            }
            return 0;
        }
        catch { return 1; }
    }
}
