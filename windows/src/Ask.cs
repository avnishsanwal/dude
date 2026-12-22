using System.Drawing;
using System.Windows.Forms;

namespace DudeApp
{
    /// <summary>A small question or message window. Show returns true when the main button was pressed.</summary>
    class Ask : Form
    {
        public readonly TextBox Field;
        public string Body;
        Ask(string title, string text, string yes, string no, string field)
        {
            Text = "Dude"; Body = title + " " + text;
            AutoScaleMode = AutoScaleMode.Dpi; AutoScaleDimensions = new SizeF(96, 96);
            Font = new Font("Segoe UI", 9.5f); FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false; ShowIcon = false; ShowInTaskbar = false;
            AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink; TopMost = true;
            bool dark = Native.Dark; BackColor = dark ? Color.FromArgb(24, 24, 27) : Color.White; ForeColor = dark ? Color.White : Color.FromArgb(17, 17, 19);
            var box = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(20, 18, 20, 14) };
            box.Controls.Add(new Label { Text = title, Font = new Font("Segoe UI Semibold", 12.5f), AutoSize = true, MaximumSize = new Size(400, 0), Margin = new Padding(0, 0, 0, 6) });
            box.Controls.Add(new Label { Text = text, AutoSize = true, MaximumSize = new Size(400, 0), MinimumSize = new Size(400, 0), Margin = new Padding(0, 0, 0, 12) });
            if (field != null) { Field = new TextBox { Text = field, Width = 400, Margin = new Padding(0, 0, 0, 12) }; box.Controls.Add(Field); }
            var row = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, Width = 400, Height = 38, Margin = new Padding(0) };
            var ok = Button(yes, true, dark); ok.DialogResult = DialogResult.OK; row.Controls.Add(ok); AcceptButton = ok;
            if (no != null) { var c = Button(no, false, dark); c.DialogResult = DialogResult.Cancel; row.Controls.Add(c); CancelButton = c; }
            box.Controls.Add(row); Controls.Add(box);
            HandleCreated += (s, e) => Native.MatchTitleBar(this);
        }
        static Button Button(string t, bool main, bool dark)
        {
            var b = new Button { Text = t, AutoSize = true, MinimumSize = new Size(90, 32), FlatStyle = FlatStyle.Flat, Margin = new Padding(8, 2, 0, 0) };
            b.BackColor = main ? Color.FromArgb(94, 106, 210) : dark ? Color.FromArgb(39, 39, 42) : Color.FromArgb(244, 244, 245);
            b.ForeColor = main || dark ? Color.White : Color.FromArgb(17, 17, 19); b.FlatAppearance.BorderSize = 0;
            return b;
        }
        static Ask Make(Form owner, string title, string text, string yes, string no, string field)
        {
            bool over = owner != null && owner.Visible && owner.WindowState != FormWindowState.Minimized;
            return new Ask(title, text, yes, no, field) { StartPosition = over ? FormStartPosition.CenterParent : FormStartPosition.CenterScreen };
        }
        public static bool Show(Form owner, string title, string text, string yes = "OK", string no = null) { using (var a = Make(owner, title, text, yes, no, null)) return a.ShowDialog(owner != null && owner.Visible ? owner : null) == DialogResult.OK; }
        public static string Input(Form owner, string title, string text, string value) { using (var a = Make(owner, title, text, "Save", "Cancel", value ?? "")) return a.ShowDialog(owner != null && owner.Visible ? owner : null) == DialogResult.OK ? a.Field.Text : null; }
    }
}
