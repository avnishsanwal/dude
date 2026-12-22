using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace DudeApp
{
    class UpdateInfo { public string version { get; set; } public string sha256 { get; set; } public string sig { get; set; } public string notes { get; set; } }
    class Problem : Exception { public Problem(string t) : base(t) { } }

    /// <summary>One-click updates from Dude's GitHub releases. Each release carries update-windows.json, signed with a key only the
    /// maintainers hold. The app runs an installer only if that signature is right, the file matches it and the version is newer.</summary>
    static class Updater
    {
        // the public half of the update key; the private half never leaves the maintainer's computer (see windows/sign-update.swift)
        const string PublicKey = "OilgEQeF0UbB7+6RQgwvNzdbuTmn1AVc0y7mZQGVPG1ZzyDevIru3AM22VlRvQzLw56U2/rzhUGNPBrJEWSaYg==";
        const string Repo = "https://github.com/avnishsanwal/dude/releases";
        public static readonly string Current = Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>().InformationalVersion;

#if TESTHOOKS
        static readonly string TestFeed = Environment.GetEnvironmentVariable("DUDE_FEED"), Key = Environment.GetEnvironmentVariable("DUDE_PUBKEY") ?? PublicKey;
#else
        const string TestFeed = null, Key = PublicKey;
#endif
        static string Feed => (TestFeed ?? Repo + "/latest/download") + "/update-windows.json";
        static string Setup(string v) => (TestFeed ?? Repo + "/download/v" + v) + "/Dude-Setup.exe";

        public static bool Newer(string a, string b) => new Version(a) > new Version(b);
        static bool Trusted(UpdateInfo i)
        {
            if (i?.version == null || i.sha256 == null || i.sig == null || !Regex.IsMatch(i.version, @"^\d{1,5}\.\d{1,5}\.\d{1,5}\z")) return false;
            try
            {
                var k = Convert.FromBase64String(Key); if (k.Length != 64) return false;
                using (var e = ECDsa.Create(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = new ECPoint { X = k.Take(32).ToArray(), Y = k.Skip(32).ToArray() } }))
                    return e.VerifyData(Encoding.UTF8.GetBytes($"dude-windows\n{i.version}\n{i.sha256}\n{i.notes ?? ""}"), Convert.FromBase64String(i.sig), HashAlgorithmName.SHA256);
            }
            catch (Exception e) when (e is FormatException || e is CryptographicException) { return false; }
        }
        static async Task<byte[]> Get(string url)
        {
            using (var c = new HttpClient { Timeout = TimeSpan.FromMinutes(3) })
            {
                c.DefaultRequestHeaders.CacheControl = new CacheControlHeaderValue { NoCache = true };
                c.DefaultRequestHeaders.UserAgent.ParseAdd("DudeWindows/" + Current);
                try { using (var r = await c.GetAsync(url)) { if (!r.IsSuccessStatusCode) throw new Problem("The update isn’t available right now. Try again later."); return await r.Content.ReadAsByteArrayAsync(); } }
                catch (Exception e) when (e is HttpRequestException || e is TaskCanceledException) { throw new Problem("Check your internet connection and try again."); }
            }
        }

        /// <summary>Looks for a newer version. null means this one is the newest.</summary>
        public static async Task<UpdateInfo> Check()
        {
            UpdateInfo i;
            try { i = new JavaScriptSerializer().Deserialize<UpdateInfo>(Encoding.UTF8.GetString(await Get(Feed))); }
            catch (Exception e) when (e is ArgumentException || e is InvalidOperationException) { throw new Problem("The update couldn’t be verified, so it wasn’t used."); }
            if (!Trusted(i)) throw new Problem("The update couldn’t be verified, so it wasn’t used.");
            return Newer(i.version, Current) ? i : null;
        }

        /// <summary>Downloads and checks the installer, then starts it. The caller quits; the installer waits for that and opens the new version.</summary>
        public static async Task Install(UpdateInfo i)
        {
            var exe = await Get(Setup(i.version));
            string hash; using (var h = SHA256.Create()) hash = string.Concat(h.ComputeHash(exe).Select(b => b.ToString("x2")));
            if (!Trusted(i) || hash != i.sha256) throw new Problem("The download didn’t match the update, so nothing was changed. Try again.");
            var dir = Path.Combine(Settings.Dir, "update"); Directory.CreateDirectory(dir);
            var path = Path.Combine(dir, "Dude-Setup-" + i.version + ".exe");
            File.WriteAllBytes(path, exe);
            Process.Start(new ProcessStartInfo(path, "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /UPDATE=1") { UseShellExecute = false });
        }
        /// <summary>Removes installers left by earlier updates.</summary>
        public static void CleanUp() { try { var d = Path.Combine(Settings.Dir, "update"); if (Directory.Exists(d)) Directory.Delete(d, true); } catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { } }
    }
}
