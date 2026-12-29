using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace JianyingSkin
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm(args));
        }
    }

    public class MainForm : Form
    {
        private const int WM_NCHITTEST = 0x0084;
        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private const int WM_NCLBUTTONDBLCLK = 0x00A3;
        private const int HTCLIENT = 1;
        private const int HTCAPTION = 2;
        private const int HTLEFT = 10;
        private const int HTRIGHT = 11;
        private const int HTTOP = 12;
        private const int HTTOPLEFT = 13;
        private const int HTTOPRIGHT = 14;
        private const int HTBOTTOM = 15;
        private const int HTBOTTOMLEFT = 16;
        private const int HTBOTTOMRIGHT = 17;
        private const int RESIZE_BORDER = 6;

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();
        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        private readonly WebView2 webView;
        private readonly string logPath;
        private readonly string dataDir;
        private readonly string startUrl;
        private readonly bool debugPort;
        private readonly string skinJs;
        private CoreWebView2 core;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private bool fsActive;
        private FormWindowState fsPrevState;
        private Rectangle fsPrevBounds;
        private Rectangle fsPrevMaxBounds;
        private bool fsPrevTopMost;

        public MainForm(string[] args)
        {
            Text = "剪映专业版";
            Width = 1440;
            Height = 900;
            MinimumSize = new Size(1024, 680);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(20, 20, 20);
            // 无原生标题栏：窗口控制按钮由剪映风格顶栏提供（拖动、双击最大化、边缘缩放由本窗体处理）
            FormBorderStyle = FormBorderStyle.None;
            KeyPreview = true;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }

            string baseDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JianyingSkin");
            dataDir = Path.Combine(baseDir, "WebView2");
            Directory.CreateDirectory(dataDir);
            logPath = Path.Combine(baseDir, "desktop-debug.log");

            skinJs = LoadResource("jianying.user.js");
            startUrl = "https://www.bilibili.com/";
            // 默认不开放远程调试端口；仅当显式传入 --debug-port 时才开启 9222 供本地排查
            if (args != null)
            {
                foreach (string a in args)
                {
                    if (a.StartsWith("http")) startUrl = a;
                    else if (string.Equals(a, "--debug-port", StringComparison.OrdinalIgnoreCase)) debugPort = true;
                }
            }

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.FromArgb(20, 20, 20);
            Controls.Add(webView);
            Load += Form_Load;
            FormClosed += delegate { Log("window closed"); };
            KeyDown += Form_KeyDown;
        }

        private static string LoadResource(string name)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream s = asm.GetManifestResourceStream(name))
            {
                if (s == null) throw new Exception("内置脚本资源缺失: " + name);
                using (StreamReader r = new StreamReader(s, Encoding.UTF8))
                {
                    return r.ReadToEnd();
                }
            }
        }

        private void Log(string text)
        {
            try
            {
                File.AppendAllText(logPath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + text + "\r\n", Encoding.UTF8);
            }
            catch (Exception) { }
        }

        private async void Form_Load(object sender, EventArgs e)
        {
            try
            {
                Log("start desktop-debug v1.0.0 url=" + startUrl);
                json.MaxJsonLength = int.MaxValue;
                CoreWebView2EnvironmentOptions opts = new CoreWebView2EnvironmentOptions();
                opts.AdditionalBrowserArguments = "--autoplay-policy=no-user-gesture-required" + (debugPort ? " --remote-debugging-port=9222" : "");
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, dataDir, opts);
                await webView.EnsureCoreWebView2Async(env);
                core = webView.CoreWebView2;
                core.AddWebResourceRequestedFilter("https://jy-draft.local/*", CoreWebView2WebResourceContext.All);
                core.WebResourceRequested += OnDraftResourceRequested;
                core.Settings.AreDevToolsEnabled = true;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = true;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsWebMessageEnabled = true;
                core.DocumentTitleChanged += delegate { if (Text != "剪映专业版") Text = "剪映专业版"; };
                core.NewWindowRequested += OnNewWindowRequested;
                core.WebMessageReceived += OnWebMessageReceived;
                core.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs a) { Log("nav -> " + a.Uri); };
                core.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs a)
                {
                    Log("nav done ok=" + a.IsSuccess + " url=" + (core.Source == null ? "" : core.Source));
                };
                core.ProcessFailed += delegate(object s, CoreWebView2ProcessFailedEventArgs a) { Log("process failed: " + a.ProcessFailedKind); };
                await core.AddScriptToExecuteOnDocumentCreatedAsync(skinJs);
                core.Navigate(startUrl);
            }
            catch (Exception ex)
            {
                Log("INIT ERROR: " + ex);
                MessageBox.Show("启动失败：\r\n" + ex.Message + "\r\n\r\n请确认系统已安装 Microsoft Edge WebView2 运行时（Win10/11 通常自带）。", "剪映专业版", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            if (!string.IsNullOrEmpty(e.Uri) && webView.CoreWebView2 != null)
            {
                webView.CoreWebView2.Navigate(e.Uri);
            }
        }

        // 只允许 B 站域（及命令行显式指定的启动站点）顶层文档向宿主发消息，防止任意页面脚本操作窗口或清除登录态
        private bool IsAllowedMessageSource(string source)
        {
            if (string.IsNullOrEmpty(source)) return false;
            Uri uri;
            if (!Uri.TryCreate(source, UriKind.Absolute, out uri)) return false;
            bool https = string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);
            bool http = string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase);
            if (!https && !http) return false;
            string host = uri.Host;
            if (https && (string.Equals(host, "bilibili.com", StringComparison.OrdinalIgnoreCase) ||
                host.EndsWith(".bilibili.com", StringComparison.OrdinalIgnoreCase))) return true;
            if (!string.IsNullOrEmpty(startUrl))
            {
                Uri start;
                if (Uri.TryCreate(startUrl, UriKind.Absolute, out start) &&
                    string.Equals(start.Scheme, uri.Scheme, StringComparison.OrdinalIgnoreCase) &&
                    string.Equals(start.Host, host, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!IsAllowedMessageSource(e.Source)) return;
            string msg = null;
            try { msg = e.TryGetWebMessageAsString(); } catch (Exception) { }
            if (string.IsNullOrEmpty(msg)) return;
            Dictionary<string, object> data;
            try { data = json.Deserialize<Dictionary<string, object>>(msg); }
            catch (Exception) { return; }
            if (data == null) return;
            string jy = GetStr(data, "jy");
            if (jy == "win")
            {
                string act = GetStr(data, "act");
                switch (act)
                {
                    case "min": WindowState = FormWindowState.Minimized; break;
                    case "max": ToggleMaximize(); break;
                    case "fs":
                        object onObj;
                        bool on = data.TryGetValue("on", out onObj) && onObj != null && Convert.ToBoolean(onObj);
                        SetFullscreen(on);
                        break;
                    case "drag": StartDrag(); break;
                    case "resize": StartResize(GetStr(data, "dir")); break;
                    case "close": Close(); break;
                    case "devtools": OpenDevTools(); break;
                    case "logout": ClearLoginState(); break;
                }
            }
            else if (jy == "log")
            {
                Log("JS " + msg);
            }
            else if (jy == "draft")
            {
                HandleDraftMessage(data);
            }
        }

        // 本地草稿文件（内容/封面）通过虚拟地址 https://jy-draft.local/file?path=... 提供给页面
        private void OnDraftResourceRequested(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            try
            {
                Uri uri = new Uri(e.Request.Uri);
                if (!string.Equals(uri.Host, "jy-draft.local", StringComparison.OrdinalIgnoreCase)) return;
                string query = uri.Query ?? "";
                string encoded = "";
                foreach (string part in query.TrimStart('?').Split('&'))
                {
                    if (part.StartsWith("path=", StringComparison.Ordinal))
                    {
                        encoded = part.Substring(5);
                        break;
                    }
                }
                string path = Uri.UnescapeDataString(encoded).Replace('/', '\\');
                // 只允许读取剪映草稿目录（默认目录及 root_meta_info 中登记的草稿文件夹）内的文件，
                // 避免页面通过虚拟地址读取本机其它任意文件
                string metaDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JianyingPro", "User Data", "Projects", "com.lveditor.draft");
                string metaPath = Path.Combine(metaDir, "root_meta_info.json");
                List<string> roots = new List<string>();
                roots.Add(metaDir);
                try
                {
                    if (File.Exists(metaPath))
                    {
                        var meta = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(metaPath, Encoding.UTF8));
                        object storeObj;
                        if (meta != null && meta.TryGetValue("all_draft_store", out storeObj) && storeObj != null && !(storeObj is string))
                        {
                            var storeEnum = storeObj as System.Collections.IEnumerable;
                            if (storeEnum != null)
                            {
                                foreach (object o in storeEnum)
                                {
                                    var d2 = o as Dictionary<string, object>;
                                    if (d2 == null) continue;
                                    string fold = GetStr(d2, "draft_fold_path").Replace('/', '\\').Trim();
                                    if (fold.Length > 0) roots.Add(fold);
                                }
                            }
                        }
                    }
                }
                catch (Exception) { }
                string pathFull = "";
                try { pathFull = string.IsNullOrEmpty(path) ? "" : Path.GetFullPath(path); } catch (Exception) { pathFull = ""; }
                bool allowed = false;
                if (pathFull.Length > 0)
                {
                    foreach (string r in roots)
                    {
                        string rr = "";
                        try { rr = Path.GetFullPath(r).TrimEnd('\\') + "\\"; } catch (Exception) { continue; }
                        if (pathFull.StartsWith(rr, StringComparison.OrdinalIgnoreCase)) { allowed = true; break; }
                    }
                }
                if (!allowed || !File.Exists(pathFull))
                {
                    ServeDraftBytes(e, new byte[0], 404, "Not Found", "text/plain");
                    return;
                }
                path = pathFull;
                string ext = Path.GetExtension(path).ToLowerInvariant();
                string mime = "application/json; charset=utf-8";
                if (ext == ".jpg" || ext == ".jpeg") mime = "image/jpeg";
                else if (ext == ".png") mime = "image/png";
                else if (ext == ".webp") mime = "image/webp";
                else if (ext == ".bmp") mime = "image/bmp";
                byte[] bytes = File.ReadAllBytes(path);
                ServeDraftBytes(e, bytes, 200, "OK", mime);
            }
            catch (Exception ex)
            {
                Log("draft resource error: " + ex.Message);
                try { ServeDraftBytes(e, new byte[0], 500, "Error", "text/plain"); } catch (Exception) { }
            }
        }

        private void ServeDraftBytes(CoreWebView2WebResourceRequestedEventArgs e, byte[] bytes, int status, string reason, string mime)
        {
            if (core == null) return;
            Stream stream = new MemoryStream(bytes);
            string headers = "Content-Type: " + mime + "\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\n";
            e.Response = core.Environment.CreateWebResourceResponse(stream, status, reason, headers);
        }

        private static string GetStr(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null) return Convert.ToString(v);
            return "";
        }

        private void PostDraftJson(object payload)
        {
            if (core == null) return;
            try { core.PostWebMessageAsJson(json.Serialize(payload)); }
            catch (Exception ex) { Log("draft post error: " + ex.Message); }
        }

        private void HandleDraftMessage(Dictionary<string, object> req)
        {
            if (req == null) return;
            string act = GetStr(req, "act");
            object idObj;
            req.TryGetValue("id", out idObj);
            if (act != "list") return;
            var items = new List<Dictionary<string, object>>();
            string listError = "";
            try
            {
                string draftDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JianyingPro", "User Data", "Projects", "com.lveditor.draft");
                string metaPath = Path.Combine(draftDir, "root_meta_info.json");
                if (File.Exists(metaPath))
                {
                    var meta = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(metaPath, Encoding.UTF8));
                    object storeObj;
                    System.Collections.IEnumerable storeEnum = null;
                    if (meta != null && meta.TryGetValue("all_draft_store", out storeObj) && storeObj != null && !(storeObj is string))
                    {
                        storeEnum = storeObj as System.Collections.IEnumerable;
                    }
                    if (storeEnum != null)
                    {
                        foreach (object o in storeEnum)
                        {
                            var d = o as Dictionary<string, object>;
                            if (d == null) continue;
                            object invObj;
                            if (d.TryGetValue("draft_is_invisible", out invObj) && invObj != null && Convert.ToBoolean(invObj)) continue;
                            string fold = GetStr(d, "draft_fold_path").Replace('/', '\\');
                            if (string.IsNullOrEmpty(fold)) continue;
                            string content = Path.Combine(fold, "draft_content.json");
                            if (!File.Exists(content)) continue;
                            long dur = 0;
                            object td;
                            if (d.TryGetValue("tm_duration", out td) && td != null) long.TryParse(Convert.ToString(td), out dur);
                            long mod = 0;
                            object tm;
                            if (d.TryGetValue("tm_draft_modified", out tm) && tm != null) long.TryParse(Convert.ToString(tm), out mod);
                            string cover = GetStr(d, "draft_cover").Replace('/', '\\');
                            if (!string.IsNullOrEmpty(cover) && !File.Exists(cover)) cover = "";
                            items.Add(new Dictionary<string, object>
                            {
                                { "name", GetStr(d, "draft_name") },
                                { "path", content.Replace('\\', '/') },
                                { "cover", cover.Replace('\\', '/') },
                                { "duration", dur / 1000000.0 },
                                { "modified", mod }
                            });
                        }
                    }
                }
                else
                {
                    listError = "未找到剪映草稿索引文件：" + metaPath;
                }
            }
            catch (Exception ex)
            {
                listError = "读取草稿列表失败：" + ex.Message;
                Log("draft list error: " + ex);
            }
            items.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
            {
                return Convert.ToInt64(b["modified"]).CompareTo(Convert.ToInt64(a["modified"]));
            });
            var resp = new Dictionary<string, object>();
            resp["jy"] = "draft";
            resp["act"] = "list";
            resp["id"] = idObj;
            resp["items"] = items;
            resp["error"] = listError;
            PostDraftJson(resp);
        }

        private void OpenDevTools()
        {
            try
            {
                if (webView.CoreWebView2 != null) webView.CoreWebView2.OpenDevToolsWindow();
            }
            catch (Exception ex)
            {
                Log("devtools error: " + ex.Message);
            }
        }

        // 退出登录：只清除 WebView2 中 *.bilibili.com 域的 Cookie（含 HttpOnly 登录 Cookie），再回到首页重新加载
        private async void ClearLoginState()
        {
            try
            {
                if (core == null) return;
                var all = new List<CoreWebView2Cookie>();
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                string[] uris = {
                    "https://www.bilibili.com/",
                    "https://passport.bilibili.com/",
                    "https://account.bilibili.com/"
                };
                foreach (string uri in uris)
                {
                    foreach (CoreWebView2Cookie c in await core.CookieManager.GetCookiesAsync(uri))
                    {
                        string key = (c.Domain ?? "") + "\t" + (c.Name ?? "") + "\t" + (c.Path ?? "");
                        if (seen.Add(key)) all.Add(c);
                    }
                }
                int removed = 0;
                foreach (CoreWebView2Cookie c in all)
                {
                    string bare = (c.Domain ?? "").TrimStart('.');
                    if (string.Equals(bare, "bilibili.com", StringComparison.OrdinalIgnoreCase) ||
                        bare.EndsWith(".bilibili.com", StringComparison.OrdinalIgnoreCase))
                    {
                        core.CookieManager.DeleteCookie(c);
                        removed++;
                    }
                }
                Log("logout: removed " + removed + " bilibili cookies");
                core.Navigate("https://www.bilibili.com/");
            }
            catch (Exception ex)
            {
                Log("logout error: " + ex.Message);
            }
        }

        // 真实全屏：把无边框窗口直接铺满当前显示器（置顶），退出时恢复原来的窗口状态与位置
        private void SetFullscreen(bool on)
        {
            try
            {
                if (on)
                {
                    if (fsActive) return;
                    fsActive = true;
                    fsPrevState = WindowState;
                    fsPrevBounds = Bounds;
                    fsPrevMaxBounds = MaximizedBounds;
                    fsPrevTopMost = TopMost;
                    Screen scr = Screen.FromHandle(Handle);
                    WindowState = FormWindowState.Normal;
                    MaximizedBounds = Rectangle.Empty;
                    Bounds = scr.Bounds;
                    TopMost = true;
                }
                else
                {
                    if (!fsActive) return;
                    fsActive = false;
                    TopMost = fsPrevTopMost;
                    MaximizedBounds = fsPrevMaxBounds;
                    if (fsPrevState == FormWindowState.Maximized)
                    {
                        WindowState = FormWindowState.Normal;
                        WindowState = FormWindowState.Maximized;
                    }
                    else
                    {
                        WindowState = FormWindowState.Normal;
                        Bounds = fsPrevBounds;
                    }
                }
                Log("fullscreen=" + on);
            }
            catch (Exception ex)
            {
                Log("fullscreen error: " + ex.Message);
            }
        }

        private void ToggleMaximize()
        {
            if (fsActive) return;
            if (WindowState == FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Normal;
            }
            else
            {
                MaximizedBounds = Screen.FromControl(this).WorkingArea;
                WindowState = FormWindowState.Maximized;
            }
        }

        private void StartDrag()
        {
            try
            {
                ReleaseCapture();
                SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero);
            }
            catch (Exception ex)
            {
                Log("drag error: " + ex.Message);
            }
        }

        // 由页面检测窗口边缘后触发系统级缩放（无边框窗口 + WebView2 铺满客户区时窗体收不到 WM_NCHITTEST）
        private void StartResize(string dir)
        {
            if (WindowState != FormWindowState.Normal)
            {
                return;
            }
            int ht = HTLEFT;
            switch (dir)
            {
                case "right": ht = HTRIGHT; break;
                case "top": ht = HTTOP; break;
                case "topleft": ht = HTTOPLEFT; break;
                case "topright": ht = HTTOPRIGHT; break;
                case "bottom": ht = HTBOTTOM; break;
                case "bottomleft": ht = HTBOTTOMLEFT; break;
                case "bottomright": ht = HTBOTTOMRIGHT; break;
                default: ht = HTLEFT; break;
            }
            try
            {
                ReleaseCapture();
                SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)ht, IntPtr.Zero);
            }
            catch (Exception ex)
            {
                Log("resize error: " + ex.Message);
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCLBUTTONDBLCLK)
            {
                ToggleMaximize();
                return;
            }
            if (m.Msg == WM_NCHITTEST && WindowState == FormWindowState.Normal)
            {
                base.WndProc(ref m);
                long lp = m.LParam.ToInt64();
                int sx = (short)(lp & 0xFFFF);
                int sy = (short)((lp >> 16) & 0xFFFF);
                Point p = PointToClient(new Point(sx, sy));
                bool left = p.X <= RESIZE_BORDER;
                bool right = p.X >= ClientSize.Width - RESIZE_BORDER;
                bool top = p.Y <= RESIZE_BORDER;
                bool bottom = p.Y >= ClientSize.Height - RESIZE_BORDER;
                if (left && top) m.Result = (IntPtr)HTTOPLEFT;
                else if (right && top) m.Result = (IntPtr)HTTOPRIGHT;
                else if (left && bottom) m.Result = (IntPtr)HTBOTTOMLEFT;
                else if (right && bottom) m.Result = (IntPtr)HTBOTTOMRIGHT;
                else if (left) m.Result = (IntPtr)HTLEFT;
                else if (right) m.Result = (IntPtr)HTRIGHT;
                else if (top) m.Result = (IntPtr)HTTOP;
                else if (bottom) m.Result = (IntPtr)HTBOTTOM;
                return;
            }
            base.WndProc(ref m);
        }

        private void Form_KeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.F12)
            {
                e.Handled = true;
                OpenDevTools();
            }
        }
    }
}
