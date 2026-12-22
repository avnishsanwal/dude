using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace DudeApp
{
    /// <summary>The icon beside the clock: today's status and running timer, with check-in, breaks and check-out.</summary>
    class Tray : IDisposable
    {
        readonly NotifyIcon icon = new NotifyIcon { Visible = true };
        public readonly ContextMenuStrip Menu = new ContextMenuStrip { ShowImageMargin = false, ShowCheckMargin = false, Font = new Font("Segoe UI", 9.5f) };
        readonly MainForm app;
        string shown = "", clicked;
        public string LastNote = "";

        public Tray(MainForm f)
        {
            app = f; icon.ContextMenuStrip = Menu;
            Menu.Opening += (s, e) => { Build(); e.Cancel = false; };
            icon.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) app.Open(); };
            icon.BalloonTipClicked += (s, e) => app.NoteClicked(clicked);
            Refresh();
        }
        public void Dispose() { icon.Visible = false; icon.Dispose(); Menu.Dispose(); }

        public void Note(string id, string title, string body)
        {
            clicked = id; LastNote = title;
            icon.ShowBalloonTip(8000, Cut(title, 63), string.IsNullOrWhiteSpace(body) ? " " : Cut(body, 250), ToolTipIcon.None);
        }
        static string Cut(string s, int n) => s.Length > n ? s.Substring(0, n - 1) + "…" : s;

        public void Refresh()
        {
            var f = app.State.Face; var key = f.look + f.text; if (key == shown) return;
            if (!shown.StartsWith(f.look)) { var old = icon.Icon; icon.Icon = Draw(f.look); if (old != null) { Native.DestroyIcon(old.Handle); old.Dispose(); } }
            shown = key; icon.Text = Cut(f.text, 63);
        }
        // the Grin with a status dot: indigo while a timer runs, green when checked in, amber on a break, hollow when not checked in
        static Icon Draw(string look)
        {
            using (var b = new Bitmap(32, 32)) using (var g = Graphics.FromImage(b)) using (var dude = MainForm.LoadIcon(32)) using (var img = dude.ToBitmap())
            {
                g.SmoothingMode = SmoothingMode.AntiAlias; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.DrawImage(img, 0, 0, 32, 32);
                Color? c = look == "timer" ? Color.FromArgb(124, 133, 232) : look == "in" ? Color.FromArgb(48, 164, 108) : look == "break" ? Color.FromArgb(255, 178, 36) : look == "none" ? Color.FromArgb(160, 160, 168) : (Color?)null;
                if (c != null)
                {
                    g.CompositingMode = CompositingMode.SourceCopy; g.FillEllipse(Brushes.Transparent, 15, 15, 17, 17); g.CompositingMode = CompositingMode.SourceOver;
                    if (look == "none") using (var p = new Pen(c.Value, 3)) g.DrawEllipse(p, 19, 19, 10, 10); else using (var br = new SolidBrush(c.Value)) g.FillEllipse(br, 18, 18, 13, 13);
                }
                return Icon.FromHandle(b.GetHicon());
            }
        }

        public void Build()
        {
            var s = app.State; Menu.Items.Clear();
            if (app.Found != null) { var i = app.Found; Add(Menu.Items, "Update to Dude " + i.version, () => app.Update(i)).Font = new Font(Menu.Font, FontStyle.Bold); Line(); }
            Menu.Items.Add(new ToolStripMenuItem(s.On && s.St == "in" ? $"Working: {DayState.Long(s.WorkedMs)} today" : s.Face.text) { Enabled = false });
            if (s.On)
            {
                foreach (var t in s.Timers) Add(Menu.Items, $"▶  {t.Id}  {Cut(t.Title ?? "", 42)}  ·  {DayState.Long(DayState.Ago(t.Start))}", () => { app.Open(); app.Call("DudeApp.open(id)", ("id", t.Id)); });
                Line();
                if (s.St == "none") Add(Menu.Items, "Check in", () => app.Do("checkin"));
                else if (s.St == "break") { Add(Menu.Items, "Resume work", () => app.Do("resume")); Add(Menu.Items, "Check out", () => app.Do("checkout")); }
                else if (s.St == "in")
                {
                    if (s.Kinds.Count > 0)
                    {
                        var b = new ToolStripMenuItem("Take a break"); ((ToolStripDropDownMenu)b.DropDown).ShowImageMargin = false;
                        foreach (var k in s.Kinds) Add(b.DropDownItems, k.Minutes > 0 ? $"{k.Name}  ·  {k.Minutes} min" : k.Name, () => app.Do("brk", k.Key));
                        Menu.Items.Add(b);
                    }
                    else Menu.Items.Add(new ToolStripMenuItem("Break time used for today") { Enabled = false });
                    Add(Menu.Items, "Check out", () => app.Do("checkout"));
                }
                if (s.St != "out" && s.St != "leave") Line();
                Add(Menu.Items, "New task…", app.NewTask).ShortcutKeyDisplayString = "Ctrl+Alt+N";
            }
            Add(Menu.Items, s.Unread > 0 ? $"Open Dude ({s.Unread} unread)" : "Open Dude", app.Open);
            Line();
            var o = new ToolStripMenuItem("Settings");
            var login = Add(o.DropDownItems, "Start with Windows", () => Settings.AtLogin = !Settings.AtLogin); login.Checked = Settings.AtLogin;
            Add(o.DropDownItems, "Server address…", app.ChangeServer);
            Add(o.DropDownItems, "Check for updates…", app.CheckForUpdates);
            Add(o.DropDownItems, "Reload Dude", app.Home);
            o.DropDownItems.Add(new ToolStripMenuItem("Version " + Updater.Current) { Enabled = false });
            Menu.Items.Add(o);
            Add(Menu.Items, "Quit Dude", app.Quit);
        }
        static ToolStripMenuItem Add(ToolStripItemCollection m, string text, Action go) { var i = new ToolStripMenuItem(text.Replace("&", "&&")); i.Click += (s, e) => go(); m.Add(i); return i; }
        void Line() { if (Menu.Items.Count > 0 && !(Menu.Items[Menu.Items.Count - 1] is ToolStripSeparator)) Menu.Items.Add(new ToolStripSeparator()); }
    }
}
