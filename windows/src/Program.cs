using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace DudeApp
{
    static class Program
    {
#if TESTHOOKS
        public const string Id = "DudeTest"; // test builds never touch the real app's data or running copy
#else
        public const string Id = "Dude";
#endif
        public const string Scheme = "dude-mac"; // the address the server sends app sign-ins back to
        static readonly string PipeName = Id + "-" + Process.GetCurrentProcess().SessionId;

        [STAThread]
        static void Main(string[] args)
        {
            using (var one = new Mutex(true, "Local\\" + Id + "-Running", out bool first)) // the installer waits for this too
            {
                if (!first && args.Contains("--restart")) try { first = one.WaitOne(10000); } catch (AbandonedMutexException) { first = true; }
                if (!first) { Send(args.FirstOrDefault(a => a.StartsWith(Scheme + ":")) ?? "show"); return; }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                RegisterScheme();
                var form = new MainForm(args.Contains("--background"));
                form.HandleCreated += (s, e) => { if (listener == null) Listen(form); };
                Application.Run(form);
                GC.KeepAlive(one);
            }
        }

        // a second start (or the browser finishing Google sign-in) passes its message to the running copy
        static void Send(string text)
        {
            try
            {
                foreach (var p in Process.GetProcessesByName(Process.GetCurrentProcess().ProcessName)) Native.AllowSetForegroundWindow(p.Id);
                using (var c = new NamedPipeClientStream(".", PipeName, PipeDirection.Out)) { c.Connect(3000); using (var w = new StreamWriter(c)) w.WriteLine(text); }
            }
            catch (Exception e) when (e is IOException || e is TimeoutException || e is UnauthorizedAccessException) { }
        }
        static Thread listener;
        static void Listen(MainForm form)
        {
            listener = new Thread(() =>
            {
                while (true)
                {
                    try
                    {
                        using (var s = new NamedPipeServerStream(PipeName, PipeDirection.In, 1))
                        {
                            s.WaitForConnection();
                            using (var r = new StreamReader(s)) { var t = r.ReadLine(); if (t != null && t.Length < 4096) form.BeginInvoke(new Action(() => form.Incoming(t))); }
                        }
                    }
                    catch (IOException) { Thread.Sleep(200); }
                    catch (InvalidOperationException) { return; } // the window is gone: quitting
                }
            }) { IsBackground = true };
            listener.Start();
        }

        static void RegisterScheme()
        {
            try
            {
                using (var k = Registry.CurrentUser.CreateSubKey("Software\\Classes\\" + Scheme))
                {
                    k.SetValue("", "URL:Dude sign-in"); k.SetValue("URL Protocol", "");
                    using (var c = k.CreateSubKey("shell\\open\\command")) c.SetValue("", "\"" + Application.ExecutablePath + "\" \"%1\"");
                }
            }
            catch (UnauthorizedAccessException) { }
        }
    }
}
