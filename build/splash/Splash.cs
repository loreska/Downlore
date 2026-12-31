// The window shown while the portable EXE unpacks itself, before Downlore can
// start: a hamster at work and a line to read. It runs on the .NET Framework
// that is part of Windows and is compiled by build/splash.js (C# 5).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

[assembly: AssemblyTitle("Downlore")]
[assembly: AssemblyProduct("Downlore")]
[assembly: AssemblyCompany("Fabrizia Malgieri (Lorelive)")]
[assembly: AssemblyCopyright("Copyright \u00a9 2026 Fabrizia Malgieri")]
[assembly: AssemblyVersion("0.9.1.0")]

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        try
        {
            Application.EnableVisualStyles();
            Application.Run(new Splash());
        }
        catch (Exception e)
        {
            // Only decoration: a problem here must never be seen.
            Trace.WriteLine(e);
            Console.Error.WriteLine(e);
        }
    }
}

internal sealed class Splash : Form
{
    private const int W = 460, H = 220;
    private static readonly Color Back = Color.FromArgb(29, 26, 36), Edge = Color.FromArgb(58, 53, 72),
        Soft = Color.FromArgb(189, 181, 204), Wheel = Color.FromArgb(139, 132, 160),
        Fur = Color.FromArgb(240, 180, 92), Dark = Color.FromArgb(217, 154, 91), Far = Color.FromArgb(185, 125, 69),
        Belly = Color.FromArgb(251, 233, 207), Ear = Color.FromArgb(247, 217, 176), Nose = Color.FromArgb(194, 91, 106);

    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly DateTime born = DateTime.Now;
    private readonly Timer timer = new Timer();
    private readonly float scale;
    private readonly Image logo;
    private readonly List<string> lines = new List<string>();
    private readonly Process parent = ParentProcess();
    private int line;
    private long changed, looked;

    public Splash()
    {
        using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = new Size((int)(W * scale), (int)(H * scale));
        BackColor = Back;
        Text = "Downlore";
        TopMost = true;
        DoubleBuffered = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
        Assembly me = Assembly.GetExecutingAssembly();
        logo = Image.FromStream(me.GetManifestResourceStream("logo.png"));
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
        catch { }
        string name = Italian() ? "it.txt" : "en.txt";
        using (StreamReader r = new StreamReader(me.GetManifestResourceStream(name), Encoding.UTF8))
            foreach (string s in r.ReadToEnd().Split('\n')) if (s.Trim().Length > 0) lines.Add(s.Trim() + "\u2026");
        // The first one is always the hamster's; the others in a random order.
        Random random = new Random();
        for (int i = lines.Count - 1; i > 1; i--)
        {
            int k = 1 + random.Next(i);
            string s = lines[i]; lines[i] = lines[k]; lines[k] = s;
        }
        timer.Interval = 33;
        timer.Tick += Tick;
        timer.Start();
        Click += delegate { Close(); };
    }

    // Does not take the keyboard from what the person is doing.
    protected override bool ShowWithoutActivation { get { return true; } }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            int round = 2;
            DwmSetWindowAttribute(Handle, 33, ref round, 4); // Windows 11 only
        }
        catch { }
    }

    // As Downlore does: the choice made in Settings, or the language of Windows.
    private static bool Italian()
    {
        string wanted = Environment.GetEnvironmentVariable("DOWNLORE_LANG");
        try
        {
            string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "lore-download", "language.json");
            Match m = Regex.Match(File.ReadAllText(file), "\"language\"\\s*:\\s*\"(it|en)\"");
            if (m.Success) wanted = m.Groups[1].Value;
        }
        catch { }
        return (wanted ?? CultureInfo.CurrentUICulture.TwoLetterISOLanguageName) == "it";
    }

    private void Tick(object sender, EventArgs e)
    {
        long now = clock.ElapsedMilliseconds;
        if (now - changed > 2600)
        {
            changed = now;
            line = (line + 1) % lines.Count;
        }
        if (now - looked > 250)
        {
            looked = now;
            if (now > 180000 || Ready() || Gone())
            {
                timer.Stop();
                Close();
                return;
            }
        }
        Invalidate();
    }

    // Downlore has opened a window: its own one or the first notice.
    private bool Ready()
    {
        bool found = false;
        foreach (Process p in Process.GetProcessesByName("Downlore"))
            using (p)
                try
                {
                    if (p.StartTime >= born.AddSeconds(-2) && p.MainWindowHandle != IntPtr.Zero && IsWindowVisible(p.MainWindowHandle)) found = true;
                }
                catch { }
        return found;
    }

    // Whoever opened this window has ended: nothing is coming.
    private bool Gone()
    {
        try { return parent != null && parent.HasExited; }
        catch { return false; }
    }

    private static Process ParentProcess()
    {
        try
        {
            int id;
            return Environment.GetCommandLineArgs().Length > 1 && int.TryParse(Environment.GetCommandLineArgs()[1], out id)
                ? Process.GetProcessById(id) : null;
        }
        catch { return null; }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        Graphics g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        g.Clear(Back);
        using (Pen p = new Pen(Edge, scale)) g.DrawRectangle(p, scale / 2, scale / 2, ClientSize.Width - scale, ClientSize.Height - scale);
        g.ScaleTransform(scale, scale);
        g.DrawImage(logo, new RectangleF(34, 48, 262, 84));
        using (Font f = new Font("Segoe UI", 10.5f * 96f / 72f, GraphicsUnit.Pixel))
        using (Brush b = new SolidBrush(Soft))
        using (StringFormat center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center, Trimming = StringTrimming.EllipsisCharacter })
            g.DrawString(lines[line], f, b, new RectangleF(16, 164, W - 32, 34), center);
        g.TranslateTransform(318, 30);
        Hamster(g, SystemInformation.IsMenuAnimationEnabled || Environment.OSVersion.Platform == PlatformID.Unix ? clock.ElapsedMilliseconds / 1000f : 0f);
    }

    // The same drawing as in waiting-lines.js, on a 104 x 112 grid.
    private static void Hamster(Graphics g, float t)
    {
        using (Pen frame = Round(Wheel, 4)) using (Pen rung = Round(Wheel, 2.5f))
        {
            g.DrawLine(frame, 52, 50, 26, 108);
            g.DrawLine(frame, 52, 50, 78, 108);
            g.DrawLine(frame, 16, 108, 88, 108);
            g.DrawEllipse(frame, 8, 6, 88, 88);
            GraphicsState still = g.Save();
            Turn(g, 52, 50, t / 2.6f * 360f % 360f);
            for (int i = 0; i < 18; i++)
            {
                g.DrawLine(rung, 96, 50, 89, 50);
                Turn(g, 52, 50, 20);
            }
            g.Restore(still);
        }
        float step = (float)Math.Cos(t / 0.36 * Math.PI) * 42f, bob = (float)(1 - Math.Cos(t / 0.18 * Math.PI));
        g.TranslateTransform(4, 4 - bob);
        Leg(g, Far, 36, 71, 34, 81, 33, -step);
        Leg(g, Far, 52, 71, 54, 81, 54, -step);
        using (Brush tail = new SolidBrush(Dark)) g.FillEllipse(tail, 15, 65, 9, 5);
        using (Brush fur = new SolidBrush(Fur)) g.FillEllipse(fur, 21, 44.5f, 42, 31);
        using (Brush belly = new SolidBrush(Belly))
        using (GraphicsPath p = new GraphicsPath())
        {
            p.AddBezier(30, 71, 36, 76, 50, 77, 58, 72);
            p.AddBezier(58, 72, 54, 66, 36, 65, 30, 71);
            g.FillPath(belly, p);
        }
        using (Brush fur = new SolidBrush(Fur)) g.FillEllipse(fur, 49.5f, 39.5f, 25, 25);
        using (Brush ear = new SolidBrush(Dark)) g.FillEllipse(ear, 51, 35.5f, 10, 10);
        using (Brush inside = new SolidBrush(Ear)) g.FillEllipse(inside, 53.6f, 38.6f, 4.8f, 4.8f);
        using (Brush cheek = new SolidBrush(Belly)) g.FillEllipse(cheek, 59, 52, 14, 10);
        using (Brush eye = new SolidBrush(Back)) g.FillEllipse(eye, 63.7f, 47.2f, 4.6f, 4.6f);
        using (Brush nose = new SolidBrush(Nose)) g.FillEllipse(nose, 72.1f, 51.6f, 3.8f, 3.8f);
        Leg(g, Dark, 32, 71, 30, 81, 33, step);
        Leg(g, Dark, 55, 71, 57, 81, 54, step);
    }

    private static void Leg(Graphics g, Color color, float x1, float y1, float x2, float y2, float hip, float angle)
    {
        GraphicsState before = g.Save();
        Turn(g, hip, 70, angle);
        using (Pen p = Round(color, 5)) g.DrawLine(p, x1, y1, x2, y2);
        g.Restore(before);
    }

    private static void Turn(Graphics g, float x, float y, float angle)
    {
        g.TranslateTransform(x, y);
        g.RotateTransform(angle);
        g.TranslateTransform(-x, -y);
    }

    private static Pen Round(Color color, float width)
    {
        return new Pen(color, width) { StartCap = LineCap.Round, EndCap = LineCap.Round };
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);
}
