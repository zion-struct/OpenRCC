using System.Diagnostics;
using System.Net;
using System.Net.Sockets;

namespace OpenRccDesktopHost;

internal static class Program
{
    private static readonly Dictionary<string, string> MimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"]  = "text/html; charset=utf-8",
        [".js"]    = "application/javascript; charset=utf-8",
        [".mjs"]   = "application/javascript; charset=utf-8",
        [".css"]   = "text/css; charset=utf-8",
        [".json"]  = "application/json; charset=utf-8",
        [".svg"]   = "image/svg+xml",
        [".png"]   = "image/png",
        [".jpg"]   = "image/jpeg",
        [".jpeg"]  = "image/jpeg",
        [".ico"]   = "image/x-icon",
        [".dxf"]   = "text/plain; charset=utf-8",
        [".woff2"] = "font/woff2",
    };

    [STAThread]
    public static void Main()
    {
        string baseDir = AppContext.BaseDirectory;
        string distDir = Path.Combine(baseDir, "dist");
        if (!Directory.Exists(distDir))
        {
            string altDist = Path.GetFullPath(Path.Combine(baseDir, "..", "dist"));
            if (Directory.Exists(altDist)) distDir = altDist;
        }

        int port = FindAvailablePort(5192);
        string url = $"http://127.0.0.1:{port}/";

        using var listener = new HttpListener();
        listener.Prefixes.Add(url);
        listener.Start();

        var cts = new CancellationTokenSource();
        _ = Task.Run(() => ServeLoop(listener, distDir, cts.Token));

        Process? appWindow = LaunchStandaloneWindow(url);
        if (appWindow != null)
        {
            appWindow.WaitForExit();
            Thread.Sleep(TimeSpan.FromHours(4));
        }
        else
        {
            Thread.Sleep(TimeSpan.FromHours(4));
        }

        cts.Cancel();
        listener.Stop();
    }

    private static int FindAvailablePort(int preferred)
    {
        for (int p = preferred; p < preferred + 40; p++)
        {
            try
            {
                using var tcp = new TcpListener(IPAddress.Loopback, p);
                tcp.Start();
                tcp.Stop();
                return p;
            }
            catch
            {
                // Try next port
            }
        }
        using var fallback = new TcpListener(IPAddress.Loopback, 0);
        fallback.Start();
        int assigned = ((IPEndPoint)fallback.LocalEndpoint).Port;
        fallback.Stop();
        return assigned;
    }

    private static async Task ServeLoop(HttpListener listener, string distDir, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && listener.IsListening)
        {
            HttpListenerContext ctx;
            try
            {
                ctx = await listener.GetContextAsync();
            }
            catch
            {
                break;
            }

            _ = Task.Run(async () =>
            {
                try
                {
                    string relPath = Uri.UnescapeDataString(ctx.Request.Url?.AbsolutePath ?? "/").TrimStart('/');
                    if (string.IsNullOrWhiteSpace(relPath)) relPath = "index.html";
                    string fullPath = Path.GetFullPath(Path.Combine(distDir, relPath.Replace('/', Path.DirectorySeparatorChar)));

                    if (!fullPath.StartsWith(Path.GetFullPath(distDir), StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
                    {
                        fullPath = Path.Combine(distDir, "index.html");
                    }

                    if (File.Exists(fullPath))
                    {
                        string ext = Path.GetExtension(fullPath);
                        ctx.Response.ContentType = MimeTypes.TryGetValue(ext, out var mime) ? mime : "application/octet-stream";
                        ctx.Response.StatusCode = 200;
                        byte[] bytes = await File.ReadAllBytesAsync(fullPath, ct);
                        ctx.Response.ContentLength64 = bytes.Length;
                        await ctx.Response.OutputStream.WriteAsync(bytes, ct);
                    }
                    else
                    {
                        ctx.Response.StatusCode = 404;
                    }
                }
                catch
                {
                    // Ignore client disconnect
                }
                finally
                {
                    try { ctx.Response.OutputStream.Close(); } catch { }
                }
            }, ct);
        }
    }

    private static Process? LaunchStandaloneWindow(string url)
    {
        string[] candidateBrowsers =
        [
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google", "Chrome", "Application", "chrome.exe"),
        ];

        foreach (string exe in candidateBrowsers)
        {
            if (File.Exists(exe))
            {
                return Process.Start(new ProcessStartInfo
                {
                    FileName = exe,
                    Arguments = $"--app={url} --window-size=1500,920",
                    UseShellExecute = false,
                });
            }
        }

        return Process.Start(new ProcessStartInfo
        {
            FileName = url,
            UseShellExecute = true,
        });
    }
}
