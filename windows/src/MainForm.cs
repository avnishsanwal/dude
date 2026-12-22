using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace DudeApp
{
    /// <summary>The main window: the live Dude site, plus the tray icon, sleep detection, notifications and updates around it.</summary>
    class MainForm : Form
    {
        public readonly WebView2 Web = new WebView2 { Dock = DockStyle.Fill };
        public DayState State = new DayState();
        public UpdateInfo Found;
        public readonly Tray Tray;
        readonly System.Windows.Forms.Timer second = new System.Windows.Forms.Timer { Interval = 1000 };
        readonly bool background;
        int ticks; bool quitting, updating, ready; string offered; DateTime offeredAt;
        static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

        // the page talks to the app the same way it does in Dude for Mac
        const string Shim = "if(window===window.top)window.webkit={messageHandlers:{dude:{postMessage:m=>window.chrome.webview.postMessage(JSON.stringify(m))}}};";

        public static Icon LoadIcon(int size) { using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("dude.ico")) return new Icon(s, size, size); }

        public MainForm(bool background)
        {
            this.background = background;
            Text = "Dude"; Icon = LoadIcon(32); MinimumSize = new Size(440, 520); BackColor = Native.Dark ? Color.FromArgb(8, 9, 10) : Color.White;
            var s = Settings.Now; var at = new Rectangle(s.X, s.Y, s.W, s.H);
            if (s.W > 300 && Screen.AllScreens.Any(x => x.WorkingArea.IntersectsWith(at))) { StartPosition = FormStartPosition.Manual; Bounds = at; }
            else { StartPosition = FormStartPosition.CenterScreen; var a = Screen.PrimaryScreen.WorkingArea; Size = new Size(Math.Min(1280, a.Width - 40), Math.Min(840, a.Height - 40)); }
            if (s.Max) WindowState = FormWindowState.Maximized;
            Controls.Add(Web);
            Tray = new Tray(this);
            second.Tick += Tick; second.Start();
        }
        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Native.MatchTitleBar(this);
            Native.RegisterHotKey(Handle, 1, 0x1 | 0x2 | 0x4000, (uint)Keys.N); // Ctrl+Alt+N anywhere in Windows
            Native.RegisterSuspendResumeNotification(Handle, 0); // also needed on laptops that never fully sleep
        }
        bool started;
        protected override void SetVisibleCore(bool value)
        {
            bool first = !started && value; started |= value;
            if (first && background) { value = false; if (!IsHandleCreated) CreateHandle(); } // started with Windows: only the tray icon
            base.SetVisibleCore(value);
            if (first) BeginInvoke(new Action(Start));
        }
        async void Start()
        {
            try
            {
                // keep syncing while the window is hidden, so nobody is put on a break for closing it
                var opt = new CoreWebView2EnvironmentOptions("--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows");
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Settings.Dir, "WebView2"), opt);
                await Web.EnsureCoreWebView2Async(env);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                if (Ask.Show(this, "One thing is missing", "Dude needs Microsoft’s free WebView2 Runtime, which this computer doesn’t have yet. Install it from Microsoft, then open Dude again.", "Open Microsoft’s page", "Close"))
                    Outside("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
                quitting = true; Close(); return;
            }
            var w = Web.CoreWebView2; var set = w.Settings;
            set.AreDevToolsEnabled = false; set.IsStatusBarEnabled = false; set.IsPasswordAutosaveEnabled = true; set.AreDefaultScriptDialogsEnabled = false;
            set.UserAgent += " DudeWindows/" + Updater.Current;
            await w.AddScriptToExecuteOnDocumentCreatedAsync(Shim);
            w.WebMessageReceived += FromPage;
            w.NavigationStarting += Going;
            w.ScriptDialogOpening += PageDialog;
            w.NavigationCompleted += Arrived;
            w.NewWindowRequested += (s, a) => { if (!Server.Owns(a.Uri) && !a.Uri.StartsWith("blob:")) { a.Handled = true; Outside(a.Uri); } };
            w.PermissionRequested += (s, a) => { if (Server.Owns(a.Uri) && (a.PermissionKind == CoreWebView2PermissionKind.Geolocation || a.PermissionKind == CoreWebView2PermissionKind.ClipboardRead)) a.State = CoreWebView2PermissionState.Allow; };
            w.ProcessFailed += (s, a) =>
            {
                if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) BeginInvoke(new Action(Home));
                else if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited && !quitting) // the whole engine stopped: open Dude afresh
                { ready = false; quitting = true; Process.Start(Application.ExecutablePath, Visible ? "--restart" : "--restart --background"); BeginInvoke(new Action(Close)); }
            };
            ready = true; Home();
#if TESTHOOKS
            TestHooks.Start(this);
#endif
        }

        void Tick(object s, EventArgs e)
        {
            ticks++; Tray.Refresh();
            if (sleptAt != null) { if (Native.IdleMs() < DayState.Ago(sleptAt.Value) - 3000) Woke(); return; } // they're back, even if Windows didn't say so
            if (ticks % 45 == 0) Call("DudeApp.beat()"); // a sync even if Windows slows down the hidden page
            if (ticks == 4) { Updater.CleanUp(); LookForUpdate(); } else if (ticks % (4 * 3600) == 0) LookForUpdate();
            if (retryAt > 0 && ticks >= retryAt) { retryAt = 0; Home(); }
        }

        // ---------- the window ----------
        public async void Home()
        {
            if (!ready) return;
            await Task.WhenAny(Run("return await DudeApp.flush()"), Task.Delay(2000)); // save first
            if (ready) Web.CoreWebView2.Navigate(Server.Url.ToString());
        }
        /// <summary>The page's own questions, in the app's style. Leaving the page never asks: the app saves first.</summary>
        void PageDialog(object s, CoreWebView2ScriptDialogOpeningEventArgs e)
        {
            if (e.Kind == CoreWebView2ScriptDialogKind.Beforeunload) { e.Accept(); return; }
            var wait = e.GetDeferral(); // shown after this event ends, as the page engine can't run a window inside it
            BeginInvoke(new Action(() => { using (wait) if (e.Kind == CoreWebView2ScriptDialogKind.Alert) Ask.Show(this, "Dude", e.Message); else if (e.Kind == CoreWebView2ScriptDialogKind.Confirm && Ask.Show(this, "Are you sure?", e.Message, "OK", "Cancel")) e.Accept();
                else if (e.Kind == CoreWebView2ScriptDialogKind.Prompt && Ask.Input(this, e.Message, "", e.DefaultText) is string t) { e.ResultText = t; e.Accept(); } }));
        }
        public void Open() { Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal; Activate(); Native.SetForegroundWindow(Handle); }
        public void Incoming(string text) { if (text.StartsWith(Program.Scheme + ":")) SignedIn(text); Open(); }
        public void NewTask() { Open(); Call("return DudeApp.act('new')"); }
        public void Do(string act, string id = "") { Woke(); Call("return DudeApp.act(a,id)", ("a", act), ("id", id)); }
        static void Outside(string u)
        {
            #if TESTHOOKS
            if (TestHooks.Outside(u)) return;
#endif
            if (Uri.TryCreate(u, UriKind.Absolute, out var x) && new[] { "http", "https", "mailto", "tel" }.Contains(x.Scheme)) try { Process.Start(new ProcessStartInfo(x.AbsoluteUri) { UseShellExecute = true }); } catch (System.ComponentModel.Win32Exception) { }
        }

        void SavePlace()
        {
            var s = Settings.Now; var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            if (b.Width > 300) { s.X = b.X; s.Y = b.Y; s.W = b.Width; s.H = b.Height; } s.Max = WindowState == FormWindowState.Maximized; s.Save();
        }
        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!quitting && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true; SavePlace(); Hide();
                if (!Settings.Now.TrayTip) { Settings.Now.TrayTip = true; Settings.Now.Save(); Tray.Note("", "Dude is still running", "Find it beside the clock. You stay checked in while it’s there."); }
                return;
            }
            base.OnFormClosing(e);
            if (!e.Cancel) { second.Stop(); Tray.Dispose(); }
        }
        public async void Quit()
        {
            if (State.St == "in" && !updating && !Ask.Show(this, "Quit Dude while you’re checked in?", "Without Dude open, you may be put on a break after a few minutes. To keep working, close the window instead: Dude stays beside the clock.", "Quit", "Keep running")) return;
            if (Visible) SavePlace();
            await Task.WhenAny(Run("return await DudeApp.flush()"), Task.Delay(3000));
            quitting = true; Close();
        }

        // ---------- the page ----------
        /// <summary>Runs JavaScript in the page, waits for it and returns its result. Throws if it fails.</summary>
        public async Task<object> Js(string body, params (string name, object value)[] args)
        {
            var code = "(async()=>{" + string.Concat(args.Select(a => "const " + a.name + "=" + Json.Serialize(a.value) + ";")) + body + "})()";
            var r = (Dictionary<string, object>)Json.DeserializeObject(await Web.CoreWebView2.CallDevToolsProtocolMethodAsync("Runtime.evaluate", Json.Serialize(new { expression = code, awaitPromise = true, returnByValue = true, userGesture = true })));
            if (r.ContainsKey("exceptionDetails")) throw new InvalidOperationException(Json.Serialize(r["exceptionDetails"]));
            return ((Dictionary<string, object>)r["result"]).TryGetValue("value", out var v) ? v : null;
        }
        /// <summary>Runs one of the page's DudeApp commands. false means it couldn't.</summary>
        async Task<bool> Run(string body, params (string, object)[] args)
        {
            if (!ready) return false;
            try { return !(await Js("if(!window.DudeApp)return false;" + body, args) is bool b) || b; }
            catch (Exception e) when (e is InvalidOperationException || e is COMException || e is ArgumentException) { return false; }
        }
        public async void Call(string body, params (string, object)[] args) => await Run(body, args);

        void FromPage(object s, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!Server.Owns(e.Source)) return;
            Dictionary<string, object> m;
            try { m = Json.DeserializeObject(e.TryGetWebMessageAsString()) as Dictionary<string, object>; } catch (ArgumentException) { return; }
            if (m == null || !m.TryGetValue("d", out var d)) return;
            if (m["t"] as string == "state") Apply(DayState.From(d));
            else if (m["t"] as string == "notify" && d is Dictionary<string, object> n) Tray.Note(n["id"] as string, n["title"] as string ?? "Dude", n["body"] as string ?? "");
        }
        void Apply(DayState s) { if (s.Unread != State.Unread) Native.Badge(Handle, s.Unread); State = s; Tray.Refresh(); }
        public void NoteClicked(string id) { Open(); if (id == "update") CheckForUpdates(); else if (!string.IsNullOrEmpty(id)) Call("return DudeApp.act('nopen',id)", ("id", id)); }

        void Going(object s, CoreWebView2NavigationStartingEventArgs e)
        {
            if (Server.Owns(e.Uri)) { if (new Uri(e.Uri).AbsolutePath == "/auth/google") { e.Cancel = true; Google(e.Uri); } return; }
            if (e.Uri.StartsWith("data:") || e.Uri.StartsWith("about:") || e.Uri.StartsWith("blob:")) return;
            e.Cancel = true; Outside(e.Uri);
        }
        int retryAt;
        void Arrived(object s, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (e.IsSuccess || (e.HttpStatusCode < 500 && (e.HttpStatusCode > 0 || e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled))) return;
            Apply(new DayState()); retryAt = ticks + 8;
            Web.CoreWebView2.NavigateToString("<meta charset=utf-8><meta name=color-scheme content='light dark'><style>body{font:15px Segoe UI;display:grid;place-content:center;height:90vh;text-align:center;margin:0}h1{font-size:20px;margin:0 0 6px}p{margin:0;opacity:.65}</style><h1>Can’t reach Dude</h1><p>Check your internet connection. Dude tries again every few seconds.</p>");
        }

        // ---------- Google sign-in: in the browser, and back through Dude's own address ----------
        string verifier; DateTime verifierAt;
        static string B64(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        void Google(string link)
        {
            var b = new byte[32]; using (var r = RandomNumberGenerator.Create()) r.GetBytes(b);
            verifier = B64(b); verifierAt = DateTime.UtcNow;
            string hash; using (var h = SHA256.Create()) hash = B64(h.ComputeHash(Encoding.ASCII.GetBytes(verifier)));
            Outside(link + (link.Contains("?") ? "&" : "?") + "app=" + hash);
            Call("DudeApp.toast(m)", ("m", "Finish signing in with Google in your browser."));
        }
        static string Query(string url, string key)
        {
            int q = url.IndexOf('?'); if (q < 0) return null;
            foreach (var p in url.Substring(q + 1).Split('&')) { var i = p.IndexOf('='); if (i > 0 && p.Substring(0, i) == key) return Uri.UnescapeDataString(p.Substring(i + 1)); }
            return null;
        }
        async void SignedIn(string url)
        {
            var v = verifier; if (v == null || !ready || DateTime.UtcNow - verifierAt > TimeSpan.FromMinutes(15)) return; // not a sign-in this app started
            verifier = null;
            string code = Query(url, "code"), to;
            if (code == null) to = "/#gerr=" + Uri.EscapeDataString(Query(url, "error") ?? "Google sign-in didn’t finish. Try again.");
            else
                try
                {
                    to = await Js("try{const r=await fetch('/api/app-signin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,verifier}),credentials:'same-origin'});const j=await r.json();return r.ok?j.to:'/#gerr='+encodeURIComponent(j.error||'Try again.')}catch(e){return '/#gerr='+encodeURIComponent('Can’t reach Dude. Try again.')}",
                        ("code", code), ("verifier", v)) as string;
                }
                catch (Exception e) when (e is InvalidOperationException || e is COMException) { return; }
            if (to == null || !to.StartsWith("/") || to.StartsWith("//")) return;
            try { await Js("history.replaceState(null,'',to);setTimeout(()=>location.reload(),0)", ("to", to)); } catch (Exception e) when (e is InvalidOperationException || e is COMException) { }
        }

        // ---------- sleep and wake ----------
        double? sleptAt; bool unsent;
        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_HOTKEY) NewTask();
            else if (m.Msg == Native.WM_POWERBROADCAST)
            {
                if ((int)m.WParam == Native.PBT_APMSUSPEND)
                {
                    // Windows allows about 2 seconds: keep the page running until the break is saved. If it isn't, it's sent on waking.
                    var t = WillSleep(); var w = Stopwatch.StartNew();
                    while (!t.IsCompleted && w.ElapsedMilliseconds < 1700) { Application.DoEvents(); Thread.Sleep(5); }
                }
                else if ((int)m.WParam == Native.PBT_APMRESUMESUSPEND) Woke();
            }
            base.WndProc(ref m);
        }
        public async Task WillSleep()
        {
            if (sleptAt != null) return;
            var at = Math.Round(DayState.NowMs); sleptAt = at; unsent = true;
            if (await Run("return await DudeApp.sleep(at)", ("at", at)) && sleptAt == at) unsent = false;
        }
        public async void Woke()
        {
            if (sleptAt == null) return;
            double at = unsent ? sleptAt.Value : 0; sleptAt = null; unsent = false;
            for (int i = 0; i < 6 && sleptAt == null; i++) // Wi-Fi often needs a few seconds after waking
            {
                if (await Run("return await DudeApp.wake(at)", ("at", at)) || at == 0) break;
                await Task.Delay(5000);
            }
            if (sleptAt == null) LookForUpdate();
        }

        // ---------- updates ----------
        async void LookForUpdate()
        {
            if (updating) return;
            UpdateInfo i; try { i = await Updater.Check(); } catch (Problem) { return; }
            Found = i; if (i == null || (offered == i.version && DateTime.UtcNow - offeredAt < TimeSpan.FromDays(1))) return;
            offered = i.version; offeredAt = DateTime.UtcNow;
            if (Visible && WindowState != FormWindowState.Minimized && OwnedForms.Length == 0) Offer(i); else Tray.Note("update", "Dude " + i.version + " is ready", "Click to update. It takes a few seconds.");
        }
        public async void CheckForUpdates()
        {
            UpdateInfo i; try { i = await Updater.Check(); } catch (Problem p) { Ask.Show(this, "Couldn’t check for updates", p.Message); return; }
            Found = i; if (i == null) Ask.Show(this, "You have the newest version", "Dude " + Updater.Current + " is up to date."); else Offer(i);
        }
        void Offer(UpdateInfo i)
        {
            if (Ask.Show(this, "Dude " + i.version + " is ready", (string.IsNullOrEmpty(i.notes) ? "" : i.notes + "\n\n") + "Dude closes and opens again by itself. You stay signed in, and your timers keep running.", "Update now", "Later")) Update(i);
        }
        public async void Update(UpdateInfo i)
        {
            if (updating) return;
            updating = true; Call("DudeApp.toast(m)", ("m", "Updating Dude to " + i.version + "…"));
            try { await Updater.Install(i); Quit(); }
            catch (Exception e) when (e is Problem || e is IOException || e is UnauthorizedAccessException || e is System.ComponentModel.Win32Exception)
            { updating = false; Ask.Show(this, "Dude wasn’t updated", e is Problem ? e.Message : "Windows didn’t let the update start. Download it from Dude’s GitHub page instead."); }
        }

        public void ChangeServer()
        {
            var t = Ask.Input(this, "Server address", "Only change this if your company runs its own copy of Dude. Leave it empty to use " + Server.Standard.Host + ".", Settings.Now.Server);
            if (t == null) return;
            if (t.Trim() != "" && Server.Parse(t) == null) { Ask.Show(this, "That address doesn’t work", "Use a secure address, such as https://dude.example.com."); return; }
            Settings.Now.Server = t.Trim() == "" ? null : Server.Parse(t).ToString(); Settings.Now.Save();
            Apply(new DayState()); Home(); Open();
        }
    }
}
