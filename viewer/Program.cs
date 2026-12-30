using Microsoft.Web.WebView2.Core;
using WebViewControl = Microsoft.Web.WebView2.WinForms.WebView2;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Text;

namespace Downlore.PlaybackViewer;

internal static class Program
{
    [StructLayout(LayoutKind.Sequential)] private struct NativePoint { public int X, Y; }
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromPoint(NativePoint point,uint flags);
    [STAThread]
    private static void Main(string[] args)
    {
        // First of all: sets per-monitor DPI awareness. Without it Windows reads
        // physical coordinates as scaled ones and may name another monitor.
        ApplicationConfiguration.Initialize();
        if(args.Length==3&&args[0]=="--monitor-at"){
            if(int.TryParse(args[1],out var x)&&int.TryParse(args[2],out var y)){
                var h=MonitorFromPoint(new NativePoint{X=x,Y=y},0);
                if(h!=IntPtr.Zero){
                    using var output=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true};
                    output.WriteLine(h.ToInt64().ToString());
                    return;
                }
            }
            Environment.ExitCode=1;return;
        }
        if (args.Length >= 2 && args[0] == "--finder" && long.TryParse(args[1], out var hwnd)) { Application.Run(new FinderWindow(new IntPtr(hwnd), args.Contains("--rendering-software"))); return; }
        var page = args.Length > 0 ? args[0] : "https://www.wikipedia.org/";
        Application.Run(new PlaybackWindow(page, args.Contains("--downlore-pipe")));
    }
}

internal sealed class PlaybackWindow : Form
{
    private readonly WebViewControl web = new() { Dock = DockStyle.Fill };
    private readonly TextBox address = new() { Dock = DockStyle.Fill, Text = "https://www.wikipedia.org/" };
    private readonly Button go = new() { Text = Language.Pick("Apri", "Open"), Dock = DockStyle.Fill, Enabled = false };
    private readonly Button back = new() { Text = "←", Dock = DockStyle.Fill, Enabled = false };
    private readonly Button reload = new() { Text = "↻", Dock = DockStyle.Fill, Enabled = false };
    private readonly Label status = new() { Height = 31, Dock = DockStyle.Bottom, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(12, 0, 0, 0), Text = Language.Pick("Inizializzazione WebView2…", "Starting WebView2…") };
    private string runtime = "";

    public PlaybackWindow(string initialUrl, bool fromDownlore)
    {
        Text = Language.Pick("Downlore — Visione WebView2", "Downlore — WebView2 playback");
        if (IsWebAddress(initialUrl)) address.Text = initialUrl;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1250, 820);
        MinimumSize = new Size(650, 400);
        Font = new Font("Segoe UI", 10);

        var toolbar = new TableLayoutPanel { Dock = DockStyle.Top, Height = 48, ColumnCount = 4, RowCount = 1, Padding = new Padding(6), BackColor = Color.FromArgb(235, 238, 242) };
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 44));
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 44));
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 90));
        toolbar.RowStyles.Add(new RowStyle(SizeType.Percent, 100F));
        toolbar.Controls.Add(back, 0, 0);
        toolbar.Controls.Add(reload, 1, 0);
        toolbar.Controls.Add(address, 2, 0);
        toolbar.Controls.Add(go, 3, 0);
        Controls.Add(web);
        Controls.Add(status);
        Controls.Add(toolbar);

        go.Click += (_, _) => Navigate();
        back.Click += (_, _) => { if (web.CanGoBack) web.GoBack(); };
        reload.Click += (_, _) => web.Reload();
        address.KeyDown += (_, e) => { if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; Navigate(); } };
        Shown += async (_, _) =>
        {
            await InitializeWebView();
            if (fromDownlore && web.CoreWebView2 is not null) _ = ReadHostCommands();
        };
    }

    // Only page navigation is received over the private parent-process pipe.
    // No browser data, playback data, or credentials are returned.
    private async Task ReadHostCommands()
    {
        try
        {
            using var input = new StreamReader(Console.OpenStandardInput());
            while (await input.ReadLineAsync() is { } line)
            {
                if (IsDisposed) break;
                if (line == "CLOSE")
                {
                    BeginInvoke(new Action(Close));
                    break;
                }
                if (!IsWebAddress(line)) continue;
                var target = line;
                BeginInvoke(new Action(() =>
                {
                    if (IsDisposed) return;
                    address.Text = target;
                    Navigate();
                    if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                    Activate();
                }));
            }
        }
        catch (IOException) { }
        catch (ObjectDisposedException) { }
        catch (InvalidOperationException) { /* Window was closed. */ }
    }

    private static bool IsWebAddress(string? text)
    {
        return Uri.TryCreate(text, UriKind.Absolute, out var u)
            && (u.Scheme == Uri.UriSchemeHttps || u.Scheme == Uri.UriSchemeHttp)
            && !string.IsNullOrEmpty(u.Host) && string.IsNullOrEmpty(u.UserInfo);
    }

    private async Task InitializeWebView()
    {
        try
        {
            // Use the ordinary installed Evergreen WebView2 runtime. Reuse the separate profile of the successful test.
            // No Edge or Electron cookie import.
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Downlore-WebView2-Test", "Profile");
            // Same options as the Finder: two different sets cannot share one profile.
            var env = await CoreWebView2Environment.CreateAsync(null, profile, new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = FinderWindow.Drawing });
            await web.EnsureCoreWebView2Async(env);
            runtime = env.BrowserVersionString;
            var core = web.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            // Do not observe network traffic, export cookies, inject scripts,
            // modify user-agent, intercept licenses, capture or save media.
            core.DownloadStarting += (_, e) => { e.Cancel = true; status.Text = Language.Pick("Download disabilitato: questa finestra è di sola visione.", "Downloads are disabled: this window is for viewing only."); };
            core.NavigationStarting += (_, e) =>
            {
                if (!IsWebAddress(e.Uri) && e.Uri != "about:blank") e.Cancel = true;
                else status.Text = Language.Pick("Caricamento…  |  Runtime ", "Loading…  |  Runtime ") + runtime;
            };
            core.NavigationCompleted += (_, e) =>
            {
                if (web.Source is not null) address.Text = web.Source.AbsoluteUri;
                back.Enabled = web.CanGoBack;
                status.Text = e.IsSuccess
                    ? "WebView2 " + runtime + Language.Pick("  |  Pagina caricata · solo visione", "  |  Page loaded · viewing only")
                    : Language.Pick("Navigazione non riuscita: ", "Navigation failed: ") + e.WebErrorStatus + "  |  Runtime " + runtime;
            };
            go.Enabled = reload.Enabled = true;
            status.Text = "WebView2 " + runtime;
            Navigate();
        }
        catch (Exception ex)
        {
            status.Text = Language.Pick("WebView2 non inizializzato.", "WebView2 did not start.");
            MessageBox.Show(this, Language.Pick("Impossibile inizializzare WebView2.\nVerifica che il runtime Microsoft Edge WebView2 Evergreen sia installato e aggiornato.\n\n", "Unable to start WebView2.\nCheck that the Microsoft Edge WebView2 Evergreen runtime is installed and up to date.\n\n") + ex.Message,
                "Downlore WebView2", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private void Navigate()
    {
        if (web.CoreWebView2 is null) return;
        var input = address.Text.Trim();
        if (!input.Contains("://")) input = "https://" + input;
        if (!IsWebAddress(input))
        {
            status.Text = Language.Pick("Inserisci un indirizzo HTTP o HTTPS valido.", "Enter a valid HTTP or HTTPS address.");
            return;
        }
        web.CoreWebView2.Navigate(input);
    }
}
