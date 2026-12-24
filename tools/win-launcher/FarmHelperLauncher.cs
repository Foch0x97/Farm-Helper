using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using WinForms = System.Windows.Forms;

namespace FarmHelperLauncher
{
    public static class LauncherMeta
    {
        public const string AppName = "经典农场助手";
        public const string Version = "__FARM_HELPER_VERSION__";
        public const string WebVersion = "__FARM_HELPER_WEB_VERSION__";
        public const string RepoUrl = "https://github.com/Foch0x97/Farm-Helper";
        public const string ReleasesUrl = "https://github.com/Foch0x97/Farm-Helper/releases/latest";
        public const string DocsUrl = "https://github.com/Foch0x97/Farm-Helper/blob/master/docs/features.md";
    }

    public class LauncherConfig
    {
        public int port = 3007;
        public bool lanShare = false;
        public bool minimizeToTray = true;
        public bool nativeNotifications = true;
        public bool autoStart = false;
    }

    /// <summary>
    /// Dispatches native Windows 10/11 Action Center Toast Notifications under "经典农场助手" with app icon.
    /// </summary>
    internal static class WindowsNativeNotifier
    {
        public const string AppId = "Foch0x97.FarmHelper";
        private static bool _registered = false;
        private static string _iconPath = "";
        private static readonly object _sync = new object();

        [DllImport("shell32.dll", SetLastError = true)]
        private static extern int SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string appId);

        public static string EnsureRegistered()
        {
            lock (_sync)
            {
                if (_registered) return _iconPath;
                try { SetCurrentProcessExplicitAppUserModelID(AppId); } catch { }

                try
                {
                    string appDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "FarmHelper");
                    Directory.CreateDirectory(appDir);
                    string iconFile = Path.Combine(appDir, "app-icon.png");
                    if (!File.Exists(iconFile))
                    {
                        var asm = Assembly.GetExecutingAssembly();
                        using (Stream s = asm.GetManifestResourceStream("FarmHelper.icon.png"))
                        {
                            if (s != null)
                            {
                                using (var fs = File.Create(iconFile)) { s.CopyTo(fs); }
                            }
                        }
                    }
                    if (File.Exists(iconFile)) _iconPath = iconFile;

                    using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\AppUserModelId\" + AppId))
                    {
                        if (key != null)
                        {
                            key.SetValue("DisplayName", LauncherMeta.AppName, RegistryValueKind.String);
                            if (!string.IsNullOrEmpty(_iconPath))
                            {
                                key.SetValue("IconUri", _iconPath, RegistryValueKind.String);
                            }
                            key.SetValue("IconBackgroundColor", "0", RegistryValueKind.String);
                            key.SetValue("ShowInSettings", 1, RegistryValueKind.DWord);
                        }
                    }
                }
                catch { }

                _registered = true;
                return _iconPath;
            }
        }

        public static bool ShowToast(string title, string body, string attribution, out string error)
        {
            error = "";
            EnsureRegistered();
            try
            {
                string safeTitle = SecurityElement.Escape((title ?? LauncherMeta.AppName).Trim());
                string rawBody = (body ?? "").Replace("\r\n", "\n").Trim();
                if (rawBody.Length > 240) rawBody = rawBody.Substring(0, 237) + "...";
                string safeBody = SecurityElement.Escape(rawBody);
                string safeAttr = SecurityElement.Escape((attribution ?? LauncherMeta.AppName).Trim());

                string logoNode = "";
                if (!string.IsNullOrEmpty(_iconPath) && File.Exists(_iconPath))
                {
                    string iconUri = new Uri(_iconPath).AbsoluteUri;
                    logoNode = "<image placement='appLogoOverride' hint-crop='circle' src='" + SecurityElement.Escape(iconUri) + "'/>";
                }

                string xml =
                    "<toast>" +
                    "<visual><binding template='ToastGeneric'>" +
                    logoNode +
                    "<text>" + safeTitle + "</text>" +
                    (string.IsNullOrEmpty(safeBody) ? "" : "<text>" + safeBody + "</text>") +
                    (string.IsNullOrEmpty(safeAttr) ? "" : "<text placement='attribution'>" + safeAttr + "</text>") +
                    "</binding></visual>" +
                    "</toast>";

                Type tXml = Type.GetType("Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType=WindowsRuntime");
                Type tToast = Type.GetType("Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType=WindowsRuntime");
                Type tMgr = Type.GetType("Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime");
                if (tXml == null || tToast == null || tMgr == null)
                {
                    error = "当前系统不支持 Windows 原生 Toast 接口";
                    return false;
                }

                object xmlDoc = Activator.CreateInstance(tXml);
                tXml.GetMethod("LoadXml", new Type[] { typeof(string) }).Invoke(xmlDoc, new object[] { xml });

                object toast = Activator.CreateInstance(tToast, new object[] { xmlDoc });
                MethodInfo createNotifier = tMgr.GetMethod("CreateToastNotifier", new Type[] { typeof(string) });
                object notifier = createNotifier.Invoke(null, new object[] { AppId });
                notifier.GetType().GetMethod("Show", new Type[] { tToast }).Invoke(notifier, new object[] { toast });
                return true;
            }
            catch (Exception ex)
            {
                Exception inner = ex.InnerException != null ? ex.InnerException : ex;
                error = inner.Message;
                return false;
            }
        }
    }

    internal sealed class PanelNotificationItem
    {
        public string Id;
        public string Type;
        public string Title;
        public string Text;
    }

    /// <summary>
    /// Watches data/panel-notifications.json for newly created unread notifications and forwards them to Windows Action Center.
    /// </summary>
    internal sealed class PanelNotificationWatcher : IDisposable
    {
        private readonly string _dataDir;
        private readonly string _filePath;
        private readonly Action<PanelNotificationItem> _onNewNotification;
        private readonly HashSet<string> _seenIds = new HashSet<string>(StringComparer.Ordinal);
        private readonly object _lock = new object();
        private FileSystemWatcher _fsw;
        private long _lastFileTicks = 0;
        private long _lastFileLength = -1;

        public PanelNotificationWatcher(string dataDir, Action<PanelNotificationItem> onNewNotification)
        {
            _dataDir = dataDir;
            _filePath = Path.Combine(dataDir, "panel-notifications.json");
            _onNewNotification = onNewNotification;
        }

        public void Start()
        {
            SeedExisting();
            try
            {
                Directory.CreateDirectory(_dataDir);
                _fsw = new FileSystemWatcher(_dataDir);
                _fsw.Filter = "*.json";
                _fsw.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.CreationTime | NotifyFilters.Size;
                _fsw.Changed += OnFsEvent;
                _fsw.Created += OnFsEvent;
                _fsw.Renamed += OnFsRenamed;
                _fsw.EnableRaisingEvents = true;
            }
            catch { }
        }

        private void OnFsEvent(object sender, FileSystemEventArgs e)
        {
            if (string.Equals(e.Name, "panel-notifications.json", StringComparison.OrdinalIgnoreCase))
            {
                PollNow();
            }
        }

        private void OnFsRenamed(object sender, RenamedEventArgs e)
        {
            if (string.Equals(e.Name, "panel-notifications.json", StringComparison.OrdinalIgnoreCase))
            {
                PollNow();
            }
        }

        private void SeedExisting()
        {
            lock (_lock)
            {
                var items = ReadAllUnreadAndAllIds(_seenIds);
                // Ignore historical entries on initial startup
                if (items != null) { }
            }
        }

        public void PollNow()
        {
            List<PanelNotificationItem> newlyArrived = null;
            lock (_lock)
            {
                if (!File.Exists(_filePath)) return;
                try
                {
                    var fi = new FileInfo(_filePath);
                    long ticks = fi.LastWriteTimeUtc.Ticks;
                    long len = fi.Length;
                    if (ticks == _lastFileTicks && len == _lastFileLength) return;
                    _lastFileTicks = ticks;
                    _lastFileLength = len;
                }
                catch { return; }

                newlyArrived = ReadNewUnread();
            }

            if (newlyArrived != null && _onNewNotification != null)
            {
                for (int i = 0; i < newlyArrived.Count; i++)
                {
                    try { _onNewNotification(newlyArrived[i]); } catch { }
                }
            }
        }

        private List<PanelNotificationItem> ReadAllUnreadAndAllIds(HashSet<string> sink)
        {
            if (!File.Exists(_filePath)) return null;
            try
            {
                var fi = new FileInfo(_filePath);
                _lastFileTicks = fi.LastWriteTimeUtc.Ticks;
                _lastFileLength = fi.Length;
                string json = ReadFileShared(_filePath);
                if (string.IsNullOrEmpty(json)) return null;
                var serializer = new JavaScriptSerializer();
                serializer.MaxJsonLength = 8 * 1024 * 1024;
                var root = serializer.DeserializeObject(json) as Dictionary<string, object>;
                if (root == null || !root.ContainsKey("notifications")) return null;
                var list = root["notifications"] as object[];
                if (list == null) return null;
                for (int i = 0; i < list.Length; i++)
                {
                    var dict = list[i] as Dictionary<string, object>;
                    if (dict == null) continue;
                    string id = GetStr(dict, "id");
                    if (!string.IsNullOrEmpty(id)) sink.Add(id);
                }
            }
            catch { }
            return null;
        }

        private List<PanelNotificationItem> ReadNewUnread()
        {
            var result = new List<PanelNotificationItem>();
            try
            {
                string json = ReadFileShared(_filePath);
                if (string.IsNullOrEmpty(json)) return result;
                var serializer = new JavaScriptSerializer();
                serializer.MaxJsonLength = 8 * 1024 * 1024;
                var root = serializer.DeserializeObject(json) as Dictionary<string, object>;
                if (root == null || !root.ContainsKey("notifications")) return result;
                var list = root["notifications"] as object[];
                if (list == null) return result;
                for (int i = 0; i < list.Length; i++)
                {
                    var dict = list[i] as Dictionary<string, object>;
                    if (dict == null) continue;
                    string id = GetStr(dict, "id");
                    if (string.IsNullOrEmpty(id) || _seenIds.Contains(id)) continue;
                    _seenIds.Add(id);
                    bool isRead = dict.ContainsKey("readAt") && dict["readAt"] != null;
                    if (isRead) continue;

                    var item = new PanelNotificationItem();
                    item.Id = id;
                    item.Type = GetStr(dict, "type");
                    item.Title = GetStr(dict, "title");
                    item.Text = GetStr(dict, "text");
                    if (!string.IsNullOrEmpty(item.Title) || !string.IsNullOrEmpty(item.Text))
                    {
                        result.Add(item);
                    }
                }
            }
            catch { }
            return result;
        }

        private static string ReadFileShared(string path)
        {
            for (int attempt = 0; attempt < 3; attempt++)
            {
                try
                {
                    using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                    using (var sr = new StreamReader(fs, Encoding.UTF8))
                    {
                        return sr.ReadToEnd();
                    }
                }
                catch
                {
                    Thread.Sleep(60);
                }
            }
            return "";
        }

        private static string GetStr(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict.TryGetValue(key, out val) && val != null) return val.ToString();
            return "";
        }

        public void Dispose()
        {
            if (_fsw != null)
            {
                try
                {
                    _fsw.EnableRaisingEvents = false;
                    _fsw.Dispose();
                }
                catch { }
                _fsw = null;
            }
        }
    }

    /// <summary>
    /// Seekable read-only stream bounded to the appended ZIP payload slice inside the single-file EXE.
    /// </summary>
    internal sealed class BoundedReadStream : Stream
    {
        private readonly Stream _inner;
        private readonly long _start;
        private readonly long _length;
        private long _position;

        public BoundedReadStream(Stream inner, long start, long length)
        {
            _inner = inner;
            _start = start;
            _length = length;
            _position = 0;
            _inner.Seek(_start, SeekOrigin.Begin);
        }

        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return _length; } }
        public override long Position
        {
            get { return _position; }
            set { Seek(value, SeekOrigin.Begin); }
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            long remain = _length - _position;
            if (remain <= 0) return 0;
            if (count > remain) count = (int)remain;
            _inner.Seek(_start + _position, SeekOrigin.Begin);
            int read = _inner.Read(buffer, offset, count);
            _position += read;
            return read;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            long target = 0;
            if (origin == SeekOrigin.Begin) target = offset;
            else if (origin == SeekOrigin.Current) target = _position + offset;
            else if (origin == SeekOrigin.End) target = _length + offset;
            if (target < 0) target = 0;
            if (target > _length) target = _length;
            _position = target;
            _inner.Seek(_start + _position, SeekOrigin.Begin);
            return _position;
        }

        public override void Flush() { }
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    }

    internal sealed class EmbeddedPayloadInfo
    {
        public string ExePath;
        public long PayloadOffset;
        public long PayloadLength;
        public string ShaShort;
        public string CacheDir;
    }

    /// <summary>
    /// Detects and extracts the single-file embedded app payload (Node.js + core + web/dist) into %LOCALAPPDATA%.
    /// </summary>
    internal static class EmbeddedPayloadManager
    {
        private const int TrailerSize = 64;
        private static readonly byte[] MagicBytes = Encoding.ASCII.GetBytes("FHAPP001");

        public static string GetCacheRoot()
        {
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (string.IsNullOrEmpty(localAppData)) localAppData = Path.GetTempPath();
            return Path.Combine(localAppData, "FarmHelper", "runtime-cache");
        }

        public static EmbeddedPayloadInfo Detect()
        {
            try
            {
                string exePath = Assembly.GetExecutingAssembly().Location;
                if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) return null;

                using (var fs = new FileStream(exePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                {
                    if (fs.Length < TrailerSize) return null;
                    fs.Seek(-TrailerSize, SeekOrigin.End);
                    byte[] trailer = new byte[TrailerSize];
                    if (fs.Read(trailer, 0, TrailerSize) != TrailerSize) return null;

                    for (int i = 0; i < MagicBytes.Length; i++)
                    {
                        if (trailer[i] != MagicBytes[i]) return null;
                    }

                    long offset = BitConverter.ToInt64(trailer, 8);
                    long length = BitConverter.ToInt64(trailer, 16);
                    if (offset <= 0 || length <= 0 || offset + length + TrailerSize != fs.Length) return null;

                    var sb = new StringBuilder();
                    for (int i = 24; i < 28; i++) sb.Append(trailer[i].ToString("x2"));
                    string shaShort = sb.ToString();

                    var info = new EmbeddedPayloadInfo();
                    info.ExePath = exePath;
                    info.PayloadOffset = offset;
                    info.PayloadLength = length;
                    info.ShaShort = shaShort;
                    info.CacheDir = Path.Combine(GetCacheRoot(), LauncherMeta.Version + "-" + shaShort);
                    return info;
                }
            }
            catch
            {
                return null;
            }
        }

        public static bool IsReady(EmbeddedPayloadInfo info)
        {
            if (info == null) return false;
            return File.Exists(Path.Combine(info.CacheDir, ".ready"))
                && File.Exists(Path.Combine(info.CacheDir, "runtime", "node.exe"))
                && File.Exists(Path.Combine(info.CacheDir, "core", "client.js"));
        }

        public static void EnsureExtracted(EmbeddedPayloadInfo info, Action<int> onProgress)
        {
            if (info == null) throw new InvalidOperationException("未检测到内置单文件运行时包。");
            if (IsReady(info))
            {
                if (onProgress != null) onProgress(100);
                return;
            }

            string cacheRoot = GetCacheRoot();
            Directory.CreateDirectory(cacheRoot);
            string stagingDir = Path.Combine(cacheRoot, ".staging-" + Guid.NewGuid().ToString("N").Substring(0, 8));
            Directory.CreateDirectory(stagingDir);

            try
            {
                using (var fs = new FileStream(info.ExePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (var bounded = new BoundedReadStream(fs, info.PayloadOffset, info.PayloadLength))
                using (var zip = new ZipArchive(bounded, ZipArchiveMode.Read, true))
                {
                    int total = Math.Max(1, zip.Entries.Count);
                    int done = 0;
                    int lastPct = -1;
                    string stagingFull = Path.GetFullPath(stagingDir);

                    foreach (ZipArchiveEntry entry in zip.Entries)
                    {
                        string relPath = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                        string targetPath = Path.GetFullPath(Path.Combine(stagingDir, relPath));
                        if (!targetPath.StartsWith(stagingFull, StringComparison.OrdinalIgnoreCase)) continue;

                        if (string.IsNullOrEmpty(entry.Name) || relPath.EndsWith(Path.DirectorySeparatorChar.ToString()))
                        {
                            Directory.CreateDirectory(targetPath);
                        }
                        else
                        {
                            string dir = Path.GetDirectoryName(targetPath);
                            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                            entry.ExtractToFile(targetPath, true);
                        }

                        done++;
                        int pct = Math.Min(99, (done * 100) / total);
                        if (pct != lastPct)
                        {
                            lastPct = pct;
                            if (onProgress != null) onProgress(pct);
                        }
                    }
                }

                File.WriteAllText(Path.Combine(stagingDir, ".ready"), LauncherMeta.Version + "-" + info.ShaShort, Encoding.UTF8);

                if (Directory.Exists(info.CacheDir))
                {
                    try { Directory.Delete(info.CacheDir, true); } catch { }
                }
                if (!Directory.Exists(info.CacheDir))
                {
                    Directory.Move(stagingDir, info.CacheDir);
                }
                else
                {
                    try { Directory.Delete(stagingDir, true); } catch { }
                }

                // Prune older version caches quietly in background
                PruneOldCaches(cacheRoot, info.CacheDir);
                if (onProgress != null) onProgress(100);
            }
            catch
            {
                try { if (Directory.Exists(stagingDir)) Directory.Delete(stagingDir, true); } catch { }
                throw;
            }
        }

        private static void PruneOldCaches(string cacheRoot, string keepDir)
        {
            try
            {
                string keepFull = Path.GetFullPath(keepDir).TrimEnd(Path.DirectorySeparatorChar);
                foreach (string dir in Directory.GetDirectories(cacheRoot))
                {
                    string full = Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar);
                    if (string.Equals(full, keepFull, StringComparison.OrdinalIgnoreCase)) continue;
                    try { Directory.Delete(full, true); } catch { }
                }
            }
            catch { }
        }
    }

    /// <summary>
    /// Ensures any spawned Node.js backend process tree terminates automatically when the launcher exits.
    /// </summary>
    internal sealed class ProcessJob : IDisposable
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll")]
        private static extern bool SetInformationJobObject(IntPtr hJob, int infoType, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        private const int JobObjectExtendedLimitInformation = 9;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
        private IntPtr _handle;

        public ProcessJob()
        {
            _handle = CreateJobObject(IntPtr.Zero, null);
            if (_handle == IntPtr.Zero) return;

            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(length);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                SetInformationJobObject(_handle, JobObjectExtendedLimitInformation, ptr, (uint)length);
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
        }

        public void AddProcess(Process proc)
        {
            if (_handle != IntPtr.Zero && proc != null && !proc.HasExited)
            {
                try { AssignProcessToJobObject(_handle, proc.Handle); } catch { }
            }
        }

        public void Dispose()
        {
            if (_handle != IntPtr.Zero)
            {
                CloseHandle(_handle);
                _handle = IntPtr.Zero;
            }
        }
    }

    public enum ServiceState
    {
        Stopped,
        Starting,
        Running,
        Stopping,
        Error
    }

    public class MainWindow : Window
    {
        private readonly string _baseDir;
        private readonly string _configPath;
        private readonly string _dataDir;
        private readonly string _runtimeDir;
        private LauncherConfig _config;
        private ProcessJob _job;
        private Process _serverProc;
        private ServiceState _state = ServiceState.Stopped;
        private DateTime _startedAtUtc;
        private int _runningPort = 3007;
        private bool _runningLanShare = false;
        private bool _isClosingForExit = false;
        private bool _logsExpanded = false;
        private bool _trayHintShown = false;
        private EmbeddedPayloadInfo _embeddedPayload;
        private volatile bool _isExtractingPayload = false;
        private volatile bool _startAfterExtract = false;
        private string _extractError = "";
        private readonly Queue<string> _logLines = new Queue<string>();
        private const int MaxLogLines = 360;

        private DispatcherTimer _uptimeTimer;
        private WinForms.NotifyIcon _trayIcon;
        private WinForms.ToolStripMenuItem _trayToggleItem;
        private PanelNotificationWatcher _notificationWatcher;
        private int _pollTickCounter = 0;
        private int _consecutiveHttpProbeFailures = 0;
        private int _httpProbeInFlight = 0;

        // UI controls bound from XAML
        private System.Windows.Controls.Image _brandIconImg;
        private TextBlock _versionBadgeText;
        private Border _statusPill;
        private System.Windows.Shapes.Ellipse _statusDot;
        private TextBlock _statusLabel;
        private Button _primaryActionBtn;
        private Button _openPanelBtn;
        private Button _restartBtn;
        private Border _hintBanner;
        private TextBlock _hintText;
        private Button _applyRestartBtn;
        private Border _extractPanel;
        private TextBlock _extractLabel;
        private TextBlock _extractPercent;
        private ProgressBar _extractBar;
        private TextBox _portInput;
        private TextBlock _portCheckText;
        private ToggleButton _lanToggle;
        private TextBlock _lanStateText;
        private TextBox _localUrlBox;
        private Button _copyLocalBtn;
        private TextBox _lanUrlBox;
        private Button _copyLanBtn;
        private TextBlock _lanTipText;
        private ToggleButton _trayToggle;
        private ToggleButton _nativeNotifyToggle;
        private Button _testNotifyBtn;
        private Button _logToggleBtn;
        private Button _clearLogBtn;
        private TextBlock _latestLogPreview;
        private Border _logPanelContainer;
        private TextBox _logTextBox;
        private TextBlock _repoUrlText;
        private Button _btnRepo;
        private Button _btnReleases;
        private Button _btnDocs;
        private Button _btnDataDir;
        private TextBlock _footerMetaText;

        private bool _suppressInputEvents = false;

        public MainWindow() : this(false) { }

        public MainWindow(bool previewOnly)
        {
            _baseDir = AppDomain.CurrentDomain.BaseDirectory;
            _configPath = Path.Combine(_baseDir, "launcher-config.json");
            _dataDir = Path.Combine(_baseDir, "data");
            _runtimeDir = Path.Combine(_baseDir, "runtime");
            _config = LoadConfig();
            _job = new ProcessJob();
            _embeddedPayload = EmbeddedPayloadManager.Detect();
            WindowsNativeNotifier.EnsureRegistered();

            BuildUi();
            SetupTrayIcon();

            _notificationWatcher = new PanelNotificationWatcher(_dataDir, OnPanelNotificationArrived);
            if (!previewOnly)
            {
                _notificationWatcher.Start();
            }

            _uptimeTimer = new DispatcherTimer();
            _uptimeTimer.Interval = TimeSpan.FromSeconds(1);
            _uptimeTimer.Tick += OnTick;
            _uptimeTimer.Start();

            ApplyConfigToUi();
            UpdateStateUi(ServiceState.Stopped);

            if (!previewOnly && _embeddedPayload != null && !EmbeddedPayloadManager.IsReady(_embeddedPayload))
            {
                SetHint("warn", "单文件版首次启动需解压内置运行环境，耗时约 3～10 秒，后续启动将秒开；首次登录默认账号 admin / admin。");
                BeginPayloadExtraction(false);
            }
            else
            {
                SetHint("info", "点击「启动服务」启动本地管理面板；首次启动需解压内置环境会稍慢，后续启动将秒开。默认账号 admin / admin。");
            }

            if (!previewOnly && _config.autoStart)
            {
                Dispatcher.BeginInvoke(new Action(StartService), DispatcherPriority.Background);
            }
        }

        private string GetLayoutXaml()
        {
            return
@"<Grid xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
       xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml'
       Background='#F4F7F4'>
  <Grid.Resources>
    <Style x:Key='CardStyle' TargetType='Border'>
      <Setter Property='Background' Value='#FFFFFF'/>
      <Setter Property='BorderBrush' Value='#DCE5DD'/>
      <Setter Property='BorderThickness' Value='1'/>
      <Setter Property='CornerRadius' Value='14'/>
      <Setter Property='Padding' Value='16,13'/>
    </Style>

    <Style x:Key='PrimaryButton' TargetType='Button'>
      <Setter Property='Background' Value='#2D6A4F'/>
      <Setter Property='Foreground' Value='#FFFFFF'/>
      <Setter Property='FontSize' Value='14'/>
      <Setter Property='FontWeight' Value='SemiBold'/>
      <Setter Property='Height' Value='40'/>
      <Setter Property='Padding' Value='20,0'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='BorderThickness' Value='0'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='Button'>
            <Border x:Name='bd' Background='{TemplateBinding Background}' CornerRadius='10' Padding='{TemplateBinding Padding}'>
              <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='bd' Property='Opacity' Value='0.92'/>
              </Trigger>
              <Trigger Property='IsPressed' Value='True'>
                <Setter TargetName='bd' Property='Opacity' Value='0.84'/>
              </Trigger>
              <Trigger Property='IsEnabled' Value='False'>
                <Setter TargetName='bd' Property='Opacity' Value='0.48'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='SecondaryButton' TargetType='Button'>
      <Setter Property='Background' Value='#FFFFFF'/>
      <Setter Property='Foreground' Value='#1E3A2F'/>
      <Setter Property='FontSize' Value='13'/>
      <Setter Property='FontWeight' Value='SemiBold'/>
      <Setter Property='Height' Value='40'/>
      <Setter Property='Padding' Value='14,0'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='BorderBrush' Value='#CBD8CD'/>
      <Setter Property='BorderThickness' Value='1'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='Button'>
            <Border x:Name='bd' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='10' Padding='{TemplateBinding Padding}'>
              <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#EDF4EE'/>
                <Setter TargetName='bd' Property='BorderBrush' Value='#9BB8A3'/>
              </Trigger>
              <Trigger Property='IsPressed' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#E0ECE3'/>
              </Trigger>
              <Trigger Property='IsEnabled' Value='False'>
                <Setter TargetName='bd' Property='Opacity' Value='0.45'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='SmallButton' TargetType='Button' BasedOn='{StaticResource SecondaryButton}'>
      <Setter Property='Height' Value='30'/>
      <Setter Property='FontSize' Value='12'/>
      <Setter Property='Padding' Value='10,0'/>
      <Setter Property='FontWeight' Value='Medium'/>
    </Style>

    <Style x:Key='LinkPillButton' TargetType='Button'>
      <Setter Property='Background' Value='#F3F7F4'/>
      <Setter Property='Foreground' Value='#23533D'/>
      <Setter Property='FontSize' Value='12'/>
      <Setter Property='FontWeight' Value='SemiBold'/>
      <Setter Property='Height' Value='30'/>
      <Setter Property='Padding' Value='11,0'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='BorderBrush' Value='#D8E4DA'/>
      <Setter Property='BorderThickness' Value='1'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='Button'>
            <Border x:Name='bd' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='8' Padding='{TemplateBinding Padding}'>
              <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property='IsMouseOver' Value='True'>
                <Setter TargetName='bd' Property='Background' Value='#E4F0E7'/>
                <Setter TargetName='bd' Property='BorderBrush' Value='#9FC0A8'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key='SwitchToggle' TargetType='ToggleButton'>
      <Setter Property='Width' Value='44'/>
      <Setter Property='Height' Value='24'/>
      <Setter Property='Cursor' Value='Hand'/>
      <Setter Property='Template'>
        <Setter.Value>
          <ControlTemplate TargetType='ToggleButton'>
            <Grid>
              <Border x:Name='track' Background='#CBD5CD' CornerRadius='12'/>
              <Border x:Name='thumb' Width='18' Height='18' CornerRadius='9' Background='#FFFFFF' HorizontalAlignment='Left' Margin='3,0,0,0'>
                <Border.Effect>
                  <DropShadowEffect BlurRadius='3' ShadowDepth='1' Opacity='0.18' Color='#000000'/>
                </Border.Effect>
              </Border>
            </Grid>
            <ControlTemplate.Triggers>
              <Trigger Property='IsChecked' Value='True'>
                <Setter TargetName='track' Property='Background' Value='#2D6A4F'/>
                <Setter TargetName='thumb' Property='HorizontalAlignment' Value='Right'/>
                <Setter TargetName='thumb' Property='Margin' Value='0,0,3,0'/>
              </Trigger>
              <Trigger Property='IsEnabled' Value='False'>
                <Setter TargetName='track' Property='Opacity' Value='0.5'/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Grid.Resources>

  <ScrollViewer VerticalScrollBarVisibility='Auto' HorizontalScrollBarVisibility='Disabled'>
    <StackPanel Margin='16,14,16,14'>

      <!-- 1. Brand Header & Live Status -->
      <Border Style='{StaticResource CardStyle}' Margin='0,0,0,10'>
        <Grid>
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width='Auto'/>
            <ColumnDefinition Width='*'/>
            <ColumnDefinition Width='Auto'/>
          </Grid.ColumnDefinitions>

          <Border Width='44' Height='44' CornerRadius='12' Background='#EAF4EE' BorderBrush='#CFE3D5' BorderThickness='1' Margin='0,0,12,0'>
            <Image x:Name='BrandIconImg' Width='34' Height='34' RenderOptions.BitmapScalingMode='HighQuality'/>
          </Border>

          <StackPanel Grid.Column='1' VerticalAlignment='Center'>
            <StackPanel Orientation='Horizontal' VerticalAlignment='Center'>
              <TextBlock Text='经典农场助手' FontSize='17' FontWeight='Bold' Foreground='#162921'/>
              <Border Background='#EAF4EE' CornerRadius='6' Padding='6,2' Margin='8,0,0,0' VerticalAlignment='Center'>
                <TextBlock x:Name='VersionBadgeText' Text='v20261216a' FontSize='11' FontWeight='SemiBold' Foreground='#2D6A4F' FontFamily='Cascadia Mono, Consolas'/>
              </Border>
            </StackPanel>
            <TextBlock Text='多账号农场与牧场本地控制中心' FontSize='12' Foreground='#5B7065' Margin='0,3,0,0'/>
          </StackPanel>

          <Border x:Name='StatusPill' Grid.Column='2' Background='#F1F5F3' BorderBrush='#DCE4DF' BorderThickness='1' CornerRadius='14' Padding='11,5' VerticalAlignment='Center'>
            <StackPanel Orientation='Horizontal' VerticalAlignment='Center'>
              <Ellipse x:Name='StatusDot' Width='8' Height='8' Fill='#94A3B8' Margin='0,0,6,0'/>
              <TextBlock x:Name='StatusLabel' Text='已停止' FontSize='12' FontWeight='SemiBold' Foreground='#475569'/>
            </StackPanel>
          </Border>
        </Grid>
      </Border>

      <!-- 2. Action Controls & Contextual Hint -->
      <Border Style='{StaticResource CardStyle}' Margin='0,0,0,10'>
        <StackPanel>
          <Grid>
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width='*'/>
              <ColumnDefinition Width='10'/>
              <ColumnDefinition Width='Auto'/>
              <ColumnDefinition Width='8'/>
              <ColumnDefinition Width='Auto'/>
            </Grid.ColumnDefinitions>
            <Button x:Name='PrimaryActionBtn' Grid.Column='0' Style='{StaticResource PrimaryButton}' Content='启动服务'/>
            <Button x:Name='OpenPanelBtn' Grid.Column='2' Style='{StaticResource SecondaryButton}' Content='打开面板' IsEnabled='False'/>
            <Button x:Name='RestartBtn' Grid.Column='4' Style='{StaticResource SecondaryButton}' Content='重启' IsEnabled='False'/>
          </Grid>

          <Border x:Name='HintBanner' Background='#EEF6F1' BorderBrush='#CDE3D5' BorderThickness='1' CornerRadius='10' Padding='12,9' Margin='0,12,0,0'>
            <Grid>
              <Grid.ColumnDefinitions>
                <ColumnDefinition Width='*'/>
                <ColumnDefinition Width='Auto'/>
              </Grid.ColumnDefinitions>
              <TextBlock x:Name='HintText' Grid.Column='0' Text='准备就绪' FontSize='12' Foreground='#1E4634' TextWrapping='Wrap' VerticalAlignment='Center' LineHeight='18'/>
              <Button x:Name='ApplyRestartBtn' Grid.Column='1' Style='{StaticResource SmallButton}' Content='应用并重启' Margin='10,0,0,0' Visibility='Collapsed'/>
            </Grid>
          </Border>

          <Border x:Name='ExtractPanel' Background='#F6FAF7' BorderBrush='#D4E6D9' BorderThickness='1' CornerRadius='10' Padding='12,9' Margin='0,8,0,0' Visibility='Collapsed'>
            <StackPanel>
              <Grid Margin='0,0,0,6'>
                <Grid.ColumnDefinitions>
                  <ColumnDefinition Width='*'/>
                  <ColumnDefinition Width='Auto'/>
                </Grid.ColumnDefinitions>
                <TextBlock x:Name='ExtractLabel' Grid.Column='0' Text='首次启动正在准备内置运行环境（后续启动秒开）…' FontSize='11.5' FontWeight='SemiBold' Foreground='#23533D'/>
                <TextBlock x:Name='ExtractPercent' Grid.Column='1' Text='0%' FontSize='11.5' FontWeight='SemiBold' FontFamily='Cascadia Mono, Consolas' Foreground='#2D6A4F'/>
              </Grid>
              <ProgressBar x:Name='ExtractBar' Height='6' Minimum='0' Maximum='100' Value='0' Foreground='#2D6A4F' Background='#DCEAE0' BorderThickness='0'/>
            </StackPanel>
          </Border>
        </StackPanel>
      </Border>

      <!-- 3. Port & LAN Sharing Settings -->
      <Border Style='{StaticResource CardStyle}' Margin='0,0,0,10'>
        <StackPanel>
          <TextBlock Text='服务与网络设置' FontSize='13' FontWeight='Bold' Foreground='#1D3228' Margin='0,0,0,10'/>

          <!-- Port Row -->
          <Grid Margin='0,0,0,10'>
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width='*'/>
              <ColumnDefinition Width='Auto'/>
            </Grid.ColumnDefinitions>
            <StackPanel Grid.Column='0' VerticalAlignment='Center'>
              <TextBlock Text='服务端口' FontSize='13' FontWeight='SemiBold' Foreground='#25382F'/>
              <TextBlock x:Name='PortCheckText' Text='范围 1024 - 65535，默认 3007' FontSize='11.5' Foreground='#64786D' Margin='0,2,0,0'/>
            </StackPanel>
            <Border Grid.Column='1' Background='#FAFBF9' BorderBrush='#CBD8CD' BorderThickness='1' CornerRadius='8' Width='104' Height='34' VerticalAlignment='Center'>
              <TextBox x:Name='PortInput' Text='3007' FontFamily='Cascadia Mono, Consolas' FontSize='14' FontWeight='SemiBold' Foreground='#162921' Background='Transparent' BorderThickness='0' VerticalContentAlignment='Center' HorizontalContentAlignment='Center' MaxLength='5'/>
            </Border>
          </Grid>

          <Border Height='1' Background='#EDF2EE' Margin='0,0,0,10'/>

          <!-- LAN Sharing Row -->
          <Grid Margin='0,0,0,10'>
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width='*'/>
              <ColumnDefinition Width='Auto'/>
            </Grid.ColumnDefinitions>
            <StackPanel Grid.Column='0' VerticalAlignment='Center'>
              <TextBlock Text='局域网共享' FontSize='13' FontWeight='SemiBold' Foreground='#25382F'/>
              <TextBlock x:Name='LanStateText' Text='当前仅本机访问（127.0.0.1），开启后允许同一局域网设备访问' FontSize='11.5' Foreground='#64786D' Margin='0,2,10,0' TextWrapping='Wrap'/>
            </StackPanel>
            <ToggleButton x:Name='LanToggle' Grid.Column='1' Style='{StaticResource SwitchToggle}' VerticalAlignment='Center'/>
          </Grid>

          <!-- Access Addresses Box -->
          <Border Background='#F7FAF7' BorderBrush='#E1EAE2' BorderThickness='1' CornerRadius='10' Padding='12,9' Margin='0,0,0,10'>
            <StackPanel>
              <Grid Margin='0,0,0,8'>
                <Grid.ColumnDefinitions>
                  <ColumnDefinition Width='68'/>
                  <ColumnDefinition Width='*'/>
                  <ColumnDefinition Width='Auto'/>
                </Grid.ColumnDefinitions>
                <TextBlock Grid.Column='0' Text='本机地址' FontSize='12' Foreground='#5B7065' VerticalAlignment='Center'/>
                <TextBox x:Name='LocalUrlBox' Grid.Column='1' Text='http://127.0.0.1:3007' IsReadOnly='True' Background='Transparent' BorderThickness='0' FontFamily='Cascadia Mono, Consolas' FontSize='12.5' Foreground='#1B4332' VerticalAlignment='Center'/>
                <Button x:Name='CopyLocalBtn' Grid.Column='2' Style='{StaticResource SmallButton}' Content='复制' Margin='8,0,0,0'/>
              </Grid>

              <Grid>
                <Grid.ColumnDefinitions>
                  <ColumnDefinition Width='68'/>
                  <ColumnDefinition Width='*'/>
                  <ColumnDefinition Width='Auto'/>
                </Grid.ColumnDefinitions>
                <TextBlock Grid.Column='0' Text='局域网' FontSize='12' Foreground='#5B7065' VerticalAlignment='Center'/>
                <TextBox x:Name='LanUrlBox' Grid.Column='1' Text='未开启局域网共享' IsReadOnly='True' Background='Transparent' BorderThickness='0' FontFamily='Cascadia Mono, Consolas' FontSize='12.5' Foreground='#7A8D82' VerticalAlignment='Center'/>
                <Button x:Name='CopyLanBtn' Grid.Column='2' Style='{StaticResource SmallButton}' Content='复制' Margin='8,0,0,0' IsEnabled='False'/>
              </Grid>
              <TextBlock x:Name='LanTipText' Text='提示：局域网设备访问被拦截时，请在 Windows 防火墙放行所选端口。' FontSize='11' Foreground='#6C7F74' Margin='0,7,0,0' Visibility='Collapsed' TextWrapping='Wrap'/>
            </StackPanel>
          </Border>

          <!-- Windows Native Notification Bridge -->
          <Grid Margin='0,0,0,10'>
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width='*'/>
              <ColumnDefinition Width='Auto'/>
              <ColumnDefinition Width='8'/>
              <ColumnDefinition Width='Auto'/>
            </Grid.ColumnDefinitions>
            <StackPanel Grid.Column='0' VerticalAlignment='Center'>
              <TextBlock Text='Windows 原生通知' FontSize='12.5' FontWeight='SemiBold' Foreground='#25382F'/>
              <TextBlock Text='将账号下线、重连、活动与日报同步推送到 Windows 通知中心' FontSize='11' Foreground='#64786D' Margin='0,1,8,0' TextWrapping='Wrap'/>
            </StackPanel>
            <Button x:Name='TestNotifyBtn' Grid.Column='1' Style='{StaticResource SmallButton}' Content='测试' VerticalAlignment='Center'/>
            <ToggleButton x:Name='NativeNotifyToggle' Grid.Column='3' Style='{StaticResource SwitchToggle}' IsChecked='True' VerticalAlignment='Center'/>
          </Grid>

          <!-- Minimize to Tray Toggle -->
          <Grid>
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width='*'/>
              <ColumnDefinition Width='Auto'/>
            </Grid.ColumnDefinitions>
            <TextBlock Grid.Column='0' Text='关闭窗口时最小化到系统托盘（保持后台运行）' FontSize='12' Foreground='#4B5E54' VerticalAlignment='Center'/>
            <ToggleButton x:Name='TrayToggle' Grid.Column='1' Style='{StaticResource SwitchToggle}' IsChecked='True' VerticalAlignment='Center'/>
          </Grid>
        </StackPanel>
      </Border>

      <!-- 4. Collapsible Runtime Logs -->
      <Border Style='{StaticResource CardStyle}' Padding='16,10' Margin='0,0,0,10'>
        <StackPanel>
          <Grid>
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width='Auto'/>
              <ColumnDefinition Width='*'/>
              <ColumnDefinition Width='Auto'/>
              <ColumnDefinition Width='6'/>
              <ColumnDefinition Width='Auto'/>
            </Grid.ColumnDefinitions>
            <TextBlock Grid.Column='0' Text='运行日志' FontSize='12.5' FontWeight='Bold' Foreground='#1D3228' VerticalAlignment='Center' Margin='0,0,10,0'/>
            <TextBlock x:Name='LatestLogPreview' Grid.Column='1' Text='暂无输出' FontSize='11.5' Foreground='#6B7F74' TextTrimming='CharacterEllipsis' VerticalAlignment='Center'/>
            <Button x:Name='ClearLogBtn' Grid.Column='2' Style='{StaticResource SmallButton}' Content='清空' Visibility='Collapsed'/>
            <Button x:Name='LogToggleBtn' Grid.Column='4' Style='{StaticResource SmallButton}' Content='展开日志'/>
          </Grid>

          <Border x:Name='LogPanelContainer' Background='#17211C' CornerRadius='8' Padding='8' Margin='0,10,0,0' Visibility='Collapsed'>
            <TextBox x:Name='LogTextBox' Height='148' IsReadOnly='True' Background='Transparent' BorderThickness='0' Foreground='#D7E7DC' FontFamily='Cascadia Mono, Consolas' FontSize='11.5' TextWrapping='Wrap' VerticalScrollBarVisibility='Auto' AcceptsReturn='True'/>
          </Border>
        </StackPanel>
      </Border>

      <!-- 5. Permanent Repository & Project Info -->
      <Border Style='{StaticResource CardStyle}' Padding='16,14'>
        <StackPanel>
          <Grid Margin='0,0,0,10'>
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width='*'/>
              <ColumnDefinition Width='Auto'/>
            </Grid.ColumnDefinitions>
            <StackPanel Grid.Column='0'>
              <TextBlock Text='项目与仓库信息' FontSize='12.5' FontWeight='Bold' Foreground='#1D3228'/>
              <TextBlock x:Name='RepoUrlText' Text='https://github.com/Foch0x97/Farm-Helper' FontFamily='Cascadia Mono, Consolas' FontSize='11.5' Foreground='#2D6A4F' Margin='0,3,0,0'/>
            </StackPanel>
          </Grid>

          <WrapPanel Orientation='Horizontal'>
            <Button x:Name='BtnRepo' Style='{StaticResource LinkPillButton}' Content='GitHub 永久仓库' Margin='0,0,8,6'/>
            <Button x:Name='BtnReleases' Style='{StaticResource LinkPillButton}' Content='最新版本下载' Margin='0,0,8,6'/>
            <Button x:Name='BtnDocs' Style='{StaticResource LinkPillButton}' Content='功能与部署文档' Margin='0,0,8,6'/>
            <Button x:Name='BtnDataDir' Style='{StaticResource LinkPillButton}' Content='打开数据目录' Margin='0,0,0,6'/>
          </WrapPanel>

          <TextBlock x:Name='FooterMetaText' Text='非商业使用许可 · 仅供个人学习与研究 · 数据保存在程序同级 data/ 目录' FontSize='11' Foreground='#73877C' Margin='0,4,0,0'/>
        </StackPanel>
      </Border>

    </StackPanel>
  </ScrollViewer>
</Grid>";
        }

        private void BuildUi()
        {
            Title = LauncherMeta.AppName + " · 启动器 v" + LauncherMeta.Version;
            Width = 540;
            Height = 824;
            MinWidth = 480;
            MinHeight = 760;
            ResizeMode = ResizeMode.CanMinimize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            FontFamily = new System.Windows.Media.FontFamily("Microsoft YaHei UI, Microsoft YaHei, Segoe UI");
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Display);

            try
            {
                Icon = LoadEmbeddedIcon();
            }
            catch { }

            var root = (Grid)XamlReader.Parse(GetLayoutXaml());
            Content = root;

            _brandIconImg = (System.Windows.Controls.Image)root.FindName("BrandIconImg");
            _versionBadgeText = (TextBlock)root.FindName("VersionBadgeText");
            _statusPill = (Border)root.FindName("StatusPill");
            _statusDot = (System.Windows.Shapes.Ellipse)root.FindName("StatusDot");
            _statusLabel = (TextBlock)root.FindName("StatusLabel");
            _primaryActionBtn = (Button)root.FindName("PrimaryActionBtn");
            _openPanelBtn = (Button)root.FindName("OpenPanelBtn");
            _restartBtn = (Button)root.FindName("RestartBtn");
            _hintBanner = (Border)root.FindName("HintBanner");
            _hintText = (TextBlock)root.FindName("HintText");
            _applyRestartBtn = (Button)root.FindName("ApplyRestartBtn");
            _extractPanel = (Border)root.FindName("ExtractPanel");
            _extractLabel = (TextBlock)root.FindName("ExtractLabel");
            _extractPercent = (TextBlock)root.FindName("ExtractPercent");
            _extractBar = (ProgressBar)root.FindName("ExtractBar");
            _portInput = (TextBox)root.FindName("PortInput");
            _portCheckText = (TextBlock)root.FindName("PortCheckText");
            _lanToggle = (ToggleButton)root.FindName("LanToggle");
            _lanStateText = (TextBlock)root.FindName("LanStateText");
            _localUrlBox = (TextBox)root.FindName("LocalUrlBox");
            _copyLocalBtn = (Button)root.FindName("CopyLocalBtn");
            _lanUrlBox = (TextBox)root.FindName("LanUrlBox");
            _copyLanBtn = (Button)root.FindName("CopyLanBtn");
            _lanTipText = (TextBlock)root.FindName("LanTipText");
            _trayToggle = (ToggleButton)root.FindName("TrayToggle");
            _nativeNotifyToggle = (ToggleButton)root.FindName("NativeNotifyToggle");
            _testNotifyBtn = (Button)root.FindName("TestNotifyBtn");
            _logToggleBtn = (Button)root.FindName("LogToggleBtn");
            _clearLogBtn = (Button)root.FindName("ClearLogBtn");
            _latestLogPreview = (TextBlock)root.FindName("LatestLogPreview");
            _logPanelContainer = (Border)root.FindName("LogPanelContainer");
            _logTextBox = (TextBox)root.FindName("LogTextBox");
            _repoUrlText = (TextBlock)root.FindName("RepoUrlText");
            _btnRepo = (Button)root.FindName("BtnRepo");
            _btnReleases = (Button)root.FindName("BtnReleases");
            _btnDocs = (Button)root.FindName("BtnDocs");
            _btnDataDir = (Button)root.FindName("BtnDataDir");
            _footerMetaText = (TextBlock)root.FindName("FooterMetaText");

            _versionBadgeText.Text = "v" + LauncherMeta.Version;
            _repoUrlText.Text = LauncherMeta.RepoUrl;
            _footerMetaText.Text = "仅供个人非商业使用 · 内核 " + LauncherMeta.Version + " · 面板 " + LauncherMeta.WebVersion + " · 数据位于同级 data/ 目录";

            try
            {
                _brandIconImg.Source = LoadEmbeddedIcon();
            }
            catch { }

            _primaryActionBtn.Click += delegate
            {
                if (_state == ServiceState.Running || _state == ServiceState.Starting)
                    StopService();
                else
                    StartService();
            };
            _openPanelBtn.Click += delegate { OpenPanel(); };
            _restartBtn.Click += delegate { RestartService(); };
            _applyRestartBtn.Click += delegate { RestartService(); };

            _portInput.PreviewTextInput += delegate(object s, TextCompositionEventArgs e)
            {
                for (int i = 0; i < e.Text.Length; i++)
                {
                    if (!char.IsDigit(e.Text[i])) { e.Handled = true; return; }
                }
            };
            _portInput.TextChanged += delegate { OnSettingsChanged(); };
            _lanToggle.Checked += delegate { OnSettingsChanged(); };
            _lanToggle.Unchecked += delegate { OnSettingsChanged(); };
            _trayToggle.Checked += delegate { _config.minimizeToTray = true; SaveConfig(); };
            _trayToggle.Unchecked += delegate { _config.minimizeToTray = false; SaveConfig(); };
            _nativeNotifyToggle.Checked += delegate { _config.nativeNotifications = true; SaveConfig(); SetHint("info", "已开启 Windows 原生通知：面板通知将自动推送到系统通知中心。"); };
            _nativeNotifyToggle.Unchecked += delegate { _config.nativeNotifications = false; SaveConfig(); SetHint("info", "已关闭 Windows 原生通知（不影响面板内通知中心与外部推送渠道）。"); };
            _testNotifyBtn.Click += delegate { SendTestNativeNotification(); };

            _copyLocalBtn.Click += delegate { CopyText(_localUrlBox.Text); };
            _copyLanBtn.Click += delegate { CopyText(_lanUrlBox.Text); };

            _logToggleBtn.Click += delegate { ToggleLogs(); };
            _clearLogBtn.Click += delegate
            {
                _logLines.Clear();
                _logTextBox.Text = "";
                _latestLogPreview.Text = "日志已清空";
            };

            _btnRepo.Click += delegate { OpenUrl(LauncherMeta.RepoUrl); };
            _btnReleases.Click += delegate { OpenUrl(LauncherMeta.ReleasesUrl); };
            _btnDocs.Click += delegate { OpenUrl(LauncherMeta.DocsUrl); };
            _btnDataDir.Click += delegate { OpenDataDirectory(); };

            Closing += OnWindowClosing;
            Closed += OnWindowClosed;
        }

        private ImageSource LoadEmbeddedIcon()
        {
            var asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream("FarmHelper.icon.png"))
            {
                if (stream == null) return null;
                var bmp = new BitmapImage();
                bmp.BeginInit();
                bmp.CacheOption = BitmapCacheOption.OnLoad;
                bmp.StreamSource = stream;
                bmp.EndInit();
                bmp.Freeze();
                return bmp;
            }
        }

        private void SetupTrayIcon()
        {
            _trayIcon = new WinForms.NotifyIcon();
            try
            {
                _trayIcon.Icon = System.Drawing.Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            }
            catch
            {
                _trayIcon.Icon = SystemIcons.Application;
            }
            _trayIcon.Text = LauncherMeta.AppName + " v" + LauncherMeta.Version;
            _trayIcon.Visible = true;
            _trayIcon.DoubleClick += delegate { Dispatcher.Invoke(new Action(RestoreFromTray)); };

            var menu = new WinForms.ContextMenuStrip();
            menu.Items.Add("显示启动器窗口", null, delegate { Dispatcher.Invoke(new Action(RestoreFromTray)); });
            menu.Items.Add("打开 Web 管理面板", null, delegate { Dispatcher.Invoke(new Action(OpenPanel)); });
            menu.Items.Add(new WinForms.ToolStripSeparator());
            _trayToggleItem = new WinForms.ToolStripMenuItem("启动服务", null, delegate
            {
                Dispatcher.Invoke(new Action(delegate
                {
                    if (_state == ServiceState.Running || _state == ServiceState.Starting) StopService();
                    else StartService();
                }));
            });
            menu.Items.Add(_trayToggleItem);
            menu.Items.Add(new WinForms.ToolStripSeparator());
            menu.Items.Add("退出程序（停止服务）", null, delegate
            {
                Dispatcher.Invoke(new Action(ExitApplication));
            });
            _trayIcon.ContextMenuStrip = menu;
        }

        private void RestoreFromTray()
        {
            Show();
            WindowState = WindowState.Normal;
            Activate();
            Topmost = true;
            Topmost = false;
        }

        public void BringToFrontFromExternal()
        {
            Dispatcher.Invoke(new Action(RestoreFromTray));
        }

        private void OnWindowClosing(object sender, System.ComponentModel.CancelEventArgs e)
        {
            if (!_isClosingForExit && _config.minimizeToTray && _state == ServiceState.Running)
            {
                e.Cancel = true;
                Hide();
                if (!_trayHintShown)
                {
                    _trayHintShown = true;
                    DispatchNativeNotification(LauncherMeta.AppName, "服务仍在后台运行，可在任务栏右下角托盘图标重新打开窗口或彻底退出。", "后台运行", true);
                }
                return;
            }
            StopServiceSync();
        }

        private void OnWindowClosed(object sender, EventArgs e)
        {
            try
            {
                if (_uptimeTimer != null) _uptimeTimer.Stop();
                if (_notificationWatcher != null)
                {
                    _notificationWatcher.Dispose();
                    _notificationWatcher = null;
                }
                if (_trayIcon != null)
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                    _trayIcon = null;
                }
                if (_job != null)
                {
                    _job.Dispose();
                    _job = null;
                }
            }
            catch { }
        }

        private void ExitApplication()
        {
            _isClosingForExit = true;
            StopServiceSync();
            Close();
        }

        private LauncherConfig LoadConfig()
        {
            try
            {
                if (File.Exists(_configPath))
                {
                    string json = File.ReadAllText(_configPath, Encoding.UTF8);
                    var serializer = new JavaScriptSerializer();
                    var parsed = serializer.Deserialize<LauncherConfig>(json);
                    if (parsed != null)
                    {
                        if (parsed.port < 1024 || parsed.port > 65535) parsed.port = 3007;
                        return parsed;
                    }
                }
            }
            catch { }
            return new LauncherConfig();
        }

        private void SaveConfig()
        {
            try
            {
                var serializer = new JavaScriptSerializer();
                File.WriteAllText(_configPath, serializer.Serialize(_config), Encoding.UTF8);
            }
            catch { }
        }

        private void ApplyConfigToUi()
        {
            _suppressInputEvents = true;
            try
            {
                _portInput.Text = _config.port.ToString();
                _lanToggle.IsChecked = _config.lanShare;
                _trayToggle.IsChecked = _config.minimizeToTray;
                _nativeNotifyToggle.IsChecked = _config.nativeNotifications;
            }
            finally
            {
                _suppressInputEvents = false;
            }
            RefreshAddressDisplay();
        }

        private void OnSettingsChanged()
        {
            if (_suppressInputEvents) return;

            int parsedPort;
            bool validPort = int.TryParse((_portInput.Text ?? "").Trim(), out parsedPort) && parsedPort >= 1024 && parsedPort <= 65535;
            if (!validPort)
            {
                _portCheckText.Text = "请输入 1024 - 65535 之间的有效端口号";
                _portCheckText.Foreground = BrushOf("#DC2626");
            }
            else
            {
                _config.port = parsedPort;
                _portCheckText.Text = "范围 1024 - 65535，默认 3007（已自动保存）";
                _portCheckText.Foreground = BrushOf("#64786D");
            }

            _config.lanShare = _lanToggle.IsChecked == true;
            SaveConfig();
            RefreshAddressDisplay();

            if (_state == ServiceState.Running)
            {
                bool changed = (_config.port != _runningPort) || (_config.lanShare != _runningLanShare);
                if (changed && validPort)
                {
                    SetHint("warn", "端口或局域网共享设置已修改，点击右侧「应用并重启」立即生效。", true);
                }
                else if (validPort)
                {
                    ShowRunningHint();
                }
            }
        }

        private void RefreshAddressDisplay()
        {
            int displayPort = _config.port >= 1024 && _config.port <= 65535 ? _config.port : 3007;
            _localUrlBox.Text = "http://127.0.0.1:" + displayPort;

            if (_config.lanShare)
            {
                string lanIp = DetectLanIpv4();
                _lanStateText.Text = "已开启局域网共享（0.0.0.0），同一局域网设备可通过下方地址访问";
                _lanUrlBox.Text = string.IsNullOrEmpty(lanIp)
                    ? "http://<本机局域网IP>:" + displayPort
                    : "http://" + lanIp + ":" + displayPort;
                _lanUrlBox.Foreground = BrushOf("#1B4332");
                _copyLanBtn.IsEnabled = !string.IsNullOrEmpty(lanIp);
                _lanTipText.Visibility = Visibility.Visible;
            }
            else
            {
                _lanStateText.Text = "当前仅本机访问（127.0.0.1），开启后允许同一局域网设备访问";
                _lanUrlBox.Text = "未开启局域网共享";
                _lanUrlBox.Foreground = BrushOf("#7A8D82");
                _copyLanBtn.IsEnabled = false;
                _lanTipText.Visibility = Visibility.Collapsed;
            }
        }

        private static string DetectLanIpv4()
        {
            try
            {
                foreach (NetworkInterface ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                        ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                    string desc = (ni.Description ?? "").ToLowerInvariant();
                    if (desc.Contains("virtual") || desc.Contains("hyper-v") || desc.Contains("wsl") || desc.Contains("vmware") || desc.Contains("vethernet"))
                        continue;

                    IPInterfaceProperties props = ni.GetIPProperties();
                    foreach (UnicastIPAddressInformation addr in props.UnicastAddresses)
                    {
                        if (addr.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(addr.Address))
                        {
                            string ip = addr.Address.ToString();
                            if (!ip.StartsWith("169.254.")) return ip;
                        }
                    }
                }
                // Fallback: any active non-loopback IPv4
                foreach (IPAddress addr in Dns.GetHostEntry(Dns.GetHostName()).AddressList)
                {
                    if (addr.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(addr))
                    {
                        string ip = addr.ToString();
                        if (!ip.StartsWith("169.254.")) return ip;
                    }
                }
            }
            catch { }
            return "";
        }

        private static bool IsPortAvailable(int port, bool lanShare)
        {
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(lanShare ? IPAddress.Any : IPAddress.Loopback, port);
                listener.Start();
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (listener != null)
                {
                    try { listener.Stop(); } catch { }
                }
            }
        }

        private void BeginPayloadExtraction(bool autoStartWhenDone)
        {
            if (_embeddedPayload == null) return;
            if (autoStartWhenDone) _startAfterExtract = true;
            if (_isExtractingPayload)
            {
                if (autoStartWhenDone)
                {
                    SetHint("warn", "首次启动正在解压内置运行环境，完成后将自动启动服务（后续启动秒开）…");
                }
                return;
            }

            _isExtractingPayload = true;
            _extractError = "";
            _extractPanel.Visibility = Visibility.Visible;
            _extractBar.Value = 0;
            _extractPercent.Text = "0%";
            _extractLabel.Text = "首次启动正在准备内置运行环境（耗时约 3～10 秒，后续启动秒开）…";
            AppendLog("[启动器] 检测到单文件版首次启动，正在准备内置运行环境至 " + _embeddedPayload.CacheDir);

            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    EmbeddedPayloadManager.EnsureExtracted(_embeddedPayload, delegate(int pct)
                    {
                        Dispatcher.BeginInvoke(new Action(delegate
                        {
                            _extractBar.Value = pct;
                            _extractPercent.Text = pct + "%";
                        }));
                    });

                    Dispatcher.BeginInvoke(new Action(delegate
                    {
                        _isExtractingPayload = false;
                        _extractPanel.Visibility = Visibility.Collapsed;
                        AppendLog("[启动器] 内置运行环境准备完成，后续启动将直接秒开。");
                        if (_startAfterExtract)
                        {
                            _startAfterExtract = false;
                            StartService();
                        }
                        else if (_state == ServiceState.Stopped)
                        {
                            SetHint("success", "内置运行环境已准备就绪，点击「启动服务」即可启动管理面板（后续启动将秒开）。");
                        }
                    }));
                }
                catch (Exception ex)
                {
                    Dispatcher.BeginInvoke(new Action(delegate
                    {
                        _isExtractingPayload = false;
                        _startAfterExtract = false;
                        _extractError = ex.Message;
                        _extractPanel.Visibility = Visibility.Collapsed;
                        UpdateStateUi(ServiceState.Error);
                        SetHint("error", "首次准备内置运行环境失败：" + ex.Message + "。请检查磁盘空间或杀毒软件拦截后重试。");
                        AppendLog("[启动器] 解压内置运行环境失败：" + ex.Message);
                    }));
                }
            });
        }

        private bool ResolveServerCommand(out string fileName, out string arguments, out string workingDir, out string errorMsg)
        {
            fileName = "";
            arguments = "";
            workingDir = "";
            errorMsg = "";

            // Priority 1: Single-file extracted runtime cache (%LOCALAPPDATA%\FarmHelper\runtime-cache\<ver>-<sha>)
            if (_embeddedPayload != null && EmbeddedPayloadManager.IsReady(_embeddedPayload))
            {
                string cachedNode = Path.Combine(_embeddedPayload.CacheDir, "runtime", "node.exe");
                string cachedCoreDir = Path.Combine(_embeddedPayload.CacheDir, "core");
                string cachedClient = Path.Combine(cachedCoreDir, "client.js");
                if (File.Exists(cachedNode) && File.Exists(cachedClient))
                {
                    fileName = cachedNode;
                    arguments = "\"" + cachedClient + "\"";
                    workingDir = cachedCoreDir;
                    return true;
                }
            }

            // Priority 2: Companion portable layout (<exeDir>\app\runtime\node.exe + <exeDir>\app\core\client.js)
            string bundledNode = Path.Combine(_baseDir, "app", "runtime", "node.exe");
            string bundledCoreDir = Path.Combine(_baseDir, "app", "core");
            string bundledClient = Path.Combine(bundledCoreDir, "client.js");
            if (File.Exists(bundledNode) && File.Exists(bundledClient))
            {
                fileName = bundledNode;
                arguments = "\"" + bundledClient + "\"";
                workingDir = bundledCoreDir;
                return true;
            }

            // Priority 3: Repo / development layout (<exeDir>\core\client.js)
            string localCoreDir = Path.Combine(_baseDir, "core");
            string localClient = Path.Combine(localCoreDir, "client.js");
            if (File.Exists(localClient))
            {
                fileName = "node.exe";
                arguments = "\"" + localClient + "\"";
                workingDir = localCoreDir;
                return true;
            }

            errorMsg = "未找到可用的内置运行环境，请重新下载完整的单文件版 Farm-Helper.exe。";
            return false;
        }

        private void StartService()
        {
            if (_state == ServiceState.Running || _state == ServiceState.Starting) return;

            int port;
            if (!int.TryParse((_portInput.Text ?? "").Trim(), out port) || port < 1024 || port > 65535)
            {
                SetHint("error", "端口号无效，请输入 1024 - 65535 之间的数字。");
                return;
            }
            _config.port = port;
            _config.lanShare = _lanToggle.IsChecked == true;
            SaveConfig();
            RefreshAddressDisplay();

            if (_embeddedPayload != null && !EmbeddedPayloadManager.IsReady(_embeddedPayload))
            {
                BeginPayloadExtraction(true);
                return;
            }

            if (!IsPortAvailable(_config.port, _config.lanShare))
            {
                UpdateStateUi(ServiceState.Error);
                SetHint("error", "端口 " + _config.port + " 已被其他程序占用，请更换端口后重试。");
                AppendLog("[启动器] 端口 " + _config.port + " 已被占用，取消启动。");
                return;
            }

            string exeFile, args, workDir, resolveErr;
            if (!ResolveServerCommand(out exeFile, out args, out workDir, out resolveErr))
            {
                UpdateStateUi(ServiceState.Error);
                SetHint("error", resolveErr);
                AppendLog("[启动器] " + resolveErr);
                return;
            }

            try
            {
                Directory.CreateDirectory(_dataDir);
                Directory.CreateDirectory(_runtimeDir);

                var psi = new ProcessStartInfo();
                psi.FileName = exeFile;
                psi.Arguments = args;
                psi.WorkingDirectory = workDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardInput = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;

                psi.EnvironmentVariables["NODE_ENV"] = "production";
                psi.EnvironmentVariables["TZ"] = "Asia/Shanghai";
                psi.EnvironmentVariables["ADMIN_PORT"] = _config.port.ToString();
                psi.EnvironmentVariables["ADMIN_HOST"] = _config.lanShare ? "0.0.0.0" : "127.0.0.1";
                psi.EnvironmentVariables["FARM_DATA_DIR"] = _dataDir;
                psi.EnvironmentVariables["FARM_RUNTIME_DIR"] = _runtimeDir;
                psi.EnvironmentVariables["FARM_LAUNCHER_MANAGED"] = "1";

                var proc = new Process();
                proc.StartInfo = psi;
                proc.EnableRaisingEvents = true;
                proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data)) AppendLog(e.Data);
                };
                proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data)) AppendLog("[ERR] " + e.Data);
                };
                proc.Exited += delegate
                {
                    Dispatcher.BeginInvoke(new Action(delegate
                    {
                        if (_serverProc == proc)
                        {
                            int code = 0;
                            try { code = proc.ExitCode; } catch { }
                            _serverProc = null;
                            if (_state != ServiceState.Stopping && _state != ServiceState.Stopped)
                            {
                                UpdateStateUi(ServiceState.Error);
                                SetHint("error", "后台服务异常退出（退出码 " + code + "），可展开下方运行日志排查原因。");
                                AppendLog("[启动器] 后台服务退出，退出码=" + code);
                            }
                            else
                            {
                                UpdateStateUi(ServiceState.Stopped);
                                SetHint("info", "服务已停止。你可以随时调整端口或共享选项后重新启动。");
                            }
                        }
                    }));
                };

                _runningPort = _config.port;
                _runningLanShare = _config.lanShare;
                _consecutiveHttpProbeFailures = 0;
                UpdateStateUi(ServiceState.Starting);
                SetHint("info", "正在启动本地管理面板（端口 " + _runningPort + "），请稍候…");
                AppendLog("[启动器] 正在启动服务：ADMIN_HOST=" + (_runningLanShare ? "0.0.0.0" : "127.0.0.1") + " ADMIN_PORT=" + _runningPort);

                proc.Start();
                _job.AddProcess(proc);
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                _serverProc = proc;

                ProbeReadinessAsync(proc, _runningPort);
            }
            catch (Exception ex)
            {
                UpdateStateUi(ServiceState.Error);
                SetHint("error", "启动失败：" + ex.Message);
                AppendLog("[启动器] 启动异常：" + ex.Message);
            }
        }

        private void ProbeReadinessAsync(Process expectedProc, int port)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                string probeUrl = "http://127.0.0.1:" + port + "/version.json";
                DateTime deadline = DateTime.UtcNow.AddSeconds(25);
                while (DateTime.UtcNow < deadline)
                {
                    if (_serverProc != expectedProc || expectedProc.HasExited) return;
                    bool isReady = false;
                    try
                    {
                        var req = (HttpWebRequest)WebRequest.Create(probeUrl);
                        req.Method = "GET";
                        req.Timeout = 1000;
                        req.ReadWriteTimeout = 1000;
                        using (var resp = (HttpWebResponse)req.GetResponse())
                        {
                            if ((int)resp.StatusCode >= 200 && (int)resp.StatusCode < 500) isReady = true;
                        }
                    }
                    catch (WebException wex)
                    {
                        if (wex.Response != null)
                        {
                            isReady = true;
                            try { wex.Response.Close(); } catch { }
                        }
                    }
                    catch { }

                    if (isReady)
                    {
                        Dispatcher.BeginInvoke(new Action(delegate
                        {
                            if (_serverProc == expectedProc && _state == ServiceState.Starting)
                            {
                                _startedAtUtc = DateTime.UtcNow;
                                UpdateStateUi(ServiceState.Running);
                                ShowRunningHint();
                                AppendLog("[启动器] 服务就绪：http://127.0.0.1:" + port);
                            }
                        }));
                        return;
                    }
                    Thread.Sleep(250);
                }

                Dispatcher.BeginInvoke(new Action(delegate
                {
                    if (_serverProc == expectedProc && _state == ServiceState.Starting)
                    {
                        _startedAtUtc = DateTime.UtcNow;
                        UpdateStateUi(ServiceState.Running);
                        SetHint("warn", "服务进程已运行，但健康检查响应较慢，可展开日志查看进度或点击「打开面板」确认。");
                    }
                }));
            });
        }

        private void ShowRunningHint()
        {
            if (_runningLanShare)
            {
                SetHint("success", "服务运行中（已开启局域网共享）。本机与同局域网设备均可访问，首次登录默认 admin / admin。");
            }
            else
            {
                SetHint("success", "服务运行中（仅本机 127.0.0.1:" + _runningPort + "）。首次登录默认账号 admin / admin。");
            }
        }

        private void StopService()
        {
            if (_serverProc == null)
            {
                UpdateStateUi(ServiceState.Stopped);
                SetHint("info", "服务已停止。");
                return;
            }
            UpdateStateUi(ServiceState.Stopping);
            SetHint("info", "正在停止服务并清理后台工作进程…");
            AppendLog("[启动器] 正在停止服务…");

            Process proc = _serverProc;
            ThreadPool.QueueUserWorkItem(delegate
            {
                TerminateProcessTree(proc);
                Dispatcher.BeginInvoke(new Action(delegate
                {
                    if (_serverProc == proc) _serverProc = null;
                    UpdateStateUi(ServiceState.Stopped);
                    SetHint("info", "服务已停止。");
                    AppendLog("[启动器] 服务已停止。");
                }));
            });
        }

        private void StopServiceSync()
        {
            Process proc = _serverProc;
            _serverProc = null;
            if (proc != null)
            {
                _state = ServiceState.Stopping;
                TerminateProcessTree(proc);
            }
        }

        private static void TerminateProcessTree(Process proc)
        {
            if (proc == null) return;
            try
            {
                if (!proc.HasExited)
                {
                    // 1. Prefer graceful shutdown over redirected stdin so SQLite releases .lock cleanly
                    try
                    {
                        if (proc.StartInfo != null && proc.StartInfo.RedirectStandardInput)
                        {
                            proc.StandardInput.WriteLine("shutdown");
                            proc.StandardInput.Flush();
                            proc.StandardInput.Close();
                        }
                    }
                    catch { }

                    if (proc.WaitForExit(4500))
                    {
                        return;
                    }

                    // 2. Fallback: force-kill full process tree only if graceful shutdown timed out
                    var killer = new ProcessStartInfo();
                    killer.FileName = "taskkill.exe";
                    killer.Arguments = "/PID " + proc.Id + " /T /F";
                    killer.CreateNoWindow = true;
                    killer.UseShellExecute = false;
                    using (var kp = Process.Start(killer))
                    {
                        if (kp != null) kp.WaitForExit(3000);
                    }
                    if (!proc.HasExited)
                    {
                        try { proc.Kill(); } catch { }
                    }
                    proc.WaitForExit(2000);
                }
            }
            catch { }
        }

        private void RestartService()
        {
            if (_state == ServiceState.Stopping) return;
            UpdateStateUi(ServiceState.Stopping);
            SetHint("info", "正在应用新配置并重启服务…");
            Process proc = _serverProc;
            ThreadPool.QueueUserWorkItem(delegate
            {
                TerminateProcessTree(proc);
                Thread.Sleep(250);
                Dispatcher.BeginInvoke(new Action(delegate
                {
                    _serverProc = null;
                    _state = ServiceState.Stopped;
                    StartService();
                }));
            });
        }

        private void UpdateStateUi(ServiceState next)
        {
            _state = next;
            switch (next)
            {
                case ServiceState.Stopped:
                    _statusPill.Background = BrushOf("#F1F5F3");
                    _statusPill.BorderBrush = BrushOf("#DCE4DF");
                    _statusDot.Fill = BrushOf("#94A3B8");
                    _statusLabel.Text = "已停止";
                    _statusLabel.Foreground = BrushOf("#475569");
                    _primaryActionBtn.Content = "启动服务";
                    _primaryActionBtn.Background = BrushOf("#2D6A4F");
                    _primaryActionBtn.IsEnabled = true;
                    _openPanelBtn.IsEnabled = false;
                    _restartBtn.IsEnabled = false;
                    _applyRestartBtn.Visibility = Visibility.Collapsed;
                    if (_trayToggleItem != null) _trayToggleItem.Text = "启动服务";
                    break;

                case ServiceState.Starting:
                    _statusPill.Background = BrushOf("#FEF3C7");
                    _statusPill.BorderBrush = BrushOf("#FDE68A");
                    _statusDot.Fill = BrushOf("#D97706");
                    _statusLabel.Text = "启动中…";
                    _statusLabel.Foreground = BrushOf("#92400E");
                    _primaryActionBtn.Content = "取消启动";
                    _primaryActionBtn.Background = BrushOf("#B45309");
                    _primaryActionBtn.IsEnabled = true;
                    _openPanelBtn.IsEnabled = false;
                    _restartBtn.IsEnabled = false;
                    _applyRestartBtn.Visibility = Visibility.Collapsed;
                    if (_trayToggleItem != null) _trayToggleItem.Text = "停止服务";
                    break;

                case ServiceState.Running:
                    _statusPill.Background = BrushOf("#E8F5ED");
                    _statusPill.BorderBrush = BrushOf("#BBE0C9");
                    _statusDot.Fill = BrushOf("#16A34A");
                    _statusLabel.Text = "运行中 00:00:00";
                    _statusLabel.Foreground = BrushOf("#166534");
                    _primaryActionBtn.Content = "停止服务";
                    _primaryActionBtn.Background = BrushOf("#C53030");
                    _primaryActionBtn.IsEnabled = true;
                    _openPanelBtn.IsEnabled = true;
                    _restartBtn.IsEnabled = true;
                    if (_trayToggleItem != null) _trayToggleItem.Text = "停止服务";
                    break;

                case ServiceState.Stopping:
                    _statusPill.Background = BrushOf("#F1F5F3");
                    _statusPill.BorderBrush = BrushOf("#DCE4DF");
                    _statusDot.Fill = BrushOf("#94A3B8");
                    _statusLabel.Text = "停止中…";
                    _statusLabel.Foreground = BrushOf("#475569");
                    _primaryActionBtn.Content = "正在停止…";
                    _primaryActionBtn.IsEnabled = false;
                    _openPanelBtn.IsEnabled = false;
                    _restartBtn.IsEnabled = false;
                    _applyRestartBtn.Visibility = Visibility.Collapsed;
                    break;

                case ServiceState.Error:
                    _statusPill.Background = BrushOf("#FEE2E2");
                    _statusPill.BorderBrush = BrushOf("#FECACA");
                    _statusDot.Fill = BrushOf("#DC2626");
                    _statusLabel.Text = "启动异常";
                    _statusLabel.Foreground = BrushOf("#991B1B");
                    _primaryActionBtn.Content = "重新启动";
                    _primaryActionBtn.Background = BrushOf("#2D6A4F");
                    _primaryActionBtn.IsEnabled = true;
                    _openPanelBtn.IsEnabled = false;
                    _restartBtn.IsEnabled = false;
                    _applyRestartBtn.Visibility = Visibility.Collapsed;
                    if (_trayToggleItem != null) _trayToggleItem.Text = "启动服务";
                    break;
            }
        }

        private void OnPanelNotificationArrived(PanelNotificationItem item)
        {
            if (item == null || !_config.nativeNotifications) return;
            string category = "事件提醒";
            if (item.Type == "offline") category = "账号下线";
            else if (item.Type == "renewal") category = "重新授权";

            string title = string.IsNullOrEmpty(item.Title) ? LauncherMeta.AppName : item.Title;
            string body = item.Text ?? "";
            DispatchNativeNotification(title, body, LauncherMeta.AppName + " · " + category, false);
            AppendLog("[原生通知] 已推送至 Windows 通知中心：" + title);
        }

        private void SendTestNativeNotification()
        {
            string err;
            bool ok = WindowsNativeNotifier.ShowToast(
                "Windows 原生通知已连接",
                "账号下线、微信重新授权、活动截止与运行日报将自动推送至 Windows 系统通知中心。",
                LauncherMeta.AppName + " · 通知测试",
                out err);
            if (ok)
            {
                SetHint("success", "已发送测试通知到 Windows 通知中心，请在右下角弹窗或系统通知栏查看。");
                AppendLog("[原生通知] 测试通知已发送至 Windows 通知中心。");
            }
            else
            {
                if (_trayIcon != null)
                {
                    _trayIcon.ShowBalloonTip(3000, LauncherMeta.AppName, "通知测试：账号下线与活动提醒将在此提示。", WinForms.ToolTipIcon.Info);
                }
                SetHint("warn", "原生 Toast 通道受限（" + err + "），已自动回退至托盘气泡提醒。");
                AppendLog("[原生通知] WinRT Toast 回退托盘气泡：" + err);
            }
        }

        private void DispatchNativeNotification(string title, string body, string attribution, bool allowFallbackAlways)
        {
            string err;
            bool ok = WindowsNativeNotifier.ShowToast(title, body, attribution, out err);
            if (!ok && (allowFallbackAlways || _config.nativeNotifications) && _trayIcon != null)
            {
                try
                {
                    _trayIcon.ShowBalloonTip(3500, title, string.IsNullOrEmpty(body) ? title : body, WinForms.ToolTipIcon.Info);
                }
                catch { }
            }
        }

        private void OnTick(object sender, EventArgs e)
        {
            if (_state == ServiceState.Running)
            {
                TimeSpan elapsed = DateTime.UtcNow - _startedAtUtc;
                if (elapsed.TotalSeconds < 0) elapsed = TimeSpan.Zero;
                string hh = ((int)elapsed.TotalHours).ToString("D2");
                string mm = elapsed.Minutes.ToString("D2");
                string ss = elapsed.Seconds.ToString("D2");
                _statusLabel.Text = "运行中 " + hh + ":" + mm + ":" + ss;

                _pollTickCounter++;
                if (_pollTickCounter % 2 == 0 && _notificationWatcher != null)
                {
                    ThreadPool.QueueUserWorkItem(delegate { _notificationWatcher.PollNow(); });
                }
                if (_pollTickCounter % 15 == 0 && _serverProc != null)
                {
                    CheckRunningHttpHealthAsync(_serverProc, _runningPort);
                }
            }
        }

        private void CheckRunningHttpHealthAsync(Process expectedProc, int port)
        {
            if (Interlocked.CompareExchange(ref _httpProbeInFlight, 1, 0) != 0) return;
            ThreadPool.QueueUserWorkItem(delegate
            {
                bool ok = false;
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/version.json");
                    req.Method = "GET";
                    req.Timeout = 2500;
                    req.ReadWriteTimeout = 2500;
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    {
                        if ((int)resp.StatusCode >= 200 && (int)resp.StatusCode < 500) ok = true;
                    }
                }
                catch { }
                finally
                {
                    Interlocked.Exchange(ref _httpProbeInFlight, 0);
                }

                Dispatcher.BeginInvoke(new Action(delegate
                {
                    if (_serverProc != expectedProc || _state != ServiceState.Running) return;
                    if (ok)
                    {
                        if (_consecutiveHttpProbeFailures >= 2)
                        {
                            _consecutiveHttpProbeFailures = 0;
                            ShowRunningHint();
                            AppendLog("[启动器] 面板 HTTP 响应已恢复正常。");
                        }
                        else
                        {
                            _consecutiveHttpProbeFailures = 0;
                        }
                    }
                    else
                    {
                        _consecutiveHttpProbeFailures++;
                        if (_consecutiveHttpProbeFailures == 2)
                        {
                            SetHint("warn", "检测到面板 HTTP 响应超时，可展开日志排查或点击「重启」恢复。");
                            AppendLog("[启动器] 警告：连续 2 次 HTTP 健康检查超时（端口 " + port + "）。");
                        }
                    }
                }));
            });
        }

        private void SetHint(string tone, string message, bool showApplyBtn = false)
        {
            _hintText.Text = message;
            _applyRestartBtn.Visibility = showApplyBtn ? Visibility.Visible : Visibility.Collapsed;

            if (tone == "success")
            {
                _hintBanner.Background = BrushOf("#EAF6EE");
                _hintBanner.BorderBrush = BrushOf("#BFE2CB");
                _hintText.Foreground = BrushOf("#1B4D35");
            }
            else if (tone == "warn")
            {
                _hintBanner.Background = BrushOf("#FEF7E6");
                _hintBanner.BorderBrush = BrushOf("#F5D89B");
                _hintText.Foreground = BrushOf("#8A530B");
            }
            else if (tone == "error")
            {
                _hintBanner.Background = BrushOf("#FEF2F2");
                _hintBanner.BorderBrush = BrushOf("#FECACA");
                _hintText.Foreground = BrushOf("#991B1B");
            }
            else
            {
                _hintBanner.Background = BrushOf("#EFF5F1");
                _hintBanner.BorderBrush = BrushOf("#D2E2D7");
                _hintText.Foreground = BrushOf("#264638");
            }
        }

        private void AppendLog(string line)
        {
            if (string.IsNullOrEmpty(line)) return;
            Dispatcher.BeginInvoke(new Action(delegate
            {
                string stamped = "[" + DateTime.Now.ToString("HH:mm:ss") + "] " + line;
                _logLines.Enqueue(stamped);
                while (_logLines.Count > MaxLogLines) _logLines.Dequeue();

                _latestLogPreview.Text = line;
                if (_logsExpanded)
                {
                    _logTextBox.Text = string.Join(Environment.NewLine, _logLines.ToArray());
                    _logTextBox.ScrollToEnd();
                }
            }));
        }

        private void ToggleLogs()
        {
            _logsExpanded = !_logsExpanded;
            _logPanelContainer.Visibility = _logsExpanded ? Visibility.Visible : Visibility.Collapsed;
            _clearLogBtn.Visibility = _logsExpanded ? Visibility.Visible : Visibility.Collapsed;
            _logToggleBtn.Content = _logsExpanded ? "收起日志" : "展开日志";
            Height = _logsExpanded ? 975 : 824;
            if (_logsExpanded)
            {
                _logTextBox.Text = string.Join(Environment.NewLine, _logLines.ToArray());
                _logTextBox.ScrollToEnd();
            }
        }

        private void OpenPanel()
        {
            int port = _state == ServiceState.Running ? _runningPort : _config.port;
            OpenUrl("http://127.0.0.1:" + port);
        }

        private void CopyText(string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            try
            {
                Clipboard.SetText(text);
                SetHint("success", "已复制到剪贴板：" + text);
            }
            catch (Exception ex)
            {
                SetHint("warn", "复制失败：" + ex.Message);
            }
        }

        private void OpenUrl(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                SetHint("warn", "无法打开浏览器：" + ex.Message);
            }
        }

        private void OpenDataDirectory()
        {
            try
            {
                Directory.CreateDirectory(_dataDir);
                Process.Start(new ProcessStartInfo("explorer.exe", "\"" + _dataDir + "\"") { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                SetHint("warn", "无法打开数据目录：" + ex.Message);
            }
        }

        public void RenderPreviewToPng(string outPath)
        {
            UpdateLayout();
            var dpi = 96.0;
            int w = (int)Math.Ceiling(ActualWidth > 0 ? ActualWidth : Width);
            int h = (int)Math.Ceiling(ActualHeight > 0 ? ActualHeight : Height);
            var root = Content as FrameworkElement;
            if (root != null)
            {
                root.Measure(new System.Windows.Size(w, h));
                root.Arrange(new Rect(0, 0, w, h));
                root.UpdateLayout();
                w = Math.Max(w, (int)Math.Ceiling(root.ActualWidth));
                h = Math.Max(h, (int)Math.Ceiling(root.ActualHeight));
                var rtb = new RenderTargetBitmap(w, h, dpi, dpi, PixelFormats.Pbgra32);
                rtb.Render(root);
                var enc = new PngBitmapEncoder();
                enc.Frames.Add(BitmapFrame.Create(rtb));
                using (var fs = File.Create(outPath))
                {
                    enc.Save(fs);
                }
            }
            _isClosingForExit = true;
            Close();
        }

        private static SolidColorBrush BrushOf(string hex)
        {
            var b = (SolidColorBrush)(new BrushConverter().ConvertFromString(hex));
            b.Freeze();
            return b;
        }
    }

    public static class Program
    {
        private static string ComputePathHash(string path)
        {
            using (var sha = SHA256.Create())
            {
                byte[] bytes = sha.ComputeHash(Encoding.UTF8.GetBytes((path ?? "").ToLowerInvariant()));
                var sb = new StringBuilder();
                for (int i = 0; i < 8; i++) sb.Append(bytes[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private static void RunSingleFileSmokeTest(int port, string bindHost, string reportPath)
        {
            var sb = new StringBuilder();
            var info = EmbeddedPayloadManager.Detect();
            if (info == null)
            {
                if (!string.IsNullOrEmpty(reportPath)) File.WriteAllText(reportPath, "FAIL: no embedded payload detected", Encoding.UTF8);
                Environment.ExitCode = 2;
                return;
            }

            bool wasCachedBefore = EmbeddedPayloadManager.IsReady(info);
            var swExtract = Stopwatch.StartNew();
            EmbeddedPayloadManager.EnsureExtracted(info, null);
            swExtract.Stop();

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string dataDir = Path.Combine(baseDir, "data");
            string runtimeDir = Path.Combine(baseDir, "runtime");
            Directory.CreateDirectory(dataDir);
            Directory.CreateDirectory(runtimeDir);

            string nodeExe = Path.Combine(info.CacheDir, "runtime", "node.exe");
            string coreDir = Path.Combine(info.CacheDir, "core");
            string clientJs = Path.Combine(coreDir, "client.js");

            var psi = new ProcessStartInfo();
            psi.FileName = nodeExe;
            psi.Arguments = "\"" + clientJs + "\"";
            psi.WorkingDirectory = coreDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.EnvironmentVariables["NODE_ENV"] = "production";
            psi.EnvironmentVariables["TZ"] = "Asia/Shanghai";
            psi.EnvironmentVariables["ADMIN_PORT"] = port.ToString();
            psi.EnvironmentVariables["ADMIN_HOST"] = bindHost;
            psi.EnvironmentVariables["FARM_DATA_DIR"] = dataDir;
            psi.EnvironmentVariables["FARM_RUNTIME_DIR"] = runtimeDir;

            using (var job = new ProcessJob())
            {
                var swStart = Stopwatch.StartNew();
                var proc = Process.Start(psi);
                job.AddProcess(proc);
                try
                {
                    string versionBody = "";
                    DateTime deadline = DateTime.UtcNow.AddSeconds(20);
                    while (DateTime.UtcNow < deadline)
                    {
                        if (proc.HasExited) throw new Exception("Server exited prematurely with code " + proc.ExitCode);
                        try
                        {
                            var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/version.json");
                            req.Timeout = 1500;
                            using (var resp = (HttpWebResponse)req.GetResponse())
                            using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                            {
                                versionBody = sr.ReadToEnd();
                                swStart.Stop();
                                break;
                            }
                        }
                        catch { }
                        Thread.Sleep(250);
                    }
                    if (string.IsNullOrEmpty(versionBody)) throw new Exception("Timeout waiting for /version.json");

                    sb.AppendLine("PASS");
                    sb.AppendLine("cachedBefore=" + wasCachedBefore);
                    sb.AppendLine("extractMs=" + swExtract.ElapsedMilliseconds);
                    sb.AppendLine("startMs=" + swStart.ElapsedMilliseconds);
                    sb.AppendLine("cacheDir=" + info.CacheDir);
                    sb.AppendLine("versionJson=" + versionBody.Replace("\r", "").Replace("\n", " "));
                    sb.AppendLine("dataCreated=" + File.Exists(Path.Combine(dataDir, "admin.json")));

                    // Verify AUMID registration & PanelNotificationWatcher detection in isolated dataDir
                    string regIcon = WindowsNativeNotifier.EnsureRegistered();
                    int caughtCount = 0;
                    string caughtTitle = "";
                    using (var watcher = new PanelNotificationWatcher(dataDir, delegate(PanelNotificationItem item)
                    {
                        caughtCount++;
                        caughtTitle = item.Title;
                    }))
                    {
                        watcher.Start();
                        string notifFile = Path.Combine(dataDir, "panel-notifications.json");
                        File.WriteAllText(notifFile, "{\"notifications\":[{\"id\":\"smoke-1\",\"ownerId\":\"admin\",\"accountId\":\"1\",\"type\":\"offline\",\"title\":\"测试账号已离线\",\"text\":\"请重新扫码登录\",\"createdAt\":1797360000000,\"readAt\":null}],\"preferences\":{}}", Encoding.UTF8);
                        watcher.PollNow();
                    }
                    sb.AppendLine("nativeNotifyRegistered=" + (!string.IsNullOrEmpty(regIcon) && File.Exists(regIcon)));
                    sb.AppendLine("watcherCaught=" + caughtCount + ":" + caughtTitle);
                }
                finally
                {
                    try
                    {
                        var killer = new ProcessStartInfo("taskkill.exe", "/PID " + proc.Id + " /T /F");
                        killer.CreateNoWindow = true;
                        killer.UseShellExecute = false;
                        using (var kp = Process.Start(killer)) { if (kp != null) kp.WaitForExit(3000); }
                    }
                    catch { }
                    try { proc.WaitForExit(2000); } catch { }
                    sb.AppendLine("cleanExit=" + proc.HasExited);
                }
            }

            if (!string.IsNullOrEmpty(reportPath)) File.WriteAllText(reportPath, sb.ToString(), Encoding.UTF8);
        }

        [STAThread]
        public static void Main(string[] args)
        {
            if (args != null && args.Length >= 2 && args[0] == "--render-preview")
            {
                var previewApp = new Application();
                var previewWin = new MainWindow(true);
                previewWin.ShowInTaskbar = false;
                previewWin.WindowStartupLocation = WindowStartupLocation.Manual;
                previewWin.Left = -20000;
                previewWin.Top = -20000;
                previewWin.Loaded += delegate { previewWin.RenderPreviewToPng(args[1]); };
                previewApp.Run(previewWin);
                return;
            }

            if (args != null && args.Length >= 3 && args[0] == "--smoke-test")
            {
                RunSingleFileSmokeTest(int.Parse(args[1]), args[2], args.Length >= 4 ? args[3] : "");
                return;
            }

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string mutexName = "Global\\FarmHelperLauncher_" + ComputePathHash(baseDir);
            string eventName = "Global\\FarmHelperLauncherWake_" + ComputePathHash(baseDir);

            bool createdNew;
            using (var mutex = new Mutex(true, mutexName, out createdNew))
            {
                if (!createdNew)
                {
                    try
                    {
                        using (var wake = EventWaitHandle.OpenExisting(eventName))
                        {
                            wake.Set();
                        }
                    }
                    catch { }
                    return;
                }

                var app = new Application();
                app.ShutdownMode = ShutdownMode.OnMainWindowClose;
                var win = new MainWindow();

                // Listen for secondary launch wake signal to bring existing window forward
                using (var wakeEvent = new EventWaitHandle(false, EventResetMode.AutoReset, eventName))
                {
                    var wakeThread = new Thread(delegate()
                    {
                        while (true)
                        {
                            try
                            {
                                wakeEvent.WaitOne();
                                win.BringToFrontFromExternal();
                            }
                            catch { break; }
                        }
                    });
                    wakeThread.IsBackground = true;
                    wakeThread.Start();

                    app.Run(win);
                }
            }
        }
    }
}
