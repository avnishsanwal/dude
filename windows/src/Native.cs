using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace DudeApp
{
    static class Native
    {
        public const int WM_HOTKEY = 0x312, WM_POWERBROADCAST = 0x218, PBT_APMSUSPEND = 4, PBT_APMRESUMESUSPEND = 7, PBT_APMRESUMEAUTOMATIC = 0x12;
        [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint key);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int pid);
        [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr h);
        [DllImport("user32.dll")] public static extern IntPtr RegisterSuspendResumeNotification(IntPtr h, int flags);
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int v, int size);

        public static bool Dark
        {
            get { using (var k = Registry.CurrentUser.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize")) return (k?.GetValue("AppsUseLightTheme") as int?) == 0; }
        }
        public static void MatchTitleBar(Form f) { int on = Dark ? 1 : 0; try { DwmSetWindowAttribute(f.Handle, 20, ref on, 4); } catch (DllNotFoundException) { } }

        [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint size; public uint time; }
        [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO i);
        /// <summary>Milliseconds since the person last touched the mouse or keyboard.</summary>
        public static uint IdleMs() { var i = new LASTINPUTINFO { size = 8 }; return GetLastInputInfo(ref i) ? unchecked((uint)Environment.TickCount - i.time) : uint.MaxValue; }

        // the small count on the taskbar button
        [ComImport, Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ITaskbarList3
        {
            void HrInit(); void AddTab(IntPtr h); void DeleteTab(IntPtr h); void ActivateTab(IntPtr h); void SetActiveAlt(IntPtr h);
            void MarkFullscreenWindow(IntPtr h, [MarshalAs(UnmanagedType.Bool)] bool f);
            void SetProgressValue(IntPtr h, ulong a, ulong b); void SetProgressState(IntPtr h, int s);
            void RegisterTab(IntPtr a, IntPtr b); void UnregisterTab(IntPtr a); void SetTabOrder(IntPtr a, IntPtr b); void SetTabActive(IntPtr a, IntPtr b, uint c);
            void ThumbBarAddButtons(IntPtr h, uint n, IntPtr b); void ThumbBarUpdateButtons(IntPtr h, uint n, IntPtr b); void ThumbBarSetImageList(IntPtr h, IntPtr l);
            void SetOverlayIcon(IntPtr h, IntPtr icon, [MarshalAs(UnmanagedType.LPWStr)] string text);
        }
        [ComImport, Guid("56fdf344-fd6d-11d0-958a-006097c9a090"), ClassInterface(ClassInterfaceType.None)] class TaskbarList { }
        static ITaskbarList3 bar;
        public static void Badge(IntPtr h, int n)
        {
            IntPtr icon = IntPtr.Zero;
            try
            {
                if (bar == null) { bar = (ITaskbarList3)new TaskbarList(); bar.HrInit(); }
                if (n > 0)
                    using (var b = new Bitmap(32, 32)) using (var g = Graphics.FromImage(b)) using (var f = new Font("Segoe UI", n > 9 ? 14 : 18, FontStyle.Bold, GraphicsUnit.Pixel))
                    using (var red = new SolidBrush(Color.FromArgb(229, 72, 77))) using (var mid = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                    {
                        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
                        g.FillEllipse(red, 1, 1, 30, 30); g.DrawString(n > 9 ? "9+" : n.ToString(), f, Brushes.White, new RectangleF(0, 1, 32, 32), mid);
                        icon = b.GetHicon();
                    }
                bar.SetOverlayIcon(h, icon, n > 0 ? n + " unread" : "");
            }
            catch (Exception e) when (e is COMException || e is InvalidCastException) { } // no taskbar right now
            finally { if (icon != IntPtr.Zero) DestroyIcon(icon); }
        }
    }
}
