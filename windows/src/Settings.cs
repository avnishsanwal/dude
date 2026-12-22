using System;
using System.Collections.Generic;
using System.IO;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace DudeApp
{
    /// <summary>The few things kept on this computer: window size, server address and whether the tray tip was shown.</summary>
    class Settings
    {
        public string Server; public int X, Y, W, H; public bool Max, TrayTip;
        public static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Program.Id == "Dude" ? "Dude" : "DudeTest");
        static readonly string FilePath = Path.Combine(Dir, "settings.json");
        public static readonly Settings Now = Load();
        static Settings Load()
        {
            try { return new JavaScriptSerializer().Deserialize<Settings>(File.ReadAllText(FilePath)) ?? new Settings(); }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException || e is ArgumentException || e is InvalidOperationException) { return new Settings(); }
        }
        public void Save()
        {
            try { Directory.CreateDirectory(Dir); File.WriteAllText(FilePath, new JavaScriptSerializer().Serialize(this)); }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { }
        }

        const string RunKey = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        public static bool AtLogin
        {
            get { using (var k = Registry.CurrentUser.OpenSubKey(RunKey)) return k?.GetValue(Program.Id) != null; }
            set
            {
                using (var k = Registry.CurrentUser.CreateSubKey(RunKey))
                    if (value) k.SetValue(Program.Id, "\"" + Application.ExecutablePath + "\" --background"); else k.DeleteValue(Program.Id, false);
            }
        }
    }

    /// <summary>The Dude server this app opens. People who host Dude themselves can change it from the tray menu.</summary>
    static class Server
    {
        public static readonly Uri Standard = new Uri("https://project.dudehub.in/");
        public static Uri Url => Parse(Environment.GetEnvironmentVariable("DUDE_URL")) ?? Parse(Settings.Now.Server) ?? Standard;
        /// <summary>Accepts "dude.example.com" or a full address. Only https, except on this computer.</summary>
        public static Uri Parse(string s)
        {
            s = (s ?? "").Trim(); if (s == "") return null;
            if (!s.Contains("://")) s = "https://" + s;
            if (!Uri.TryCreate(s, UriKind.Absolute, out var u) || u.Host == "") return null;
            if (u.Scheme != "https" && !(u.Scheme == "http" && (u.Host == "localhost" || u.Host == "127.0.0.1"))) return null;
            return new Uri(u.GetLeftPart(UriPartial.Authority) + "/");
        }
        public static bool Owns(string s) => Uri.TryCreate(s, UriKind.Absolute, out var u) && Uri.Compare(u, Url, UriComponents.SchemeAndServer, UriFormat.Unescaped, StringComparison.OrdinalIgnoreCase) == 0;
    }

    /// <summary>What the page says about today. It sends this whenever something changes; the app counts the time in between.</summary>
    class DayState
    {
        public class Timer { public string Id, Title; public double Start; }
        public class Kind { public string Key, Name; public int Minutes; }
        public bool On; public string St = "", BreakName; public double Worked, Since, BreakStart; public int Unread;
        public List<Kind> Kinds = new List<Kind>(); public List<Timer> Timers = new List<Timer>();

        static double N(object o) => o == null ? 0 : Convert.ToDouble(o);
        static Dictionary<string, object> D(object o) => o as Dictionary<string, object>;
        static object G(Dictionary<string, object> d, string k) => d != null && d.TryGetValue(k, out var v) ? v : null;
        public static DayState From(object o)
        {
            var d = D(o); var s = new DayState { On = G(d, "on") as bool? == true }; if (!s.On) return s;
            s.St = G(d, "st") as string ?? ""; s.Worked = N(G(d, "worked")); s.Since = N(G(d, "since")); s.Unread = (int)N(G(d, "unread"));
            var b = D(G(d, "brk")); if (b != null) { s.BreakName = G(b, "name") as string ?? "Break"; s.BreakStart = N(G(b, "start")); }
            foreach (var x in G(d, "brks") as object[] ?? new object[0]) s.Kinds.Add(new Kind { Key = G(D(x), "k") as string, Name = G(D(x), "n") as string, Minutes = (int)N(G(D(x), "mn")) });
            foreach (var x in G(d, "tm") as object[] ?? new object[0]) s.Timers.Add(new Timer { Id = G(D(x), "id") as string, Title = G(D(x), "title") as string, Start = N(G(D(x), "start")) });
            return s;
        }
        public static double NowMs => (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds;
        public static double Ago(double t) => Math.Max(0, NowMs - t);
        public double WorkedMs => Since > 0 ? Ago(Since) : Worked;
        public static string Long(double ms) { int m = (int)(ms / 60000); return m >= 60 ? $"{m / 60}h {m % 60}m" : $"{m}m"; }

        /// <summary>The tray icon's look, and what it says when you point at it.</summary>
        public (string look, string text) Face
        {
            get
            {
                if (!On) return ("off", "Dude: not signed in");
                if (BreakName != null) return ("break", $"{BreakName}: {Long(Ago(BreakStart))}");
                if (St == "in" && Timers.Count > 0) return ("timer", $"{Long(Ago(Timers[0].Start))} · {Timers[0].Id} {Timers[0].Title}");
                switch (St)
                {
                    case "in": return ("in", $"Checked in: {Long(WorkedMs)} worked");
                    case "out": return ("out", $"Checked out: {Long(WorkedMs)} worked");
                    case "leave": return ("out", "On leave today");
                    default: return ("none", "Not checked in yet");
                }
            }
        }
    }
}
