using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace PcOperatorTray
{
    internal static class NativeMethods
    {
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool DestroyIcon(IntPtr hIcon);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        public const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        public const int DWMWA_BORDER_COLOR = 34;
        public const int DWMWCP_ROUND = 2;

        public const int SW_RESTORE = 9;
        public const int SW_SHOW = 5;

        public static void ApplyWin11FluentMenuStyle(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return;
            try
            {
                int dark = 1;
                DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, Marshal.SizeOf(typeof(int)));
                int round = DWMWCP_ROUND;
                DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref round, Marshal.SizeOf(typeof(int)));
                // Warm subtle border #383532 in COLORREF (0x00BBGGRR)
                int borderColor = (0x32 << 16) | (0x35 << 8) | 0x38;
                DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, ref borderColor, Marshal.SizeOf(typeof(int)));
            }
            catch
            {
                // Older Windows versions ignore DWM attributes gracefully.
            }
        }
    }

    internal sealed class FluentDarkColorTable : ProfessionalColorTable
    {
        public static readonly Color Bg = Color.FromArgb(37, 35, 33);           // #252321 (--card)
        public static readonly Color Border = Color.FromArgb(56, 53, 50);       // #383532
        public static readonly Color Hover = Color.FromArgb(52, 49, 46);        // #34312e
        public static readonly Color HoverDanger = Color.FromArgb(68, 39, 38);  // #442726 (--err-bg)
        public static readonly Color Separator = Color.FromArgb(54, 50, 47);    // #36322f
        public static readonly Color FgPrimary = Color.FromArgb(237, 234, 230); // #edeae6 (--fg)
        public static readonly Color FgSecondary = Color.FromArgb(168, 162, 156);// #a8a29c (--fg-2)
        public static readonly Color FgMuted = Color.FromArgb(128, 122, 117);   // #807a75
        public static readonly Color AccentWarm = Color.FromArgb(201, 138, 98); // #c98a62 (--accent)
        public static readonly Color StatusGreen = Color.FromArgb(108, 203, 95);// #6ccb5f (--ok)
        public static readonly Color StatusAmber = Color.FromArgb(232, 168, 85);// #e8a855
        public static readonly Color StatusRed = Color.FromArgb(255, 153, 164); // #ff99a4 (--err-fg)

        public override Color MenuBorder { get { return Bg; } }
        public override Color MenuItemBorder { get { return Color.Transparent; } }
        public override Color MenuItemSelected { get { return Hover; } }
        public override Color MenuStripGradientBegin { get { return Bg; } }
        public override Color MenuStripGradientEnd { get { return Bg; } }
        public override Color ToolStripDropDownBackground { get { return Bg; } }
        public override Color ImageMarginGradientBegin { get { return Bg; } }
        public override Color ImageMarginGradientMiddle { get { return Bg; } }
        public override Color ImageMarginGradientEnd { get { return Bg; } }
        public override Color SeparatorDark { get { return Separator; } }
        public override Color SeparatorLight { get { return Separator; } }
    }

    internal sealed class FluentDarkMenuRenderer : ToolStripProfessionalRenderer
    {
        public string HeaderTitle = "PC Operator";
        public string HeaderSubtitle = "Iniciando...";
        public Color StatusDotColor = FluentDarkColorTable.StatusAmber;
        public bool TunnelIsStopped = false;

        private readonly Font _titleFont;
        private readonly Font _subFont;

        public FluentDarkMenuRenderer() : base(new FluentDarkColorTable())
        {
            this.RoundedEdges = false;
            _titleFont = CreateUiFont(9.5f, FontStyle.Bold);
            _subFont = CreateUiFont(8.25f, FontStyle.Regular);
        }

        public static Font CreateUiFont(float size, FontStyle style)
        {
            try
            {
                Font f = new Font("Segoe UI Variable Text", size, style);
                if (string.Equals(f.Name, "Segoe UI Variable Text", StringComparison.OrdinalIgnoreCase))
                {
                    return f;
                }
                f.Dispose();
            }
            catch
            {
                // Fallback to Segoe UI
            }
            return new Font("Segoe UI", size, style);
        }

        private static GraphicsPath CreatePillPath(RectangleF rect, float radius)
        {
            GraphicsPath path = new GraphicsPath();
            float d = radius * 2.0f;
            path.AddArc(rect.X, rect.Y, d, d, 180, 90);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e)
        {
            using (SolidBrush bg = new SolidBrush(FluentDarkColorTable.Bg))
            {
                e.Graphics.FillRectangle(bg, e.AffectedBounds);
            }
        }

        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
        {
            using (Pen p = new Pen(FluentDarkColorTable.Border, 1.0f))
            {
                Rectangle r = new Rectangle(0, 0, e.AffectedBounds.Width - 1, e.AffectedBounds.Height - 1);
                e.Graphics.DrawRectangle(p, r);
            }
        }

        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
        {
            string tag = e.Item.Tag as string;
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;

            if (tag == "header")
            {
                RenderHeaderCard(g, e.Item.Bounds.Size);
                return;
            }

            if (e.Item.Selected && e.Item.Enabled)
            {
                RectangleF pill = new RectangleF(6f, 2f, e.Item.Width - 12f, e.Item.Height - 4f);
                Color fill = tag == "danger" ? FluentDarkColorTable.HoverDanger : FluentDarkColorTable.Hover;
                using (GraphicsPath path = CreatePillPath(pill, 5f))
                using (SolidBrush brush = new SolidBrush(fill))
                {
                    g.FillPath(brush, path);
                }
            }

            Color iconColor;
            if (!e.Item.Enabled)
            {
                iconColor = FluentDarkColorTable.FgMuted;
            }
            else if (tag == "danger")
            {
                iconColor = FluentDarkColorTable.StatusRed;
            }
            else if (tag == "open")
            {
                iconColor = FluentDarkColorTable.AccentWarm;
            }
            else if (e.Item.Selected)
            {
                iconColor = FluentDarkColorTable.FgPrimary;
            }
            else
            {
                iconColor = FluentDarkColorTable.FgSecondary;
            }

            DrawItemGlyph(g, tag, 16f, (e.Item.Height - 14f) / 2f, iconColor);
        }

        private void RenderHeaderCard(Graphics g, Size size)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;

            // Brand MCP monogram on the left (matches /admin sidebar, zero glow/halo)
            float x0 = 14f;
            float y0 = 12f;
            float s = 20f / 32f;
            float frameW = 1.25f;
            float letterW = 1.35f;

            using (Pen framePen = new Pen(FluentDarkColorTable.FgPrimary, frameW))
            using (Pen letterPen = new Pen(FluentDarkColorTable.FgPrimary, letterW))
            using (Pen orangePen = new Pen(Color.FromArgb(249, 115, 22), letterW))
            using (Pen notchPen = new Pen(StatusDotColor, letterW))
            {
                framePen.StartCap = LineCap.Square; framePen.EndCap = LineCap.Square; framePen.LineJoin = LineJoin.Miter;
                letterPen.StartCap = LineCap.Square; letterPen.EndCap = LineCap.Square; letterPen.LineJoin = LineJoin.Miter;
                orangePen.StartCap = LineCap.Square; orangePen.EndCap = LineCap.Square; orangePen.LineJoin = LineJoin.Miter;
                notchPen.StartCap = LineCap.Square; notchPen.EndCap = LineCap.Square; notchPen.LineJoin = LineJoin.Miter;

                g.DrawLines(framePen, new PointF[] {
                    new PointF(x0 + 12.2f * s, y0 + 2.4f * s),
                    new PointF(x0 + 2.4f * s,  y0 + 2.4f * s),
                    new PointF(x0 + 2.4f * s,  y0 + 29.6f * s),
                    new PointF(x0 + 19.2f * s, y0 + 29.6f * s)
                });
                g.DrawLines(framePen, new PointF[] {
                    new PointF(x0 + 19.8f * s, y0 + 2.4f * s),
                    new PointF(x0 + 29.6f * s, y0 + 2.4f * s),
                    new PointF(x0 + 29.6f * s, y0 + 29.6f * s),
                    new PointF(x0 + 25.4f * s, y0 + 29.6f * s)
                });
                g.DrawLines(notchPen, new PointF[] {
                    new PointF(x0 + 13.4f * s, y0 + 2.4f * s),
                    new PointF(x0 + 16.0f * s, y0 + 5.8f * s),
                    new PointF(x0 + 18.6f * s, y0 + 2.4f * s)
                });
                g.DrawLines(letterPen, new PointF[] {
                    new PointF(x0 + 5.8f * s,  y0 + 22.8f * s),
                    new PointF(x0 + 5.8f * s,  y0 + 9.4f * s),
                    new PointF(x0 + 9.2f * s,  y0 + 16.6f * s),
                    new PointF(x0 + 12.6f * s, y0 + 9.4f * s),
                    new PointF(x0 + 12.6f * s, y0 + 22.8f * s)
                });
                g.DrawLines(orangePen, new PointF[] {
                    new PointF(x0 + 19.6f * s, y0 + 9.4f * s),
                    new PointF(x0 + 15.6f * s, y0 + 9.4f * s),
                    new PointF(x0 + 15.6f * s, y0 + 22.8f * s),
                    new PointF(x0 + 19.6f * s, y0 + 22.8f * s)
                });
                g.DrawLines(letterPen, new PointF[] {
                    new PointF(x0 + 22.4f * s, y0 + 29.6f * s),
                    new PointF(x0 + 22.4f * s, y0 + 9.4f * s),
                    new PointF(x0 + 26.4f * s, y0 + 9.4f * s),
                    new PointF(x0 + 26.4f * s, y0 + 16.2f * s),
                    new PointF(x0 + 22.4f * s, y0 + 16.2f * s)
                });
            }

            Rectangle titleRect = new Rectangle(42, 7, Math.Max(40, size.Width - 52), 18);
            TextRenderer.DrawText(
                g,
                HeaderTitle,
                _titleFont,
                titleRect,
                FluentDarkColorTable.FgPrimary,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix
            );

            // Crisp 5px status dot inline with subtitle (matches /admin card, no halo)
            using (SolidBrush dot = new SolidBrush(StatusDotColor))
            {
                g.FillEllipse(dot, 43f, 30.5f, 5f, 5f);
            }

            Rectangle subRect = new Rectangle(52, 25, Math.Max(40, size.Width - 62), 16);
            TextRenderer.DrawText(
                g,
                HeaderSubtitle,
                _subFont,
                subRect,
                FluentDarkColorTable.FgSecondary,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix
            );
        }

        private void DrawItemGlyph(Graphics g, string tag, float x, float y, Color color)
        {
            if (string.IsNullOrEmpty(tag)) return;
            using (Pen pen = new Pen(color, 1.35f))
            {
                pen.StartCap = LineCap.Round;
                pen.EndCap = LineCap.Round;
                pen.LineJoin = LineJoin.Round;

                if (tag == "open")
                {
                    using (GraphicsPath box = CreatePillPath(new RectangleF(x + 1f, y + 1.5f, 12f, 11f), 2f))
                    {
                        g.DrawPath(pen, box);
                    }
                    g.DrawLine(pen, x + 1.5f, y + 5f, x + 12.5f, y + 5f);
                }
                else if (tag == "copy-mcp")
                {
                    using (GraphicsPath front = CreatePillPath(new RectangleF(x + 4.5f, y + 4.5f, 8f, 8f), 1.5f))
                    {
                        g.DrawPath(pen, front);
                    }
                    g.DrawLine(pen, x + 2f, y + 9f, x + 2f, y + 3f);
                    g.DrawLine(pen, x + 2f, y + 3f, x + 8.5f, y + 3f);
                }
                else if (tag == "copy-gemini")
                {
                    PointF[] star = new PointF[]
                    {
                        new PointF(x + 7f, y + 1f),
                        new PointF(x + 8.8f, y + 5.2f),
                        new PointF(x + 13f, y + 7f),
                        new PointF(x + 8.8f, y + 8.8f),
                        new PointF(x + 7f, y + 13f),
                        new PointF(x + 5.2f, y + 8.8f),
                        new PointF(x + 1f, y + 7f),
                        new PointF(x + 5.2f, y + 5.2f)
                    };
                    g.DrawPolygon(pen, star);
                }
                else if (tag == "copy-pin")
                {
                    g.DrawEllipse(pen, x + 1.5f, y + 4f, 5.5f, 5.5f);
                    g.DrawLine(pen, x + 7f, y + 6.8f, x + 13f, y + 6.8f);
                    g.DrawLine(pen, x + 10.5f, y + 6.8f, x + 10.5f, y + 9.5f);
                    g.DrawLine(pen, x + 12.5f, y + 6.8f, x + 12.5f, y + 9f);
                }
                else if (tag == "restart")
                {
                    g.DrawArc(pen, x + 1.5f, y + 1.5f, 11f, 11f, -55, 295);
                    g.DrawLine(pen, x + 10.2f, y + 1.5f, x + 12.4f, y + 3.6f);
                    g.DrawLine(pen, x + 12.4f, y + 3.6f, x + 9.8f, y + 4.4f);
                }
                else if (tag == "toggle")
                {
                    if (TunnelIsStopped)
                    {
                        PointF[] tri = new PointF[]
                        {
                            new PointF(x + 3.5f, y + 2f),
                            new PointF(x + 11.5f, y + 7f),
                            new PointF(x + 3.5f, y + 12f)
                        };
                        g.DrawPolygon(pen, tri);
                    }
                    else
                    {
                        g.DrawLine(pen, x + 4.5f, y + 2.5f, x + 4.5f, y + 11.5f);
                        g.DrawLine(pen, x + 9.5f, y + 2.5f, x + 9.5f, y + 11.5f);
                    }
                }
                else if (tag == "danger")
                {
                    g.DrawArc(pen, x + 2f, y + 2.5f, 10f, 10f, -55, 290);
                    g.DrawLine(pen, x + 7f, y + 1.2f, x + 7f, y + 6.5f);
                }
            }
        }

        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
        {
            string tag = e.Item.Tag as string;
            if (e.Item is ToolStripSeparator || tag == "header")
            {
                return;
            }

            Color textColor;
            if (!e.Item.Enabled)
            {
                textColor = FluentDarkColorTable.FgMuted;
            }
            else if (tag == "danger")
            {
                textColor = FluentDarkColorTable.StatusRed;
            }
            else if (e.Item.Selected)
            {
                textColor = Color.White;
            }
            else
            {
                textColor = FluentDarkColorTable.FgPrimary;
            }

            Rectangle textRect = new Rectangle(38, 0, Math.Max(40, e.Item.Width - 50), e.Item.Height);
            TextRenderer.DrawText(
                e.Graphics,
                e.Text,
                e.TextFont,
                textRect,
                textColor,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix
            );
        }

        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
        {
            int y = e.Item.Height / 2;
            using (Pen pen = new Pen(FluentDarkColorTable.Separator, 1.0f))
            {
                e.Graphics.DrawLine(pen, 12, y, e.Item.Width - 12, y);
            }
        }
    }

    internal sealed class TraySnapshot
    {
        public string Status = "starting";
        public string Mode = "tailscale";
        public string McpUrl = "";
        public string GeminiMcpUrl = "";
        public string AdminUrl = "";
        public string Pin = "";
        public int ActiveSessions = 0;
        public int RunningDaemons = 0;
        public string OperatorStatus = "standby";
        public string LastError = "";
        public bool Connected = false;
    }

    internal sealed class TrayApplicationContext : ApplicationContext
    {
        private readonly string _host;
        private readonly int _port;
        private readonly int _parentPid;
        private readonly string _token;
        private readonly NotifyIcon _notifyIcon;
        private readonly ContextMenuStrip _menu;
        private readonly FluentDarkMenuRenderer _menuRenderer;
        private readonly ToolStripMenuItem _headerItem;
        private readonly ToolStripMenuItem _openItem;
        private readonly ToolStripMenuItem _copyMcpItem;
        private readonly ToolStripMenuItem _copyGeminiItem;
        private readonly ToolStripMenuItem _copyPinItem;
        private readonly ToolStripMenuItem _restartTunnelItem;
        private readonly ToolStripMenuItem _toggleTunnelItem;
        private readonly ToolStripMenuItem _shutdownItem;
        private readonly System.Windows.Forms.Timer _pollTimer;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();

        private TraySnapshot _current = new TraySnapshot();
        private string _lastVisualKey = "";
        private IntPtr _currentHIcon = IntPtr.Zero;
        private int _polling = 0;
        private bool _exiting = false;

        public TrayApplicationContext(string host, int port, int parentPid, string token)
        {
            _host = host;
            _port = port;
            _parentPid = parentPid;
            _token = token;

            const int menuWidth = 274;
            _menuRenderer = new FluentDarkMenuRenderer();

            _menu = new ContextMenuStrip();
            _menu.Renderer = _menuRenderer;
            _menu.ShowImageMargin = false;
            _menu.ShowCheckMargin = false;
            _menu.DropShadowEnabled = true;
            _menu.AutoSize = true;
            _menu.Padding = new Padding(0, 6, 0, 6);
            _menu.BackColor = FluentDarkColorTable.Bg;
            _menu.ForeColor = FluentDarkColorTable.FgPrimary;
            _menu.Font = FluentDarkMenuRenderer.CreateUiFont(9.25f, FontStyle.Regular);
            _menu.HandleCreated += delegate { NativeMethods.ApplyWin11FluentMenuStyle(_menu.Handle); };
            _menu.Opening += delegate { NativeMethods.ApplyWin11FluentMenuStyle(_menu.Handle); };

            _headerItem = new ToolStripMenuItem("PC Operator MCP");
            _headerItem.Tag = "header";
            _headerItem.Enabled = false;
            _headerItem.AutoSize = false;
            _headerItem.Size = new Size(menuWidth, 46);

            _openItem = CreateMenuItem("Abrir Panel de Control", "open", menuWidth, true);
            _openItem.Click += delegate { OpenOrFocusPanel(); };

            _copyMcpItem = CreateMenuItem("Copiar URL MCP", "copy-mcp", menuWidth, false);
            _copyMcpItem.Click += delegate { CopyToClipboard(_current.McpUrl); };

            _copyGeminiItem = CreateMenuItem("Copiar URL Gemini (/mcp/gemini)", "copy-gemini", menuWidth, false);
            _copyGeminiItem.Click += delegate { CopyToClipboard(_current.GeminiMcpUrl); };

            _copyPinItem = CreateMenuItem("Copiar PIN OAuth", "copy-pin", menuWidth, false);
            _copyPinItem.Click += delegate { CopyToClipboard(_current.Pin); };

            _restartTunnelItem = CreateMenuItem("Reiniciar T\u00fanel", "restart", menuWidth, false);
            _restartTunnelItem.Click += delegate { TriggerTunnelAction("/internal/tray/tunnel/restart"); };

            _toggleTunnelItem = CreateMenuItem("Detener T\u00fanel", "toggle", menuWidth, false);
            _toggleTunnelItem.Click += delegate
            {
                string ep = string.Equals(_current.Status, "stopped", StringComparison.OrdinalIgnoreCase)
                    ? "/internal/tray/tunnel/start"
                    : "/internal/tray/tunnel/stop";
                TriggerTunnelAction(ep);
            };

            _shutdownItem = CreateMenuItem("Apagar Daemon y Salir", "danger", menuWidth, false);
            _shutdownItem.Click += delegate { ShutdownDaemonAndExit(); };

            _menu.Items.AddRange(new ToolStripItem[]
            {
                _headerItem,
                CreateSeparator(menuWidth),
                _openItem,
                CreateSeparator(menuWidth),
                _copyMcpItem,
                _copyGeminiItem,
                _copyPinItem,
                CreateSeparator(menuWidth),
                _restartTunnelItem,
                _toggleTunnelItem,
                CreateSeparator(menuWidth),
                _shutdownItem
            });

            _notifyIcon = new NotifyIcon();
            _notifyIcon.ContextMenuStrip = _menu;
            _notifyIcon.Text = "PC Operator MCP — Iniciando...";
            _notifyIcon.MouseClick += delegate(object sender, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left)
                {
                    OpenOrFocusPanel();
                }
            };
            _notifyIcon.DoubleClick += delegate { OpenOrFocusPanel(); };

            ApplySnapshot(_current);
            _notifyIcon.Visible = true;

            _pollTimer = new System.Windows.Forms.Timer();
            _pollTimer.Interval = 2000;
            _pollTimer.Tick += delegate { OnTick(); };
            _pollTimer.Start();

            OnTick();
        }

        private ToolStripMenuItem CreateMenuItem(string text, string tag, int width, bool bold)
        {
            ToolStripMenuItem item = new ToolStripMenuItem(text);
            item.Tag = tag;
            item.AutoSize = false;
            item.Size = new Size(width, 32);
            item.Font = bold
                ? FluentDarkMenuRenderer.CreateUiFont(9.25f, FontStyle.Bold)
                : _menu.Font;
            return item;
        }

        private static ToolStripSeparator CreateSeparator(int width)
        {
            ToolStripSeparator sep = new ToolStripSeparator();
            sep.AutoSize = false;
            sep.Size = new Size(width, 9);
            return sep;
        }

        private void OnTick()
        {
            if (_exiting) return;

            if (_parentPid > 0 && !IsProcessAlive(_parentPid))
            {
                CleanExit();
                return;
            }

            if (Interlocked.CompareExchange(ref _polling, 1, 0) != 0)
            {
                return;
            }

            ThreadPool.QueueUserWorkItem(delegate
            {
                TraySnapshot next = FetchSnapshot();
                try
                {
                    if (!_exiting)
                    {
                        _menu.BeginInvoke((MethodInvoker)delegate
                        {
                            if (!_exiting) ApplySnapshot(next);
                        });
                    }
                }
                catch
                {
                    // Ignore handle race during shutdown.
                }
                finally
                {
                    Interlocked.Exchange(ref _polling, 0);
                }
            });
        }

        private static bool IsProcessAlive(int pid)
        {
            try
            {
                using (Process p = Process.GetProcessById(pid))
                {
                    return !p.HasExited;
                }
            }
            catch
            {
                return false;
            }
        }

        private TraySnapshot FetchSnapshot()
        {
            TraySnapshot snap = new TraySnapshot();
            string url = string.Format("http://{0}:{1}/internal/tray/status", _host, _port);
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                if (!string.IsNullOrEmpty(_token))
                {
                    req.Headers["x-tray-token"] = _token;
                }
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                using (Stream stream = res.GetResponseStream())
                using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                {
                    string raw = reader.ReadToEnd();
                    Dictionary<string, object> obj = _json.Deserialize<Dictionary<string, object>>(raw);
                    if (obj != null)
                    {
                        snap.Connected = true;
                        snap.Status = GetStr(obj, "status", "stopped");
                        snap.Mode = GetStr(obj, "mode", "tailscale");
                        snap.McpUrl = GetStr(obj, "mcpUrl", "");
                        snap.GeminiMcpUrl = GetStr(obj, "geminiMcpUrl", "");
                        snap.AdminUrl = GetStr(obj, "adminUrl", string.Format("http://{0}:{1}/admin", _host, _port));
                        snap.Pin = GetStr(obj, "pin", "");
                        snap.OperatorStatus = GetStr(obj, "operatorStatus", "standby");
                        snap.LastError = GetStr(obj, "lastError", "");
                        snap.ActiveSessions = GetInt(obj, "activeSessions", 0);
                        snap.RunningDaemons = GetInt(obj, "runningDaemons", 0);
                    }
                }
            }
            catch
            {
                snap.Connected = false;
                snap.Status = "error";
                snap.AdminUrl = string.Format("http://{0}:{1}/admin", _host, _port);
            }
            return snap;
        }

        private static string GetStr(Dictionary<string, object> d, string key, string fallback)
        {
            object val;
            if (d.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToString(val);
            }
            return fallback;
        }

        private static int GetInt(Dictionary<string, object> d, string key, int fallback)
        {
            object val;
            if (d.TryGetValue(key, out val) && val != null)
            {
                int parsed;
                if (int.TryParse(Convert.ToString(val), out parsed)) return parsed;
            }
            return fallback;
        }

        private void ApplySnapshot(TraySnapshot s)
        {
            _current = s;

            string visualState = "amber";
            string statusLabel = "INICIANDO";
            if (!s.Connected)
            {
                visualState = "amber";
                statusLabel = "CONECTANDO";
            }
            else if (string.Equals(s.Status, "running", StringComparison.OrdinalIgnoreCase))
            {
                visualState = string.Equals(s.Mode, "local", StringComparison.OrdinalIgnoreCase) ? "amber" : "green";
                statusLabel = string.Equals(s.Mode, "local", StringComparison.OrdinalIgnoreCase) ? "LOCAL" : "ACTIVO";
            }
            else if (string.Equals(s.Status, "error", StringComparison.OrdinalIgnoreCase))
            {
                visualState = "red";
                statusLabel = "ERROR";
            }
            else if (string.Equals(s.Status, "needs_action", StringComparison.OrdinalIgnoreCase))
            {
                visualState = "amber";
                statusLabel = "ACCIÓN";
            }
            else if (string.Equals(s.Status, "stopped", StringComparison.OrdinalIgnoreCase))
            {
                visualState = "amber";
                statusLabel = "SIN TÚNEL";
            }

            if (_lastVisualKey != visualState)
            {
                _lastVisualKey = visualState;
                UpdateTrayIcon(visualState);
            }

            string modeName = FormatMode(s.Mode);
            string niceStatus = statusLabel.Length > 1
                ? statusLabel.Substring(0, 1).ToUpperInvariant() + statusLabel.Substring(1).ToLowerInvariant()
                : statusLabel;
            string sessSuffix = s.ActiveSessions > 0
                ? string.Format(" \u00b7 {0} {1}", s.ActiveSessions, s.ActiveSessions == 1 ? "sesi\u00f3n" : "sesiones")
                : "";
            _menuRenderer.HeaderTitle = "PC Operator";
            _menuRenderer.HeaderSubtitle = string.Format("{0} \u00b7 {1}{2}", niceStatus, modeName, sessSuffix);
            _menuRenderer.StatusDotColor = visualState == "green"
                ? FluentDarkColorTable.StatusGreen
                : (visualState == "red" ? FluentDarkColorTable.StatusRed : FluentDarkColorTable.StatusAmber);
            _menuRenderer.TunnelIsStopped = string.Equals(s.Status, "stopped", StringComparison.OrdinalIgnoreCase);
            _headerItem.Text = string.Format("PC Operator MCP \u00b7 {0} ({1})", statusLabel, modeName);
            _menu.Invalidate();

            _copyMcpItem.Enabled = !string.IsNullOrEmpty(s.McpUrl);
            _copyGeminiItem.Enabled = !string.IsNullOrEmpty(s.GeminiMcpUrl);
            _copyPinItem.Enabled = !string.IsNullOrEmpty(s.Pin);
            _toggleTunnelItem.Text = string.Equals(s.Status, "stopped", StringComparison.OrdinalIgnoreCase)
                ? "Iniciar Túnel"
                : "Detener Túnel";

            string tip = string.Format(
                "PC Operator MCP · {0}\n{1} · Sesiones: {2} · Demonios: {3}",
                statusLabel,
                modeName,
                s.ActiveSessions,
                s.RunningDaemons
            );
            if (tip.Length > 63)
            {
                tip = tip.Substring(0, 63);
            }
            _notifyIcon.Text = tip;
        }

        private static string FormatMode(string mode)
        {
            if (string.Equals(mode, "tailscale", StringComparison.OrdinalIgnoreCase)) return "Tailscale";
            if (string.Equals(mode, "cloudflare-named", StringComparison.OrdinalIgnoreCase)) return "CF Fijo";
            if (string.Equals(mode, "cloudflare-quick", StringComparison.OrdinalIgnoreCase)) return "CF Rápido";
            if (string.Equals(mode, "local", StringComparison.OrdinalIgnoreCase)) return "Local";
            return mode ?? "MCP";
        }

        private void UpdateTrayIcon(string visualState)
        {
            int size = Math.Max(16, SystemInformation.SmallIconSize.Width);
            Color dotColor = Color.FromArgb(16, 185, 129);
            if (visualState == "amber") dotColor = Color.FromArgb(217, 119, 6);
            else if (visualState == "red") dotColor = Color.FromArgb(220, 38, 38);

            using (Bitmap bmp = RenderStatusBitmap(size, dotColor))
            {
                IntPtr newHIcon = bmp.GetHicon();
                Icon icon = Icon.FromHandle(newHIcon);
                _notifyIcon.Icon = (Icon)icon.Clone();
                icon.Dispose();
                if (_currentHIcon != IntPtr.Zero)
                {
                    NativeMethods.DestroyIcon(_currentHIcon);
                }
                _currentHIcon = newHIcon;
            }
        }

        private static Bitmap RenderStatusBitmap(int size, Color statusColor)
        {
            Bitmap bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.Clear(Color.Transparent);

                float s = size / 32.0f;
                float frameW = Math.Max(1.3f, 1.8f * s);
                float letterW = Math.Max(1.35f, 1.9f * s);

                using (Pen grayFramePen = new Pen(Color.FromArgb(255, 228, 228, 231), frameW))
                using (Pen grayLetterPen = new Pen(Color.FromArgb(255, 228, 228, 231), letterW))
                using (Pen orangePen = new Pen(Color.FromArgb(255, 249, 115, 22), letterW))
                using (Pen statusPen = new Pen(statusColor, letterW))
                {
                    grayFramePen.StartCap = LineCap.Square;
                    grayFramePen.EndCap = LineCap.Square;
                    grayFramePen.LineJoin = LineJoin.Miter;

                    grayLetterPen.StartCap = LineCap.Square;
                    grayLetterPen.EndCap = LineCap.Square;
                    grayLetterPen.LineJoin = LineJoin.Miter;

                    orangePen.StartCap = LineCap.Square;
                    orangePen.EndCap = LineCap.Square;
                    orangePen.LineJoin = LineJoin.Miter;

                    statusPen.StartCap = LineCap.Square;
                    statusPen.EndCap = LineCap.Square;
                    statusPen.LineJoin = LineJoin.Miter;

                    // Epomaker-style sharp 90-degree square frame with top sigil break & bottom P-stem break
                    using (GraphicsPath leftFrame = new GraphicsPath())
                    {
                        leftFrame.AddLine(12.2f * s, 2.4f * s, 2.4f * s, 2.4f * s);
                        leftFrame.AddLine(2.4f * s, 2.4f * s, 2.4f * s, 29.6f * s);
                        leftFrame.AddLine(2.4f * s, 29.6f * s, 19.2f * s, 29.6f * s);
                        g.DrawPath(grayFramePen, leftFrame);
                    }

                    using (GraphicsPath rightFrame = new GraphicsPath())
                    {
                        rightFrame.AddLine(19.8f * s, 2.4f * s, 29.6f * s, 2.4f * s);
                        rightFrame.AddLine(29.6f * s, 2.4f * s, 29.6f * s, 29.6f * s);
                        rightFrame.AddLine(29.6f * s, 29.6f * s, 25.4f * s, 29.6f * s);
                        g.DrawPath(grayFramePen, rightFrame);
                    }

                    // Top sigil V-notch reflects live connection status (green / amber / red)
                    using (GraphicsPath sigilNotch = new GraphicsPath())
                    {
                        sigilNotch.AddLine(13.4f * s, 2.4f * s, 16.0f * s, 5.8f * s);
                        sigilNotch.AddLine(16.0f * s, 5.8f * s, 18.6f * s, 2.4f * s);
                        g.DrawPath(statusPen, sigilNotch);
                    }

                    // Geometric "M" (light gray)
                    using (GraphicsPath mPath = new GraphicsPath())
                    {
                        mPath.AddLine(5.8f * s, 22.8f * s, 5.8f * s, 9.4f * s);
                        mPath.AddLine(5.8f * s, 9.4f * s, 9.2f * s, 16.6f * s);
                        mPath.AddLine(9.2f * s, 16.6f * s, 12.6f * s, 9.4f * s);
                        mPath.AddLine(12.6f * s, 9.4f * s, 12.6f * s, 22.8f * s);
                        g.DrawPath(grayLetterPen, mPath);
                    }

                    // Geometric "C" (warm orange centerpiece)
                    using (GraphicsPath cPath = new GraphicsPath())
                    {
                        cPath.AddLine(19.6f * s, 9.4f * s, 15.6f * s, 9.4f * s);
                        cPath.AddLine(15.6f * s, 9.4f * s, 15.6f * s, 22.8f * s);
                        cPath.AddLine(15.6f * s, 22.8f * s, 19.6f * s, 22.8f * s);
                        g.DrawPath(orangePen, cPath);
                    }

                    // Geometric "P" (light gray) dropping cleanly through the bottom frame break
                    using (GraphicsPath pPath = new GraphicsPath())
                    {
                        pPath.AddLine(22.4f * s, 29.6f * s, 22.4f * s, 9.4f * s);
                        pPath.AddLine(22.4f * s, 9.4f * s, 26.4f * s, 9.4f * s);
                        pPath.AddLine(26.4f * s, 9.4f * s, 26.4f * s, 16.2f * s);
                        pPath.AddLine(26.4f * s, 16.2f * s, 22.4f * s, 16.2f * s);
                        g.DrawPath(grayLetterPen, pPath);
                    }
                }
            }
            return bmp;
        }
        private static GraphicsPath RoundedRect(float x, float y, float w, float h, float r)
        {
            GraphicsPath path = new GraphicsPath();
            float d = r * 2;
            path.AddArc(x, y, d, d, 180, 90);
            path.AddArc(x + w - d, y, d, d, 270, 90);
            path.AddArc(x + w - d, y + h - d, d, d, 0, 90);
            path.AddArc(x, y + h - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        private void CopyToClipboard(string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            try
            {
                Clipboard.SetText(text);
            }
            catch
            {
                // Ignore transient clipboard lock.
            }
        }

        private void TriggerTunnelAction(string endpoint)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                PostInternal(endpoint);
                OnTick();
            });
        }

        private void PostInternal(string endpoint)
        {
            string url = string.Format("http://{0}:{1}{2}", _host, _port, endpoint);
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "POST";
                req.ContentLength = 0;
                req.Timeout = 4000;
                if (!string.IsNullOrEmpty(_token))
                {
                    req.Headers["x-tray-token"] = _token;
                }
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                {
                    // Ok
                }
            }
            catch
            {
                // Best-effort.
            }
        }

        private void OpenOrFocusPanel()
        {
            IntPtr found = FindPanelWindow();
            if (found != IntPtr.Zero)
            {
                if (NativeMethods.IsIconic(found))
                {
                    NativeMethods.ShowWindow(found, NativeMethods.SW_RESTORE);
                }
                else
                {
                    NativeMethods.ShowWindow(found, NativeMethods.SW_SHOW);
                }
                NativeMethods.SetForegroundWindow(found);
                return;
            }

            string adminUrl = string.IsNullOrEmpty(_current.AdminUrl)
                ? string.Format("http://{0}:{1}/admin", _host, _port)
                : _current.AdminUrl;

            // Prioriza Chrome (--app= aplica <meta name="theme-color"> a la barra de título); fallback a Edge.
            string localChrome = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                @"Google\Chrome\Application\chrome.exe");
            string[] candidates = new string[]
            {
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                localChrome,
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe"
            };

            foreach (string exe in candidates)
            {
                if (File.Exists(exe))
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = exe,
                        Arguments = "--app=" + adminUrl,
                        UseShellExecute = false
                    });
                    return;
                }
            }

            Process.Start(new ProcessStartInfo
            {
                FileName = adminUrl,
                UseShellExecute = true
            });
        }

        private static IntPtr FindPanelWindow()
        {
            IntPtr match = IntPtr.Zero;
            NativeMethods.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (!NativeMethods.IsWindowVisible(hWnd)) return true;
                int len = NativeMethods.GetWindowTextLength(hWnd);
                if (len <= 0) return true;
                StringBuilder sb = new StringBuilder(len + 1);
                NativeMethods.GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString();
                if (title.IndexOf("PC-Operator-MCP", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    title.IndexOf("PC Operator MCP", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    title.IndexOf("Panel Local Gemini MCP", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    match = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return match;
        }

        private void ShutdownDaemonAndExit()
        {
            _exiting = true;
            _pollTimer.Stop();
            _notifyIcon.Visible = false;
            ThreadPool.QueueUserWorkItem(delegate
            {
                PostInternal("/internal/tray/shutdown");
                try
                {
                    _menu.BeginInvoke((MethodInvoker)delegate { CleanExit(); });
                }
                catch
                {
                    Environment.Exit(0);
                }
            });
        }

        private void CleanExit()
        {
            _exiting = true;
            if (_pollTimer != null) _pollTimer.Stop();
            if (_notifyIcon != null)
            {
                _notifyIcon.Visible = false;
                _notifyIcon.Dispose();
            }
            if (_currentHIcon != IntPtr.Zero)
            {
                NativeMethods.DestroyIcon(_currentHIcon);
                _currentHIcon = IntPtr.Zero;
            }
            ExitThread();
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            string host = "127.0.0.1";
            int port = 3333;
            int parentPid = 0;
            string token = Environment.GetEnvironmentVariable("MCP_TRAY_TOKEN") ?? "";

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--host" && i + 1 < args.Length) host = args[++i];
                else if (args[i] == "--port" && i + 1 < args.Length) int.TryParse(args[++i], out port);
                else if (args[i] == "--pid" && i + 1 < args.Length) int.TryParse(args[++i], out parentPid);
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, "Local\\PcOperatorMcpTray_" + port, out createdNew))
            {
                if (!createdNew)
                {
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new TrayApplicationContext(host, port, parentPid, token));
            }
        }
    }
}



