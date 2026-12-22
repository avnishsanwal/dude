#if TESTHOOKS
using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace DudeApp
{
    /// <summary>Only in test builds: takes commands on standard input so the app can be checked by a script.</summary>
    static class TestHooks
    {
        static StreamWriter o;
        static void Say(string s) { o.WriteLine(s.Replace("\r", " ").Replace("\n", " ")); o.Flush(); }
        /// <summary>The test plays the browser's part, so nothing opens on the test computer.</summary>
        public static bool Outside(string u) { if (Environment.GetEnvironmentVariable("DUDE_NOBROWSER") == null) return false; Say("outside " + u); return true; }
        public static void Start(MainForm a)
        {
            o = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            var r = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            new Thread(() => { string l; while ((l = r.ReadLine()) != null) { var x = l; try { a.BeginInvoke(new Action(() => Run(x, a))); } catch (InvalidOperationException) { return; } } }) { IsBackground = true }.Start();
            Say("ready");
        }
        static string Flat(ToolStripItemCollection m) => string.Join(" / ", m.Cast<ToolStripItem>().Select(i => i is ToolStripSeparator ? "|" : i.Text + (i is ToolStripMenuItem x && x.HasDropDownItems ? "[" + Flat(x.DropDownItems) + "]" : "")));
        static ToolStripItem Find(ToolStripItemCollection m, string t) => m.Cast<ToolStripItem>().Select(i => i.Text.StartsWith(t) && !(i as ToolStripMenuItem)?.HasDropDownItems == true ? i : i is ToolStripMenuItem x ? Find(x.DropDownItems, t) : null).FirstOrDefault(i => i != null);
        static Ask Dialog => Application.OpenForms.OfType<Ask>().FirstOrDefault();
        static Button Btn(Control c, string t) => c.Controls.Cast<Control>().Select(x => x is Button b && b.Text == t ? b : Btn(x, t)).FirstOrDefault(b => b != null);
        static async void Run(string line, MainForm a)
        {
            var p = line.Split(new[] { ' ' }, 2); var arg = p.Length > 1 ? p[1] : "";
            try
            {
                switch (p[0])
                {
                    case "js": Say("js " + (await a.Js(arg) ?? "null")); break;
                    case "bar": Say("bar " + a.State.Face.look + " " + a.State.Face.text); break;
                    case "menu": a.Tray.Build(); Say("menu " + Flat(a.Tray.Menu.Items)); break;
                    case "pick": a.Tray.Build(); var i = Find(a.Tray.Menu.Items, arg); Say(i == null ? "pick MISSING" : "pick ok"); i?.PerformClick(); break;
                    case "openmenu": a.Tray.Menu.Show(Screen.PrimaryScreen.WorkingArea.Right - 330, Screen.PrimaryScreen.WorkingArea.Bottom - 330); Say("openmenu ok"); break;
                    case "closemenu": a.Tray.Menu.Close(); Say("closemenu ok"); break;
                    case "note": Say("note " + a.Tray.LastNote); break;
                    case "suspend": case "resume": // the same message Windows sends
                        SendMessage(a.Handle, Native.WM_POWERBROADCAST, (IntPtr)(p[0] == "suspend" ? Native.PBT_APMSUSPEND : Native.PBT_APMRESUMESUSPEND), IntPtr.Zero); Say(p[0] + " ok"); break;
                    case "close": a.Close(); Say("close visible=" + a.Visible); break;
                    case "show": a.Open(); Say("show visible=" + a.Visible); break;
                    case "visible": Say("visible " + a.Visible); break;
                    case "version": Say("version " + Updater.Current); break;
                    case "check": try { Say("check " + ((await Updater.Check())?.version ?? "newest")); } catch (Problem e) { Say("check ERR " + e.Message); } break;
                    case "install": try { var f = await Updater.Check(); if (f == null) Say("install none"); else { await Updater.Install(f); Say("install ok"); } } catch (Problem e) { Say("install ERR " + e.Message); } break;
                    case "dialog": Say("dialog " + (Dialog?.Body ?? "none")); break;
                    case "press": var b = Dialog == null ? null : Btn(Dialog, arg); Say(b == null ? "press MISSING" : "press ok"); b?.PerformClick(); break;
                    case "login": Say("login " + Settings.AtLogin); break;
                    case "snap": using (var f = File.Create(arg)) await a.Web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, f); Say("snap ok"); break;
                    case "screen": var r = Screen.PrimaryScreen.Bounds; using (var bmp = new Bitmap(r.Width, r.Height)) { using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(r.Location, Point.Empty, r.Size); bmp.Save(arg, System.Drawing.Imaging.ImageFormat.Png); } Say("screen ok"); break;
                    case "exit": Environment.Exit(0); break;
                    default: Say("?"); break;
                }
            }
            catch (Exception e) { Say(p[0] + " ERR " + e.GetType().Name + " " + e.Message); }
        }
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
    }
}
#endif
