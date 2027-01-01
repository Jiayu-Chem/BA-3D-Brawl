using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Net.NetworkInformation;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

// Only the local browser can create a listener. The separate game port never calls Route.
partial class Program {
    const int GamePort = 8766;
    static bool PrivateIP(IPAddress ip) {
        if (ip.AddressFamily != AddressFamily.InterNetwork) return false;
        var b = ip.GetAddressBytes();
        return b[0] == 10 || (b[0] == 192 && b[1] == 168) ||
            (b[0] == 172 && b[1] >= 16 && b[1] <= 31) ||
            (b[0] == 100 && b[1] >= 64 && b[1] <= 127);
    }

    static string Header(HttpReq req, string key) {
        string value;
        return req.Headers.TryGetValue(key, out value) ? value : "";
    }

    static void LocalRoom(NetworkStream stream, HttpReq req) {
        var addresses = NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up)
            .SelectMany(n => n.GetIPProperties().UnicastAddresses)
            .Select(a => a.Address).Where(PrivateIP)
            .OrderByDescending(ip => ip.GetAddressBytes()[0] == 100)
            .Concat(new [] { IPAddress.Loopback }).Select(ip => ip.ToString()).Distinct().ToArray();
        string host = "127.0.0.1:" + Port;
        if (req.Method != "GET" || Header(req, "Host") != host) return;
        if (req.Path == "/lan") {
            SendBytes(stream, 200, "OK", "application/json", Utf8NoBom.GetBytes(
                new JavaScriptSerializer().Serialize(addresses)), "Cache-Control: no-store\r\n", false);
            return;
        }
        string bind = req.Path.Substring("/lan/host/".Length);
        if (Header(req, "Origin") != "http://" + host || !addresses.Contains(bind)) return;
        using (var owner = new GameSocket(stream)) {
            owner.Upgrade(req);
            new Room(owner).Run(IPAddress.Parse(bind));
        }
    }

    sealed class Room {
        readonly GameSocket owner;
        readonly string code = Guid.NewGuid().ToString("N").Substring(0, 16);
        readonly Dictionary<int, GameSocket> guests = new Dictionary<int, GameSocket>();
        int next;
        int handshakes;
        bool stopped;
        public Room(GameSocket socket) { owner = socket; }

        public void Run(IPAddress address) {
            var listener = new TcpListener(address, GamePort);
            try {
                listener.Start(8);
                owner.Send("0 " + code);
                var accept = new Thread(() => {
                    try {
                        while (true) {
                            var client = listener.AcceptTcpClient();
                            lock (guests) {
                                if (stopped || guests.Count >= 5 || handshakes >= 8 ||
                                    !PrivateIP(((IPEndPoint)client.Client.RemoteEndPoint).Address) &&
                                    !IPAddress.IsLoopback(((IPEndPoint)client.Client.RemoteEndPoint).Address)) {
                                    client.Close();
                                    continue;
                                }
                                handshakes++;
                            }
                            ThreadPool.QueueUserWorkItem(_ => Join(client));
                        }
                    } catch (SocketException) { } catch (ObjectDisposedException) { }
                });
                accept.IsBackground = true;
                accept.Start();
                owner.Read(text => {
                    int split = text.IndexOf(' '), id;
                    if (split < 1 || !int.TryParse(text.Substring(0, split), out id)) return;
                    string body = text.Substring(split + 1);
                    lock (guests) {
                        foreach (var pair in guests)
                            if (id == 0 || id == pair.Key) {
                                if (body == "!") pair.Value.Dispose();
                                else pair.Value.Send(body);
                            }
                    }
                });
            } finally {
                lock (guests) {
                    stopped = true;
                    foreach (var g in guests.Values) g.Dispose();
                }
                listener.Stop();
            }
        }

        void Join(TcpClient client) {
            int id = 0;
            try {
                using (client) {
                    client.NoDelay = true;
                    client.ReceiveTimeout = client.SendTimeout = 5000;
                    using (var peer = new GameSocket(client.GetStream())) {
                        var req = ReadRequest(client.GetStream());
                        if (req == null || req.Path != "/join/" + code ||
                            !Regex.IsMatch(Header(req, "Origin"), @"^http://127\.0\.0\.1:\d+$")) return;
                        lock (guests) {
                            if (stopped || guests.Count >= 5) return;
                            peer.Upgrade(req);
                            id = ++next;
                            guests.Add(id, peer);
                            handshakes--;
                            owner.Send(id + " +");
                        }
                        peer.Read(text => {
                            if (text.StartsWith("{")) owner.Send(id + " " + text);
                        });
                    }
                }
            } catch (Exception) {
                // Malformed handshakes, peer shutdown or timeout affect this connection only.
            } finally {
                lock (guests) {
                    if (id == 0) handshakes--;
                    else {
                        guests.Remove(id);
                        if (!stopped) owner.Send(id + " -");
                    }
                }
            }
        }
    }

    // Small RFC 6455 text transport for the .NET Framework TcpListener. No extensions.
    // Bound each peer's queue so a stalled network never blocks the game thread.
    sealed class GameSocket : IDisposable {
        readonly NetworkStream stream;
        readonly BlockingCollection<byte[]> queue = new BlockingCollection<byte[]>(96);
        static readonly Encoding Strict = new UTF8Encoding(false, true);
        int closed;
        public GameSocket(NetworkStream value) { stream = value; }
        public void Upgrade(HttpReq req) {
            string key = Header(req, "Sec-WebSocket-Key");
            if (req.Method != "GET" || Header(req, "Sec-WebSocket-Version") != "13" ||
                !Header(req, "Upgrade").Equals("websocket", StringComparison.OrdinalIgnoreCase) ||
                Convert.FromBase64String(key).Length != 16) throw new InvalidDataException();
            string result;
            using (var sha = SHA1.Create())
                result = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(
                    key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
            var response = Encoding.ASCII.GetBytes("HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + result + "\r\n\r\n");
            stream.Write(response, 0, response.Length);
            stream.ReadTimeout = 45000;
            stream.WriteTimeout = 5000;
            new Thread(() => {
                try {
                    foreach (var bytes in queue.GetConsumingEnumerable())
                        stream.Write(bytes, 0, bytes.Length);
                } catch (Exception) { Dispose(); }
            }) { IsBackground = true }.Start();
        }
        public void Send(string text) { Enqueue(1, Strict.GetBytes(text)); }
        void Enqueue(int op, byte[] body) {
            if (closed != 0) return;
            if (body.Length > 65535) { Dispose(); return; }
            int offset = body.Length < 126 ? 2 : 4;
            var data = new byte[offset + body.Length];
            data[0] = (byte)(128 + op);
            data[1] = offset == 2 ? (byte)body.Length : (byte)126;
            if (offset == 4) { data[2] = (byte)(body.Length >> 8); data[3] = (byte)body.Length; }
            Buffer.BlockCopy(body, 0, data, offset, body.Length);
            try { if (!queue.TryAdd(data)) Dispose(); } catch (InvalidOperationException) { }
        }
        public void Read(Action<string> receive) {
            var input = new BinaryReader(stream);
            var message = new MemoryStream();
            bool more = false;
            while (closed == 0) {
                int first = input.ReadByte(), second = input.ReadByte(), op = first & 15;
                int size = second & 127;
                bool fin = (first & 128) != 0;
                if ((first & 112) != 0 || second < 128 || size == 127 || op == 8) return;
                if (op >= 8 && (!fin || size >= 126)) return;
                if (size == 126) size = input.ReadByte() * 256 + input.ReadByte();
                if (size + message.Length > 65535) return;
                byte[] mask = input.ReadBytes(4), data = input.ReadBytes(size);
                if (data.Length != size || mask.Length != 4) return;
                for (int i = 0; i < size; i++) data[i] ^= mask[i % 4];
                if (op == 9) { Enqueue(10, data); continue; }
                if (op == 10) continue;
                if (op != (more ? 0 : 1)) return;
                message.Write(data, 0, size);
                more = !fin;
                if (fin) {
                    receive(Strict.GetString(message.GetBuffer(), 0, (int)message.Length));
                    message.SetLength(0);
                }
            }
        }
        public void Dispose() {
            if (Interlocked.Exchange(ref closed, 1) != 0) return;
            queue.CompleteAdding();
            stream.Close();
        }
    }
}
