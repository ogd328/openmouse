// Serves the built app to this PC only and opens it in Chrome or Edge.
// WebHID needs a page from https or localhost, so opening index.html directly is not enough.
// Copyright (C) 2026 ogd328. Licensed under the GNU AGPL-3.0 or later, like the rest of this project.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("OpenMouse + Angle assist (unofficial fork)")]
[assembly: AssemblyProduct("OpenMouse + Angle assist (unofficial fork)")]
[assembly: AssemblyCopyright("AGPL-3.0-or-later")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Launcher
{
    // Fixed: the browser remembers which mice it may open per address, port included.
    const int Port = 51780;
    static readonly string Url = "http://localhost:" + Port + "/";
    static readonly string Root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app")) + Path.DirectorySeparatorChar;
    static readonly bool Japanese = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "ja";

    static readonly Dictionary<string, string> Types = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" }, { ".css", "text/css; charset=utf-8" },
        { ".json", "application/json; charset=utf-8" }, { ".webmanifest", "application/manifest+json" }, { ".svg", "image/svg+xml" },
        { ".png", "image/png" }, { ".ico", "image/x-icon" }, { ".webp", "image/webp" }, { ".jpg", "image/jpeg" },
        { ".ttf", "font/ttf" }, { ".woff2", "font/woff2" }, { ".txt", "text/plain; charset=utf-8" }, { ".wasm", "application/wasm" },
    };

    static string Say(string ja, string en) { return Japanese ? ja : en; }

    [STAThread]
    static int Main(string[] args)
    {
        bool quiet = Array.IndexOf(args, "--no-browser") >= 0;   // used by the package check
        bool first;
        using (new Mutex(true, "Local\\OpenMouseAngleAssist", out first))
        {
            if (!first) { if (!quiet) OpenBrowser(); return 0; }
            if (!File.Exists(Root + "index.html"))
            {
                Tell(quiet, Say("app フォルダが見つかりません。zip をすべて展開してから、もう一度開いてください。",
                    "The app folder is missing. Extract the whole zip first, then open this again."));
                return 1;
            }
            if (!Listen(IPAddress.Loopback))
            {
                Tell(quiet, Say("ほかのソフトが通信口 " + Port + " を使っているため、起動できません。PC を再起動してから、もう一度開いてください。",
                    "Another program is using port " + Port + ". Restart the PC, then open this again."));
                return 1;
            }
            Listen(IPAddress.IPv6Loopback);   // "localhost" may mean either; one is enough
            if (!quiet) OpenBrowser();
            RunTray();
            return 0;
        }
    }

    static void Tell(bool quiet, string message)
    {
        if (quiet) Console.Error.WriteLine(message);
        else MessageBox.Show(message, "OpenMouse + Angle assist", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    static void RunTray()
    {
        using (NotifyIcon tray = new NotifyIcon())
        using (ContextMenuStrip menu = new ContextMenuStrip())
        {
            menu.Items.Add(Say("画面を開く", "Open"), null, delegate { OpenBrowser(); });
            menu.Items.Add(Say("終了", "Exit"), null, delegate { Application.Exit(); });
            tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            tray.Text = "OpenMouse + Angle assist";
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += delegate { OpenBrowser(); };
            tray.Visible = true;
            Application.Run();
            tray.Visible = false;
        }
    }

    static string FindBrowser(string exe)
    {
        foreach (RegistryKey hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
        using (RegistryKey key = hive.OpenSubKey("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + exe))
        {
            string path = key == null ? null : key.GetValue(null) as string;
            if (path != null && File.Exists(path.Trim('"'))) return path.Trim('"');
        }
        return null;
    }

    static void OpenBrowser()
    {
        string browser = FindBrowser("chrome.exe") ?? FindBrowser("msedge.exe");
        if (browser == null)
        {
            Tell(false, Say("Google Chrome か Microsoft Edge が必要です。", "This needs Google Chrome or Microsoft Edge."));
            return;
        }
        ProcessStartInfo start = new ProcessStartInfo(browser, "--app=" + Url);
        start.UseShellExecute = false;
        Process.Start(start).Dispose();
    }

    static bool Listen(IPAddress address)
    {
        TcpListener listener = new TcpListener(address, Port);
        listener.ExclusiveAddressUse = true;
        try { listener.Start(); }
        catch (SocketException) { return false; }
        Thread thread = new Thread(delegate ()
        {
            while (true)
            {
                TcpClient client;
                try { client = listener.AcceptTcpClient(); }
                catch (SocketException) { continue; }
                ThreadPool.QueueUserWorkItem(delegate { Serve(client); });
            }
        });
        thread.IsBackground = true;
        thread.Start();
        return true;
    }

    static void Serve(TcpClient client)
    {
        try
        {
            using (client)
            using (NetworkStream stream = client.GetStream())
            {
                client.ReceiveTimeout = client.SendTimeout = 10000;
                string head = ReadHead(stream);
                if (head == null) return;
                string[] lines = head.Split(new[] { "\r\n" }, StringSplitOptions.None);
                string[] request = lines[0].Split(' ');
                if (request.Length != 3 || (request[0] != "GET" && request[0] != "HEAD")) { Reply(stream, "405 Method Not Allowed", "text/plain", new byte[0], true); return; }
                // Another site must not reach this server by pointing its own name at 127.0.0.1.
                string host = "";
                foreach (string line in lines) if (line.StartsWith("Host:", StringComparison.OrdinalIgnoreCase)) host = line.Substring(5).Trim();
                if (host != "localhost:" + Port && host != "127.0.0.1:" + Port) { Reply(stream, "403 Forbidden", "text/plain", new byte[0], true); return; }

                string file = Resolve(request[1]);
                if (file == null) Reply(stream, "404 Not Found", "text/plain", Encoding.ASCII.GetBytes("Not found"), request[0] == "GET");
                else
                {
                    string type;
                    if (!Types.TryGetValue(Path.GetExtension(file), out type)) type = "application/octet-stream";
                    Reply(stream, "200 OK", type, File.ReadAllBytes(file), request[0] == "GET");
                }
            }
        }
        catch (IOException) { }                 // the browser closed the connection
        catch (ObjectDisposedException) { }
        catch (UnauthorizedAccessException) { }
    }

    static string ReadHead(Stream stream)
    {
        StringBuilder head = new StringBuilder();
        byte[] buffer = new byte[4096];
        while (head.Length < 32768)
        {
            int read = stream.Read(buffer, 0, buffer.Length);
            if (read == 0) return null;
            head.Append(Encoding.ASCII.GetString(buffer, 0, read));
            int end = head.ToString().IndexOf("\r\n\r\n", StringComparison.Ordinal);
            if (end >= 0) return head.ToString(0, end);
        }
        return null;
    }

    // Null unless the address names a file inside the app folder.
    static string Resolve(string target)
    {
        string path = Uri.UnescapeDataString(target.Split('?', '#')[0]);
        if (!path.StartsWith("/", StringComparison.Ordinal) || path.IndexOfAny(new[] { '\\', ':', '\0' }) >= 0) return null;
        if (path == "/") path = "/index.html";
        string full;
        try { full = Path.GetFullPath(Root + path.Substring(1).Replace('/', Path.DirectorySeparatorChar)); }
        catch (ArgumentException) { return null; }
        catch (NotSupportedException) { return null; }
        catch (PathTooLongException) { return null; }
        return full.StartsWith(Root, StringComparison.OrdinalIgnoreCase) && File.Exists(full) ? full : null;
    }

    static void Reply(Stream stream, string status, string type, byte[] body, bool send)
    {
        byte[] head = Encoding.ASCII.GetBytes("HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.Length
            + "\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n");
        stream.Write(head, 0, head.Length);
        if (send) stream.Write(body, 0, body.Length);
    }
}
