using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

partial class Program {
    static string BaseDir;
    static string WebDir;
    static string ModelsDir;
    static string PicsDir;
    static string ThreeDir;
    static string SettingsFile;
    static string[] ModelFiles;
    static string ModelListJson;
    static int Port;
    static readonly object SettingsLock = new object();
    static readonly object BalanceLock = new object();
    static bool BalanceRunning = false;
    static bool BalanceOk = false;
    static string BalanceError = "";
    static string BalanceLastRun = "";
    static double BalanceElapsed = 0;
    static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

    static readonly HashSet<string> WebFiles = new HashSet<string>(StringComparer.Ordinal) {
        "labels.js",
        "demo.html",
        "console.html",
        "console.js",
        "settings.mjs",
        "default-settings.json",
        "demo.js",
        "victory.js",
        "lobby.js",
        "lan.js",
        "battle-net.js",
        "lan.css",
        "preview.js",
        "match.mjs",
        "dungeon.mjs",
        "lobby.css",
        "ai.js",
        "navigation.js",
        "toon.js",
        "roof.js",
        "coast-map.js",
        "arenas.js",
        "shots.js",
        "combat.js",
        "himari.js",
        "laser.js",
        "shield.js",
        "vfx.js"
    };

    static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
        { ".png", "image/png" },
        { ".jpg", "image/jpeg" },
        { ".webp", "image/webp" },
        { ".mjs", "text/javascript; charset=utf-8" },
        { ".js", "text/javascript; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" },
        { ".html", "text/html; charset=utf-8" },
        { ".json", "application/json; charset=utf-8" },
        { ".glb", "model/gltf-binary" }
    };

    static readonly Regex PicRegex = new Regex(@"^\w+_spr_(S2_)?\d\d\.(png|jpg)$", RegexOptions.Compiled);
    static readonly Regex ThumbRegex = new Regex(@"^[\w-]+\.webp$", RegexOptions.Compiled);
    static readonly Regex MapPngRegex = new Regex(@"^[\w-]+\.png$", RegexOptions.Compiled);
    static readonly Regex VfxRegex = new Regex(@"^\d+\.glb$", RegexOptions.Compiled);
    static readonly Regex ThreeRegex = new Regex(@"^/three/(build|examples/jsm)/[\w/-]+(?:\.module|\.core)?\.js$", RegexOptions.Compiled);

    static int Main(string[] args) {
        try {
            Console.OutputEncoding = Encoding.UTF8;
        } catch { }

        BaseDir = AppDomain.CurrentDomain.BaseDirectory;
        WebDir = Path.Combine(BaseDir, "web");
        ModelsDir = Path.Combine(BaseDir, "models");
        PicsDir = Path.Combine(BaseDir, "pics");
        ThreeDir = Path.Combine(BaseDir, "three");
        SettingsFile = Path.Combine(BaseDir, "training-settings.json");

        ModelFiles = Directory.Exists(ModelsDir)
            ? Directory.GetFiles(ModelsDir, "*.glb", SearchOption.TopDirectoryOnly)
                .Select(Path.GetFileName)
                .OrderBy(n => n, StringComparer.OrdinalIgnoreCase)
                .ToArray()
            : new string[0];

        var serializer = new JavaScriptSerializer();
        ModelListJson = serializer.Serialize(
            ModelFiles.Select(n => n.Substring(0, n.Length - 4)).ToArray()
        );

        TcpListener listener = null;
        try {
            listener = new TcpListener(IPAddress.Loopback, 8765);
            listener.Start();
        } catch (SocketException) {
            listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
        }

        Port = ((IPEndPoint)listener.LocalEndpoint).Port;
        string url = "http://127.0.0.1:" + Port + "/demo.html";
        string consoleUrl = "http://127.0.0.1:" + Port + "/console.html";

        Console.WriteLine("BA-3D-Brawl demo5.0 (WebGL 2) | 模型 " + ModelFiles.Length + " | " + url);
        Console.WriteLine("数值控制台: " + consoleUrl);
        Console.WriteLine("保持此窗口开启，关闭窗口即可停止服务。");

        if (args.Any(a => string.Equals(a, "--open", StringComparison.OrdinalIgnoreCase))) {
            try {
                Process.Start(new ProcessStartInfo("explorer.exe", url) {
                    UseShellExecute = false,
                    CreateNoWindow = true
                });
            } catch { }
        }

        while (true) {
            try {
                var client = listener.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(HandleClient, client);
            } catch (ObjectDisposedException) {
                break;
            } catch {
                // Keep serving on transient accept errors.
            }
        }
        return 0;
    }

    static void HandleClient(object state) {
        using (var client = (TcpClient)state) {
            client.ReceiveTimeout = 10000;
            client.SendTimeout = 30000;
            client.NoDelay = true;
            try {
                using (var stream = client.GetStream()) {
                    var req = ReadRequest(stream);
                    if (req == null) return;
                    Route(stream, req);
                }
            } catch {
                // Ignore client disconnect / reset.
            }
        }
    }

    class HttpReq {
        public string Method;
        public string Path;
        public Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public byte[] Body;
    }

    static HttpReq ReadRequest(NetworkStream stream) {
        var ms = new MemoryStream();
        var buf = new byte[4096];
        int headerEnd = -1;
        while (headerEnd < 0) {
            if (ms.Length > 32768) return null;
            int n = stream.Read(buf, 0, buf.Length);
            if (n <= 0) return null;
            ms.Write(buf, 0, n);
            var arr = ms.GetBuffer();
            int len = (int)ms.Length;
            for (int i = Math.Max(0, len - n - 3); i <= len - 4; i++) {
                if (arr[i] == 13 && arr[i + 1] == 10 && arr[i + 2] == 13 && arr[i + 3] == 10) {
                    headerEnd = i;
                    break;
                }
            }
        }

        var full = ms.GetBuffer();
        int totalLen = (int)ms.Length;
        string headerText = Encoding.ASCII.GetString(full, 0, headerEnd);
        var lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
        if (lines.Length == 0) return null;
        var parts = lines[0].Split(' ');
        if (parts.Length < 2) return null;

        var req = new HttpReq {
            Method = parts[0],
            Path = parts[1].Split('?')[0]
        };

        for (int i = 1; i < lines.Length; i++) {
            int colon = lines[i].IndexOf(':');
            if (colon <= 0) continue;
            string key = lines[i].Substring(0, colon).Trim();
            string val = lines[i].Substring(colon + 1).Trim();
            req.Headers[key] = val;
        }

        int contentLength = 0;
        string clHeader;
        if (req.Headers.TryGetValue("Content-Length", out clHeader)) {
            int.TryParse(clHeader, out contentLength);
        }
        if (contentLength < 0) contentLength = 0;
        if (contentLength > 65536) {
            // Drain enough indicator; Route will reply 413.
            req.Body = new byte[65536];
            return req;
        }

        int bodyStart = headerEnd + 4;
        int already = totalLen - bodyStart;
        var body = new byte[contentLength];
        if (already > 0) {
            Buffer.BlockCopy(full, bodyStart, body, 0, Math.Min(already, contentLength));
        }
        int offset = Math.Min(already, contentLength);
        while (offset < contentLength) {
            int n = stream.Read(body, offset, contentLength - offset);
            if (n <= 0) break;
            offset += n;
        }
        req.Body = body;
        return req;
    }

    static void Route(NetworkStream stream, HttpReq req) {
        string url = req.Path;
        if (url == "/lan" || url.StartsWith("/lan/host/")) {
            LocalRoom(stream, req);
            return;
        }
        if (url == "/settings") {
            HandleSettings(stream, req);
            return;
        }
        if (url == "/run-balance" || url == "/balance-status") {
            HandleBalance(stream, req);
            return;
        }

        if (req.Method != "GET" && req.Method != "HEAD") {
            SendStatus(stream, 405, "Method Not Allowed");
            return;
        }

        bool headOnly = req.Method == "HEAD";

        if (url == "/balance-report" || url == "/balance-report.html") {
            string reportFile = Path.Combine(BaseDir, "stimulate", "balance_report.html");
            if (!File.Exists(reportFile)) {
                SendJsonError(stream, 404, "Not Found", "尚未生成平衡性报告，请先运行测试");
                return;
            }
            byte[] data = File.ReadAllBytes(reportFile);
            SendBytes(stream, 200, "OK", "text/html; charset=utf-8", data, "Cache-Control: no-store\r\n", headOnly);
            return;
        }

        if (url == "/list") {
            SendBytes(stream, 200, "OK", "application/json; charset=utf-8", Utf8NoBom.GetBytes(ModelListJson), null, headOnly);
            return;
        }

        if (url.StartsWith("/models/", StringComparison.Ordinal)) {
            int idx;
            if (int.TryParse(url.Substring(8), out idx) && idx >= 0 && idx < ModelFiles.Length) {
                SendFile(stream, Path.Combine(ModelsDir, ModelFiles[idx]), headOnly);
                return;
            }
            SendStatus(stream, 404, "Not Found");
            return;
        }

        string filePath = null;
        if (url == "/") {
            filePath = Path.Combine(WebDir, "demo.html");
        } else if (url.StartsWith("/", StringComparison.Ordinal) && WebFiles.Contains(url.Substring(1))) {
            filePath = Path.Combine(WebDir, url.Substring(1));
        } else if (url.StartsWith("/pics/", StringComparison.Ordinal) && PicRegex.IsMatch(url.Substring(6))) {
            filePath = Path.Combine(PicsDir, url.Substring(6));
        } else if (url.StartsWith("/thumbs/", StringComparison.Ordinal) && ThumbRegex.IsMatch(url.Substring(8))) {
            filePath = Path.Combine(WebDir, "thumbs", url.Substring(8));
        } else if (url.StartsWith("/arenas/", StringComparison.Ordinal) && MapPngRegex.IsMatch(url.Substring(8))) {
            filePath = Path.Combine(WebDir, "arenas", url.Substring(8));
        } else if (url.StartsWith("/coast/", StringComparison.Ordinal) && MapPngRegex.IsMatch(url.Substring(7))) {
            filePath = Path.Combine(WebDir, "coast", url.Substring(7));
        } else if (url.StartsWith("/vfx/", StringComparison.Ordinal) && VfxRegex.IsMatch(url.Substring(5))) {
            filePath = Path.Combine(WebDir, "vfx", url.Substring(5));
        } else if (ThreeRegex.IsMatch(url)) {
            filePath = Path.Combine(ThreeDir, url.Substring(7).Replace('/', Path.DirectorySeparatorChar));
        }

        if (filePath == null || !File.Exists(filePath)) {
            SendStatus(stream, 404, "Not Found");
            return;
        }

        SendFile(stream, filePath, headOnly);
    }

    static void HandleBalance(NetworkStream stream, HttpReq req) {
        string extra = "Cache-Control: no-store\r\n";
        string reportFile = Path.Combine(BaseDir, "stimulate", "balance_report.html");
        var serializer = new JavaScriptSerializer();

        if (req.Path == "/balance-status") {
            if (req.Method != "GET") {
                SendStatus(stream, 405, "Method Not Allowed");
                return;
            }
            Dictionary<string, object> status;
            lock (BalanceLock) {
                status = new Dictionary<string, object> {
                    { "running", BalanceRunning },
                    { "ok", BalanceOk },
                    { "hasReport", File.Exists(reportFile) },
                    { "elapsed", Math.Round(BalanceElapsed, 2) },
                    { "lastRun", BalanceLastRun },
                    { "error", BalanceError }
                };
            }
            SendBytes(stream, 200, "OK", "application/json; charset=utf-8", Utf8NoBom.GetBytes(serializer.Serialize(status)), extra, false);
            return;
        }

        string host = "127.0.0.1:" + Port;
        string reqHost, reqOrigin;
        req.Headers.TryGetValue("Host", out reqHost);
        req.Headers.TryGetValue("Origin", out reqOrigin);
        if (req.Method != "POST" ||
            !string.Equals(reqHost, host, StringComparison.OrdinalIgnoreCase) ||
            (reqOrigin != null && !string.Equals(reqOrigin, "http://" + host, StringComparison.OrdinalIgnoreCase))) {
            SendJsonError(stream, 403, "Forbidden", "仅允许本机控制台触发测试");
            return;
        }

        string scriptPath = Path.Combine(BaseDir, "stimulate", "balance_suite.py");
        if (!File.Exists(scriptPath)) {
            SendJsonError(stream, 404, "Not Found", "未找到 stimulate/balance_suite.py");
            return;
        }

        lock (BalanceLock) {
            if (BalanceRunning) {
                SendJsonError(stream, 409, "Conflict", "平衡性测试正在运行中，请稍候");
                return;
            }
            BalanceRunning = true;
            BalanceOk = false;
            BalanceError = "";
            BalanceElapsed = 0;
        }

        ThreadPool.QueueUserWorkItem(_ => RunBalanceWorker(scriptPath));
        byte[] accepted = Utf8NoBom.GetBytes(serializer.Serialize(new Dictionary<string, object> { { "started", true } }));
        SendBytes(stream, 202, "Accepted", "application/json; charset=utf-8", accepted, extra, false);
    }

    static void RunBalanceWorker(string scriptPath) {
        var sw = Stopwatch.StartNew();
        bool ok = false;
        string err = "";
        try {
            string args = "\"" + scriptPath + "\" --repeats 50 --hz 60";
            Exception lastEx = null;
            foreach (var exe in new[] { "python", "py" }) {
                try {
                    var psi = new ProcessStartInfo {
                        FileName = exe,
                        Arguments = exe == "py" ? "-3 " + args : args,
                        WorkingDirectory = BaseDir,
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                        StandardOutputEncoding = Encoding.UTF8,
                        StandardErrorEncoding = Encoding.UTF8
                    };
                    using (var proc = Process.Start(psi)) {
                        string stdout = proc.StandardOutput.ReadToEnd();
                        string stderr = proc.StandardError.ReadToEnd();
                        proc.WaitForExit();
                        if (proc.ExitCode == 0) {
                            ok = true;
                        } else {
                            err = string.IsNullOrWhiteSpace(stderr) ? ("退出码 " + proc.ExitCode) : stderr.Trim();
                        }
                    }
                    lastEx = null;
                    break;
                } catch (Exception ex) {
                    lastEx = ex;
                }
            }
            if (lastEx != null) err = "未找到可用的 Python 3：" + lastEx.Message;
        } catch (Exception ex) {
            err = ex.Message;
        } finally {
            sw.Stop();
            lock (BalanceLock) {
                BalanceRunning = false;
                BalanceOk = ok;
                BalanceError = err.Length > 400 ? err.Substring(0, 400) : err;
                BalanceElapsed = sw.Elapsed.TotalSeconds;
                BalanceLastRun = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
            }
        }
    }

    static void HandleSettings(NetworkStream stream, HttpReq req) {
        string extra = "Cache-Control: no-store\r\n";
        if (req.Method == "GET") {
            try {
                byte[] data;
                lock (SettingsLock) {
                    data = File.ReadAllBytes(File.Exists(SettingsFile) ? SettingsFile : Path.Combine(WebDir, "default-settings.json"));
                }
                SendBytes(stream, 200, "OK", "application/json; charset=utf-8", data, extra, false);
            } catch (Exception ex) {
                SendJsonError(stream, 500, "Internal Server Error", ex.Message);
            }
            return;
        }

        string host = "127.0.0.1:" + Port;
        string reqHost, reqOrigin, reqCt;
        req.Headers.TryGetValue("Host", out reqHost);
        req.Headers.TryGetValue("Origin", out reqOrigin);
        req.Headers.TryGetValue("Content-Type", out reqCt);

        if (req.Method != "POST" ||
            !string.Equals(reqHost, host, StringComparison.OrdinalIgnoreCase) ||
            !string.Equals(reqOrigin, "http://" + host, StringComparison.OrdinalIgnoreCase) ||
            reqCt == null ||
            !reqCt.StartsWith("application/json", StringComparison.OrdinalIgnoreCase)) {
            SendJsonError(stream, 403, "Forbidden", "仅允许本机控制台保存");
            return;
        }

        if (req.Body == null || req.Body.Length >= 65536) {
            SendJsonError(stream, 413, "Payload Too Large", "配置过大");
            return;
        }

        try {
            string text = Utf8NoBom.GetString(req.Body);
            var serializer = new JavaScriptSerializer();
            var parsed = serializer.Deserialize<Dictionary<string, Dictionary<string, decimal>>>(text);
            var defaults = serializer.Deserialize<Dictionary<string, Dictionary<string, decimal>>>(File.ReadAllText(Path.Combine(WebDir, "default-settings.json")));
            if (parsed == null || parsed.Count != defaults.Count || defaults.Any(row => !parsed.ContainsKey(row.Key) || parsed[row.Key] == null || parsed[row.Key].Count != row.Value.Count || row.Value.Keys.Any(k => !parsed[row.Key].ContainsKey(k)))) {
                throw new Exception("请提交完整配置");
            }

            string normalized = PrettyJson(text);
            byte[] outBytes = Utf8NoBom.GetBytes(normalized);

            lock (SettingsLock) {
                string temp = SettingsFile + "." + Process.GetCurrentProcess().Id + "." + Thread.CurrentThread.ManagedThreadId + ".tmp";
                File.WriteAllBytes(temp, outBytes);
                if (File.Exists(SettingsFile)) {
                    File.Replace(temp, SettingsFile, null);
                } else {
                    File.Move(temp, SettingsFile);
                }
            }

            SendBytes(stream, 200, "OK", "application/json; charset=utf-8", outBytes, extra, false);
        } catch (Exception ex) {
            SendJsonError(stream, 400, "Bad Request", ex.Message);
        }
    }

    static string PrettyJson(string json) {
        var sb = new StringBuilder();
        bool inString = false;
        bool escaped = false;
        int indent = 0;
        for (int i = 0; i < json.Length; i++) {
            char ch = json[i];
            if (inString) {
                sb.Append(ch);
                if (escaped) escaped = false;
                else if (ch == '\\') escaped = true;
                else if (ch == '"') inString = false;
                continue;
            }
            if (char.IsWhiteSpace(ch)) continue;
            switch (ch) {
                case '"':
                    inString = true;
                    sb.Append(ch);
                    break;
                case '{':
                case '[':
                    sb.Append(ch);
                    indent++;
                    sb.Append('\n');
                    sb.Append(' ', indent * 2);
                    break;
                case '}':
                case ']':
                    indent = Math.Max(0, indent - 1);
                    sb.Append('\n');
                    sb.Append(' ', indent * 2);
                    sb.Append(ch);
                    break;
                case ',':
                    sb.Append(",\n");
                    sb.Append(' ', indent * 2);
                    break;
                case ':':
                    sb.Append(": ");
                    break;
                default:
                    sb.Append(ch);
                    break;
            }
        }
        sb.Append('\n');
        return sb.ToString();
    }

    static void SendJsonError(NetworkStream stream, int code, string reason, string msg) {
        var serializer = new JavaScriptSerializer();
        byte[] body = Utf8NoBom.GetBytes(serializer.Serialize(new Dictionary<string, string> { { "error", msg } }));
        SendBytes(stream, code, reason, "application/json; charset=utf-8", body, "Cache-Control: no-store\r\n", false);
    }

    static void SendStatus(NetworkStream stream, int code, string reason) {
        string header = "HTTP/1.1 " + code + " " + reason + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        byte[] hb = Encoding.ASCII.GetBytes(header);
        stream.Write(hb, 0, hb.Length);
    }

    static void SendBytes(NetworkStream stream, int code, string reason, string contentType, byte[] body, string extraHeaders, bool headOnly) {
        string header = "HTTP/1.1 " + code + " " + reason + "\r\n" +
            "Content-Type: " + contentType + "\r\n" +
            "Content-Length: " + body.Length + "\r\n" +
            (extraHeaders ?? "") +
            "Connection: close\r\n\r\n";
        byte[] hb = Encoding.ASCII.GetBytes(header);
        stream.Write(hb, 0, hb.Length);
        if (!headOnly && body.Length > 0) {
            stream.Write(body, 0, body.Length);
        }
    }

    static void SendFile(NetworkStream stream, string filePath, bool headOnly) {
        string ext = Path.GetExtension(filePath);
        string mime;
        if (!MimeTypes.TryGetValue(ext, out mime)) mime = "application/octet-stream";

        var fi = new FileInfo(filePath);
        string header = "HTTP/1.1 200 OK\r\n" +
            "Content-Type: " + mime + "\r\n" +
            "Content-Length: " + fi.Length + "\r\n" +
            "Connection: close\r\n\r\n";
        byte[] hb = Encoding.ASCII.GetBytes(header);
        stream.Write(hb, 0, hb.Length);
        if (headOnly) return;

        using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, 65536)) {
            fs.CopyTo(stream, 65536);
        }
    }
}

