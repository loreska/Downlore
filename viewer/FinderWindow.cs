using Microsoft.Web.WebView2.Core;
using WebViewControl = Microsoft.Web.WebView2.WinForms.WebView2;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Windows.Forms;

namespace Downlore.PlaybackViewer;

// A regular WebView2 control hosted in its own native HWND. On Windows the
// HWND is docked into the Finder viewport; if Windows refuses reparenting,
// the very same browser/profile can be displayed as a fallback window.
internal sealed class FinderWindow : Form
{
    private readonly WebViewControl web = new() { Dock = DockStyle.Fill };
    private readonly IntPtr parent;
    private readonly bool softwareRendering;
    private CoreWebView2Environment? environment;
    private readonly TaskCompletionSource<bool> browserExited = new(TaskCreationOptions.RunContinuationsAsynchronously);
    // Address focus is a short hand-off, not a browsing mode. Even a failed
    // IPC handshake is unable to leave the browser disabled indefinitely.
    private readonly System.Windows.Forms.Timer addressGuard = new() { Interval=900 };
    protected override bool ShowWithoutActivation => true;
    private readonly StreamWriter output = new(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
    private bool docked, protectedPage, loading = true, visibleWanted, captureMode, captureInvalid;
    private long preCaptureStyle,preCaptureExStyle;
    private long navigation;
    private ulong currentNavigationId;
    private int responseCount;
    private string currentPage = "";
    private readonly List<object> pendingMedia = new();
    // Keep drawing while another window covers Downlore: a page that stops
    // drawing leaves a frozen or black recording.
    internal const string Drawing = "--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows";
    private const int GWL_STYLE = -16, GWL_EXSTYLE = -20, GWLP_HWNDPARENT = -8, WS_CHILD = 0x40000000;
    private const long WS_EX_APPWINDOW=0x40000L, WS_EX_TOOLWINDOW=0x80L, WS_CAPTION=0x00C00000L, WS_SYSMENU=0x00080000L;
    private const long WS_CLIPSIBLINGS=0x04000000L;
    private const long WS_POPUP = 0x80000000L;
    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW", SetLastError=true)] private static extern IntPtr GetWindowLongPtr(IntPtr hwnd,int index);
    [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW", SetLastError=true)] private static extern IntPtr SetWindowLongPtr(IntPtr hwnd,int index,IntPtr value);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int cx,int cy,uint flags);
    [DllImport("user32.dll")] private static extern IntPtr SetFocus(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr GetFocus();
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent,IntPtr child);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint process);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint from,uint to,bool attach);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern bool EnableWindow(IntPtr hwnd,bool enabled);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr hwnd,ref NativePoint point);
    [StructLayout(LayoutKind.Sequential)] private struct NativePoint { public int X,Y; }
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr hwnd,out Rect rect);
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left,Top,Right,Bottom; }

    public FinderWindow(IntPtr hwnd, bool software = false)
    {
        parent=hwnd; softwareRendering=software;
        Text="Downlore — Media Finder WebView2";
        FormBorderStyle=FormBorderStyle.None; ShowInTaskbar=false;
        StartPosition=FormStartPosition.Manual; Location=new Point(-30000,-30000); Size=new Size(2,2);
        Controls.Add(web);
        addressGuard.Tick+=(_,_)=>RestoreBrowserInput();
        FormClosed+=(_,_)=>addressGuard.Dispose();
        Shown+=async (_,_)=>await InitializeAsync();
    }

    private void Emit(object value){try{output.WriteLine(JsonSerializer.Serialize(value));}catch(IOException){}catch(ObjectDisposedException){}}
    private static bool ValidUrl(string? s)=>Uri.TryCreate(s,UriKind.Absolute,out var u)&&(u.Scheme=="http"||u.Scheme=="https")&&u.Host.Length>0&&u.UserInfo.Length==0;
    private static bool PlaybackOnlySite(string? s)
    {
        if(!Uri.TryCreate(s,UriKind.Absolute,out var u))return false;
        string host=u.Host.ToLowerInvariant();
        // Mediaset's protected playback was the reason for the new engine.
        // On this service we deliberately do not collect media candidates.
        return host=="mediasetinfinity.mediaset.it"||host.EndsWith(".mediasetinfinity.mediaset.it")||host=="mediasetplay.mediaset.it"||host.EndsWith(".mediasetplay.mediaset.it");
    }
    private void Attach()
    {
        if(parent==IntPtr.Zero||!IsWindow(parent))return;
        IntPtr hwnd=Handle;long old=GetWindowLongPtr(hwnd,GWL_STYLE).ToInt64();
        SetWindowLongPtr(hwnd,GWL_STYLE,new IntPtr((old&~WS_POPUP)|WS_CHILD|WS_CLIPSIBLINGS));
        SetParent(hwnd,parent);docked=GetParent(hwnd)==parent;
        if(!docked){SetWindowLongPtr(hwnd,GWL_STYLE,new IntPtr(old));FormBorderStyle=FormBorderStyle.Sizable;ShowInTaskbar=true;Size=new Size(950,620);CenterToScreen();}
    }
    private void Protect()
    {
        if(protectedPage)return;
        InvalidateCapture("protected");
        protectedPage=true;pendingMedia.Clear();
        // Software mode is for unprotected compatibility testing. Do not
        // display or record protected playback in this diagnostic mode.
        if(softwareRendering){Hide();try{if(web.CoreWebView2 is { } core){core.IsMuted=true;core.Stop();}}catch{}}
        Emit(new {type="protected",navigation});
    }
    private void OnEncrypted(object? sender,CoreWebView2WebMessageReceivedEventArgs e)
    {
        // Untrusted web messages can only make collection MORE restrictive.
        // They are not commands and cannot trigger downloads or access data.
        try{if(e.TryGetWebMessageAsString()=="downlore:protected")Protect();}catch{}
    }
    private void State()=>Emit(new {type="state",navigation,url=currentPage,title=web.CoreWebView2?.DocumentTitle??"",back=web.CanGoBack,forward=web.CanGoForward,loading,protectedPage});
    private static string Header(CoreWebView2WebResourceResponseView response,string name)
    {try{return response.Headers.Contains(name)?response.Headers.GetHeader(name):"";}catch{return "";}}
    private void OnResponse(object? sender,CoreWebView2WebResourceResponseReceivedEventArgs e)
    {
        if(protectedPage||!visibleWanted||responseCount>=180||!ValidUrl(e.Request.Uri)||e.Request.Method!="GET")return;
        try{
            var resource=new Uri(e.Request.Uri);
            string p=resource.AbsolutePath.ToLowerInvariant();
            if(p.Contains("/license")||p.Contains("/widevine")||p.Contains("/playready")||p.Contains("/fairplay")||p.Contains("/drm/"))return;
            int code=e.Response.StatusCode;if(code!=200&&code!=206)return;
            string mime=Header(e.Response,"Content-Type");
            bool candidate=mime.StartsWith("video/",StringComparison.OrdinalIgnoreCase)||mime.Contains("mpegurl",StringComparison.OrdinalIgnoreCase)||mime.Contains("dash+xml",StringComparison.OrdinalIgnoreCase)||new[]{".mp4",".webm",".mov",".mkv",".m3u8",".mpd"}.Any(p.EndsWith);
            if(!candidate)return;
            if(new[]{".m4s",".ts",".aac",".m4a",".mp3",".cmfv",".cmfa",".key"}.Any(p.EndsWith))return;
            responseCount++;
            // Only metadata already available from the passive response event.
            // Never access request headers, request body, response body or cookies.
            var message=new {type="media",navigation,url=resource.AbsoluteUri,method="GET",statusCode=code,responseHeaders=new Dictionary<string,string[]>{
                ["content-type"]=new[]{mime},["content-length"]=new[]{Header(e.Response,"Content-Length")},["content-range"]=new[]{Header(e.Response,"Content-Range")}}};
            if(loading){if(pendingMedia.Count<100)pendingMedia.Add(message);}else Emit(message);
        }catch{}
    }
    private async Task InitializeAsync()
    {
        try{
            Attach();Hide();
            string folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Downlore-WebView2-Test","Profile");
            var options = softwareRendering ? new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = Drawing+" --disable-gpu" } : new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = Drawing };
            var env=await CoreWebView2Environment.CreateAsync(null,folder,options);
            environment=env;
            env.BrowserProcessExited+=(_,_)=>browserExited.TrySetResult(true);
            await web.EnsureCoreWebView2Async(env);
            var core=web.CoreWebView2;
            core.Settings.AreHostObjectsAllowed=false;
            core.Settings.IsWebMessageEnabled=true;
            core.DownloadStarting+=(_,e)=>e.Cancel=true;
            // Do not change permission or DRM behavior. Observe the ordinary
            // encrypted event and mediaKeys presence; never read key data.
            core.WebMessageReceived+=OnEncrypted;
            core.FrameCreated+=(_,e)=>{e.Frame.WebMessageReceived+=OnEncrypted;};
            await core.AddScriptToExecuteOnDocumentCreatedAsync("""
                (()=>{let sent=false;const notify=()=>{if(sent)return;sent=true;try{chrome.webview.postMessage('downlore:protected')}catch{}};
                document.addEventListener('encrypted',notify,true);
                document.addEventListener('webkitneedkey',notify,true);
                setInterval(()=>{try{if([...document.querySelectorAll('video,audio')].some(v=>v.mediaKeys))notify()}catch{}},500);
                })();
                """);
            core.NavigationStarting+=(_,e)=>{
                if(!ValidUrl(e.Uri)&&e.Uri!="about:blank"){e.Cancel=true;return;}
                InvalidateCapture("navigation");
                bool wasProtected=protectedPage;
                if(!e.IsRedirected){currentNavigationId=e.NavigationId;navigation++;protectedPage=false;responseCount=0;pendingMedia.Clear();}
                currentPage=e.Uri;loading=true;
                Emit(new{type="navStart",navigation,url=currentPage});
                if(PlaybackOnlySite(currentPage))Protect();
                else if(softwareRendering&&wasProtected&&!protectedPage&&visibleWanted){Show();core.IsMuted=false;}
            };
            core.NavigationCompleted+=(_,e)=>{
                if(e.NavigationId!=currentNavigationId)return;
                loading=false;currentPage=core.Source??currentPage;
                if(PlaybackOnlySite(currentPage))Protect();
                Emit(new{type="navComplete",navigation,url=currentPage,success=e.IsSuccess,error=e.IsSuccess?"":e.WebErrorStatus.ToString()});
                State();if(!protectedPage&&e.IsSuccess)foreach(var m in pendingMedia)Emit(m);pendingMedia.Clear();
            };
            core.SourceChanged+=(_,e)=>{currentPage=core.Source??currentPage;if(PlaybackOnlySite(currentPage))Protect();State();};
            core.DocumentTitleChanged+=(_,_)=>State();
            core.HistoryChanged+=(_,_)=>State();
            core.ProcessFailed+=(_,_)=>{InvalidateCapture("browser-error");Emit(new{type="error",message=Language.Pick("Il processo WebView2 si è interrotto. Ricarica la pagina.", "The WebView2 process stopped. Reload the page.")});};
            core.WebResourceResponseReceived+=OnResponse;
            core.NewWindowRequested+=(_,e)=>{if(ValidUrl(e.Uri)){e.Handled=true;core.Navigate(e.Uri);}else e.Handled=true;};
            Emit(new{type="ready",docked,runtime=env.BrowserVersionString,renderingMode=softwareRendering?"software":"auto"});
            _=ReadCommandsAsync();
        }catch(Exception e){Emit(new{type="fatal",message=Language.Pick("Impossibile inizializzare WebView2: ", "Unable to start WebView2: ")+e.Message});Close();}
    }
    private void RestoreBrowserInput()
    {
        addressGuard.Stop();
        if(IsDisposed)return;
        // Do not keep the WebView control itself disabled: Chromium may keep
        // its own input state after the native parent has been re-enabled.
        if(!IsWindowEnabled(Handle))EnableWindow(Handle,true);
        if(!Enabled)Enabled=true;
        if(!web.Enabled)web.Enabled=true;
        if(web.IsHandleCreated&&!IsWindowEnabled(web.Handle))EnableWindow(web.Handle,true);
    }
    // The page and Downlore live in the same top-level window, so clicking
    // between them activates nothing and Windows leaves the keyboard where it
    // was. The keys are therefore moved explicitly, in both directions.
    private uint ParentThread()=>GetWindowThreadProcessId(parent,out _);
    private bool HandOffAddress()
    {
        RestoreBrowserInput();
        if(!docked||!IsWindow(parent))return true;
        uint own=GetCurrentThreadId(),other=ParentThread();
        if(own!=other)AttachThreadInput(own,other,true); // already so for a docked child; harmless to repeat
        SetFocus(parent);
        return GetFocus()==parent;
    }
    private bool PageHasKeys(){IntPtr focus=GetFocus();return focus!=IntPtr.Zero&&(focus==web.Handle||IsChild(web.Handle,focus));}
    private void FocusPage(bool force=false)
    {
        if(IsDisposed||!visibleWanted||!web.IsHandleCreated)return;
        RestoreBrowserInput();
        // A direct SetFocus raises GotFocus in the control, which passes the
        // keys on to the page. Focus() does nothing if the control believes
        // it never lost them.
        if(force||!PageHasKeys())SetFocus(web.Handle);
    }
    protected override void WndProc(ref Message m)
    {
        // The docked child must accept mouse activation, although automatic
        // Show/SetWindowPos operations must not steal keyboard focus.
        const int WM_MOUSEACTIVATE=0x0021, MA_ACTIVATE=1;
        if(m.Msg==WM_MOUSEACTIVATE&&docked&&IsWindowEnabled(Handle)){
            m.Result=new IntPtr(MA_ACTIVATE);
            // After the click has reached the page, make sure the keys did too.
            BeginInvoke(new Action(()=>{FocusPage();Emit(new{type="pageFocus"});}));
            return;
        }
        base.WndProc(ref m);
    }
    private void ApplyBounds(JsonElement cmd)
    {
        visibleWanted=cmd.GetProperty("visible").GetBoolean();
        if(captureMode)return;
        if(cmd.TryGetProperty("kind",out var kind)&&kind.GetString()=="recorder")RestoreBrowserInput();
        if(!visibleWanted||(softwareRendering&&protectedPage)){if(web.CoreWebView2!=null)web.CoreWebView2.IsMuted=true;Hide();return;}
        if(docked&&GetClientRect(parent,out Rect r)){
            double sx=(r.Right-r.Left)/Math.Max(1.0,cmd.GetProperty("parentWidth").GetDouble());
            double sy=(r.Bottom-r.Top)/Math.Max(1.0,cmd.GetProperty("parentHeight").GetDouble());
            int x=(int)Math.Round(cmd.GetProperty("x").GetDouble()*sx),y=(int)Math.Round(cmd.GetProperty("y").GetDouble()*sy);
            int w=Math.Max(1,(int)Math.Round(cmd.GetProperty("width").GetDouble()*sx)),h=Math.Max(1,(int)Math.Round(cmd.GetProperty("height").GetDouble()*sy));
            if(cmd.TryGetProperty("screenRect",out var screenRect)){
                var a=new NativePoint{X=screenRect.GetProperty("x").GetInt32(),Y=screenRect.GetProperty("y").GetInt32()};
                var b=new NativePoint{X=a.X+screenRect.GetProperty("width").GetInt32(),Y=a.Y+screenRect.GetProperty("height").GetInt32()};
                if(ScreenToClient(parent,ref a)&&ScreenToClient(parent,ref b)&&b.X>a.X&&b.Y>a.Y){
                    x=a.X;y=a.Y;w=b.X-a.X;h=b.Y-a.Y;
                }
            }
            // Clamp to the native parent client; place above its sibling
            // renderer HWND, without bringing any top-level window forward.
            int right=Math.Min(r.Right,x+w),bottom=Math.Min(r.Bottom,y+h);
            x=Math.Max(r.Left,x);y=Math.Max(r.Top,y);w=right-x;h=bottom-y;
            if(w<1||h<1){Hide();return;}
            SetWindowPos(Handle,IntPtr.Zero,x,y,w,h,0x0010|0x0040);
        }
        if(!Visible)Show();
        if(web.CoreWebView2!=null)web.CoreWebView2.IsMuted=false;
    }
    // A standard, app-owned top-level window for normal OS capture. Same
    // WebView2 instance and session; no graphics, license or protection changes.
    private void InvalidateCapture(string reason="source")
    {
        if(!captureMode||captureInvalid)return;
        captureInvalid=true;Hide();
        if(web.CoreWebView2!=null)web.CoreWebView2.IsMuted=true;
        Emit(new{type="captureInvalid",reason});
    }
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if(captureMode&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;InvalidateCapture();return;}
        base.OnFormClosing(e);
    }
    private void OpenCapture(string? id)
    {
        if(captureMode||protectedPage||loading||!ValidUrl(currentPage)){Emit(new{type="result",id,value=(object?)null});return;}
        captureMode=true;captureInvalid=false;
        Hide();IntPtr hwnd=Handle;preCaptureStyle=GetWindowLongPtr(hwnd,GWL_STYLE).ToInt64();preCaptureExStyle=GetWindowLongPtr(hwnd,GWL_EXSTYLE).ToInt64();
        // Keep the existing HWND/control; temporarily undock rather than loading another page.
        if(docked)SetParent(hwnd,IntPtr.Zero);
        if(docked&&GetParent(hwnd)==parent){captureMode=false;Emit(new{type="result",id,value=(object?)null});return;}
        SetWindowLongPtr(hwnd,GWL_STYLE,new IntPtr((preCaptureStyle&~WS_CHILD)|WS_POPUP|WS_CAPTION|WS_SYSMENU));
        // A visible top-level window rather than an owned tool window.
        SetWindowLongPtr(hwnd,GWLP_HWNDPARENT,IntPtr.Zero);
        SetWindowLongPtr(hwnd,GWL_EXSTYLE,new IntPtr((preCaptureExStyle&~WS_EX_TOOLWINDOW)|WS_EX_APPWINDOW));
        Text="Downlore — Browser Live";
        var area=Screen.FromHandle(parent).WorkingArea;
        int w=Math.Min(1280,Math.Max(320,area.Width-80)),h=Math.Min(760,Math.Max(240,area.Height-80));
        SetWindowPos(hwnd,IntPtr.Zero,area.Left+(area.Width-w)/2,area.Top+(area.Height-h)/2,w,h,0x0010|0x0020|0x0040);
        Show();PerformLayout();web.CoreWebView2.IsMuted=false;
        Emit(new{type="result",id,value=new{hwnd=hwnd.ToInt64().ToString()}});
    }
    private void CloseCapture(string? id)
    {
        if(captureMode){
            Hide();web.CoreWebView2.IsMuted=true;
            IntPtr hwnd=Handle;
            Text="Downlore — Media Finder WebView2";
            SetWindowLongPtr(hwnd,GWL_STYLE,new IntPtr(preCaptureStyle));
            SetWindowLongPtr(hwnd,GWL_EXSTYLE,new IntPtr(preCaptureExStyle));
            if(docked){SetParent(hwnd,parent);docked=GetParent(hwnd)==parent;}
            if(!docked){
                SetWindowLongPtr(hwnd,GWL_STYLE,new IntPtr((preCaptureStyle&~WS_CHILD)|WS_POPUP|WS_CAPTION|WS_SYSMENU));
                SetWindowLongPtr(hwnd,GWL_EXSTYLE,new IntPtr((preCaptureExStyle&~WS_EX_TOOLWINDOW)|WS_EX_APPWINDOW));
            }
            SetWindowPos(hwnd,IntPtr.Zero,0,0,0,0,0x0001|0x0002|0x0004|0x0010|0x0020);
            captureMode=false;captureInvalid=false;
        }
        Emit(new{type="result",id,value=true});
    }
    private async Task ReadCommandsAsync()
    {
        try{
            using var input=new StreamReader(Console.OpenStandardInput(),Encoding.UTF8);
            while(await input.ReadLineAsync() is { } line){
                if(IsDisposed)break;
                using var doc=JsonDocument.Parse(line);JsonElement cmd=doc.RootElement.Clone();
                string action=cmd.GetProperty("action").GetString()??"";
                if(action=="close"){captureMode=false;Close();break;}
                if(action=="restart"){
                    captureMode=false;Hide();addressGuard.Stop();
                    web.Dispose();
                    // Do not reopen the shared profile until the runtime released it.
                    bool released=environment==null||await Task.WhenAny(browserExited.Task,Task.Delay(10000))==browserExited.Task;
                    Emit(new{type="restartClosed",released});Close();break;
                }
                try{
                    var core=web.CoreWebView2;
                    switch(action){
                        case "bounds":ApplyBounds(cmd);break;
                        case "addressFocus":
                            Emit(new{type="result",id=cmd.GetProperty("id").GetString(),value=HandOffAddress()});break;
                        case "addressRelease":
                        case "recorderReady":
                            RestoreBrowserInput();
                            Emit(new{type="result",id=cmd.GetProperty("id").GetString(),value=IsWindowEnabled(Handle)});break;
                        case "browserFocus":
                            web.Select();FocusPage(true);
                            Emit(new{type="result",id=cmd.GetProperty("id").GetString(),value=PageHasKeys()||web.ContainsFocus});break;
                        case "captureOpen":
                            var captureId=cmd.GetProperty("id").GetString();
                            try{OpenCapture(captureId);}catch{Emit(new{type="result",id=captureId,value=(object?)null});}break;
                        case "captureClose":CloseCapture(cmd.GetProperty("id").GetString());break;
                        case "captureAbort":InvalidateCapture();break;
                        case "navigate":var url=cmd.GetProperty("url").GetString();if(ValidUrl(url))core.Navigate(url!);break;
                        case "back":if(web.CanGoBack)web.GoBack();break;
                        case "forward":if(web.CanGoForward)web.GoForward();break;
                        case "reload":web.Reload();break;
                        case "stop":core.Stop();break;
                        case "mute":if(!captureMode)core.IsMuted=(softwareRendering&&protectedPage)||cmd.GetProperty("muted").GetBoolean();break;
                        case "clearData":
                            pendingMedia.Clear();core.Navigate("about:blank");await core.Profile.ClearBrowsingDataAsync();Emit(new{type="cleared"});break;
                        case "script":
                            // Only our main process can use the anonymous pipe.
                            // The old Finder's DOM metadata/highlight scripts are
                            // disabled when the page signalled protection.
                            var id=cmd.GetProperty("id").GetString();var script=cmd.GetProperty("script").GetString();
                            string json=protectedPage?"null":await core.ExecuteScriptAsync(script??"null");
                            try{using var result=JsonDocument.Parse(json);Emit(new{type="result",id,value=result.RootElement.Clone()});}catch{Emit(new{type="result",id,value=(object?)null});}break;
                    }
                }catch(Exception e){Emit(new{type="error",message=e.Message});}
            }
        }catch(IOException){}catch(ObjectDisposedException){}catch(System.Text.Json.JsonException){}
        finally{if(!IsDisposed){captureMode=false;Close();}}
    }
}
