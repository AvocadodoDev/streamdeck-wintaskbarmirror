# Open apps helper voor de Stream Deck plugin eu.avocadodo.openapps.
# Leest de taakbalk (volgorde + AppId) via UI Automation, koppelt vensters, en schrijft JSON-regels naar stdout.
# Commando's op stdin: "focus <appid>", plus commando's die een uitbreiding (plus\helper-plus.ps1) registreert.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public class OAWin { public IntPtr H; public int Pid; public string Title; public string Class; public string WinAumid; public string PkgAumid; public string Exe; public string Desc; public string RelaunchIcon; }

[StructLayout(LayoutKind.Sequential)] public struct OAPKey { public Guid fmtid; public uint pid; }
[StructLayout(LayoutKind.Sequential)] public struct OAPVar { public ushort vt; public ushort r1, r2, r3; public IntPtr p; public IntPtr p2; }
[ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface OAIPropStore {
  [PreserveSig] int GetCount(out uint c);
  [PreserveSig] int GetAt(uint i, out OAPKey k);
  [PreserveSig] int GetValue(ref OAPKey k, out OAPVar v);
  [PreserveSig] int SetValue(ref OAPKey k, ref OAPVar v);
  [PreserveSig] int Commit();
}
[ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface OAIImageFactory { [PreserveSig] int GetImage(OASize size, int flags, out IntPtr phbm); }
[StructLayout(LayoutKind.Sequential)] public struct OASize { public int cx; public int cy; }

public static class OA {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int f, StringBuilder s, ref int n);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetApplicationUserModelId(IntPtr h, ref int n, StringBuilder s);
  [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr h, ref Guid riid, out OAIPropStore ps);
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref OAPVar v);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHCreateItemFromParsingName(string path, IntPtr pbc, ref Guid riid, out OAIImageFactory f);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);

  static Dictionary<int, string[]> procCache = new Dictionary<int, string[]>();

  static string WinAumid(IntPtr h) { return WinProp(h, 5); }
  // pid 5 = AppUserModel.ID, pid 3 = RelaunchIconResource (bv. Brave-profielicoon "pad.ico,0")
  static string WinProp(IntPtr h, uint pid) {
    try {
      Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
      OAIPropStore ps;
      if (SHGetPropertyStoreForWindow(h, ref iid, out ps) != 0 || ps == null) return "";
      var key = new OAPKey { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = pid };
      OAPVar v; string r = "";
      if (ps.GetValue(ref key, out v) == 0 && v.vt == 31) r = Marshal.PtrToStringUni(v.p);
      PropVariantClear(ref v);
      Marshal.ReleaseComObject(ps);
      return r ?? "";
    } catch { return ""; }
  }

  // [exe pad, package AUMID, FileDescription]
  static string[] ProcInfo(int pid) {
    string[] r;
    if (procCache.TryGetValue(pid, out r)) return r;
    r = new string[] { "", "", "" };
    IntPtr hp = OpenProcess(0x1000, false, pid);
    if (hp != IntPtr.Zero) {
      var sb = new StringBuilder(1024); int n = 1024;
      if (QueryFullProcessImageName(hp, 0, sb, ref n)) r[0] = sb.ToString();
      var sb2 = new StringBuilder(1024); int n2 = 1024;
      if (GetApplicationUserModelId(hp, ref n2, sb2) == 0) r[1] = sb2.ToString();
      CloseHandle(hp);
    }
    try { if (r[0] != "") r[2] = System.Diagnostics.FileVersionInfo.GetVersionInfo(r[0]).FileDescription ?? ""; } catch { }
    procCache[pid] = r;
    return r;
  }

  public static void ResetCache() { procCache.Clear(); }

  // Ligt een rechthoek helemaal op het (virtuele) scherm? Een verborgen auto-hide taakbalk niet.
  public static bool OnScreen(double x, double y, double w, double h) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    return w > 0 && h > 0 && x >= vx && y >= vy && x + w <= vx + vw && y + h <= vy + vh;
  }

  // Zichtbare top-level vensters in z-volgorde (bovenste eerst), zoals de taakbalk ze kent.
  public static List<OAWin> Windows() {
    var list = new List<OAWin>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
      int ex = GetWindowLong(h, -20);
      if ((ex & 0x80) != 0 && (ex & 0x40000) == 0) return true;   // toolwindow zonder appwindow
      int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      if (sb.Length == 0) return true;
      uint p; GetWindowThreadProcessId(h, out p);
      var pi = ProcInfo((int)p);
      var cb = new StringBuilder(256); GetClassName(h, cb, 256);
      list.Add(new OAWin { H = h, Pid = (int)p, Title = sb.ToString(), Class = cb.ToString(), WinAumid = WinAumid(h), RelaunchIcon = WinProp(h, 3), PkgAumid = pi[1], Exe = pi[0], Desc = pi[2] });
      return true;
    }, IntPtr.Zero);
    return list;
  }

  // Icoon uit een "pad,index"-resource (.ico of exe/dll), zo groot mogelijk.
  public static Bitmap ResourceIcon(string res) {
    try {
      if (string.IsNullOrEmpty(res)) return null;
      string p = res; int comma = res.LastIndexOf(',');
      if (comma > 2) p = res.Substring(0, comma);
      p = Environment.ExpandEnvironmentVariables(p.Trim('"'));
      if (!File.Exists(p)) return null;
      if (p.EndsWith(".ico", StringComparison.OrdinalIgnoreCase)) {
        using (var ic = new Icon(p, 256, 256)) return Trim(ic.ToBitmap());
      }
      return ShellIcon(p, 256);
    } catch { return null; }
  }

  // Gemiddelde kleur (HSV) van de verzadigde pixels in een stuk scherm, bv. een taakbalkknop.
  // Geeft null als er te weinig kleur te zien is.
  public static float[] ScreenColor(int x, int y, int w, int h) {
    try {
      using (var b = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
        using (var g = Graphics.FromImage(b)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
        double sx = 0, sy = 0, ss = 0, sv = 0; int n = 0;
        for (int j = 0; j < h; j++) for (int i = 0; i < w; i++) {
          var c = b.GetPixel(i, j);
          float hh = c.GetHue(), sat, val; HSV(c, out sat, out val);
          if (sat < 0.45f || val < 0.25f) continue;
          sx += Math.Cos(hh * Math.PI / 180); sy += Math.Sin(hh * Math.PI / 180); ss += sat; sv += val; n++;
        }
        if (n < 20) return null;
        double hue = Math.Atan2(sy, sx) * 180 / Math.PI; if (hue < 0) hue += 360;
        return new float[] { (float)hue, (float)(ss / n), (float)(sv / n) };
      }
    } catch { return null; }
  }

  static void HSV(Color c, out float s, out float v) {
    float max = Math.Max(c.R, Math.Max(c.G, c.B)) / 255f, min = Math.Min(c.R, Math.Min(c.G, c.B)) / 255f;
    v = max; s = max == 0 ? 0 : (max - min) / max;
  }

  static Color FromHSV(float h, float s, float v, int a) {
    h = ((h % 360) + 360) % 360; int hi = (int)(h / 60) % 6; float f = h / 60 - (int)(h / 60);
    float p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s); float r, g, b;
    switch (hi) { case 0: r = v; g = t; b = p; break; case 1: r = q; g = v; b = p; break; case 2: r = p; g = v; b = t; break;
                  case 3: r = p; g = q; b = v; break; case 4: r = t; g = p; b = v; break; default: r = v; g = p; b = q; break; }
    return Color.FromArgb(a, (int)(r * 255), (int)(g * 255), (int)(b * 255));
  }

  // Verzadigde delen (de oranje Brave-leeuw) omkleuren naar de profielkleur; wit blijft wit.
  public static Bitmap Recolor(Bitmap src, float[] col) {
    var r = new Bitmap(src.Width, src.Height, PixelFormat.Format32bppArgb);
    for (int y = 0; y < src.Height; y++) for (int x = 0; x < src.Width; x++) {
      var c = src.GetPixel(x, y); float s, v; HSV(c, out s, out v);
      if (c.A == 0 || s < 0.3f) { r.SetPixel(x, y, c); continue; }
      r.SetPixel(x, y, FromHSV(col[0], Math.Min(1f, col[1]), Math.Min(1f, v * col[2] / 0.95f), c.A));
    }
    return r;
  }

  public static IntPtr Foreground() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return h;
    IntPtr r = GetAncestor(h, 3);   // GA_ROOTOWNER
    return r == IntPtr.Zero ? h : r;
  }

  public static void Focus(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);   // Alt tikken, dan mag de focuswissel
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(h);
  }

  // Icoon via de shell (AppsFolder of exe-pad), 256px met alpha.
  public static Bitmap ShellIcon(string parsingName, int size) {
    try {
      Guid iid = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b");
      OAIImageFactory f;
      if (SHCreateItemFromParsingName(parsingName, IntPtr.Zero, ref iid, out f) != 0 || f == null) return null;
      IntPtr hbm;
      int hr = f.GetImage(new OASize { cx = size, cy = size }, 0x4 /*ICONONLY*/, out hbm);
      Marshal.ReleaseComObject(f);
      if (hr != 0 || hbm == IntPtr.Zero) return null;
      var bmp = FromHBitmap(hbm);
      DeleteObject(hbm);
      return bmp;
    } catch { return null; }
  }

  static Bitmap FromHBitmap(IntPtr hbm) {
    using (var src = Image.FromHbitmap(hbm)) {
      var bd = src.LockBits(new Rectangle(0, 0, src.Width, src.Height), ImageLockMode.ReadOnly, src.PixelFormat);
      var dst = new Bitmap(src.Width, src.Height, bd.Stride, PixelFormat.Format32bppArgb, bd.Scan0);
      var copy = new Bitmap(dst);   // los van de bron-buffer
      src.UnlockBits(bd);
      // Geen alpha aanwezig? Dan is het een plaatje zonder transparantie: alles ondoorzichtig maken.
      bool anyAlpha = false;
      for (int y = 0; y < copy.Height && !anyAlpha; y += 4) for (int x = 0; x < copy.Width; x += 4) if (copy.GetPixel(x, y).A != 0) { anyAlpha = true; break; }
      if (!anyAlpha) {
        for (int y = 0; y < copy.Height; y++) for (int x = 0; x < copy.Width; x++) { var c = copy.GetPixel(x, y); copy.SetPixel(x, y, Color.FromArgb(255, c.R, c.G, c.B)); }
      }
      // Icoon bijsnijden tot de zichtbare inhoud (ICONONLY levert soms veel lege rand).
      return Trim(copy);
    }
  }

  static Bitmap Trim(Bitmap b) {
    int minX = b.Width, minY = b.Height, maxX = -1, maxY = -1;
    for (int y = 0; y < b.Height; y++) for (int x = 0; x < b.Width; x++) if (b.GetPixel(x, y).A > 16) {
      if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    }
    if (maxX < 0) return b;
    int w = maxX - minX + 1, h = maxY - minY + 1, s = Math.Max(w, h);
    var r = new Bitmap(s, s, PixelFormat.Format32bppArgb);
    using (var g = Graphics.FromImage(r)) g.DrawImage(b, new Rectangle((s - w) / 2, (s - h) / 2, w, h), new Rectangle(minX, minY, w, h), GraphicsUnit.Pixel);
    b.Dispose();
    return r;
  }

  static GraphicsPath Round(RectangleF r, float rad) {
    var p = new GraphicsPath(); float d = rad * 2;
    p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
    p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
    p.CloseFigure(); return p;
  }

  // Knopbeeld 288x288 in "taakbalk"-stijl: grijs vlak (duidelijk anders dan de zwarte rij erboven),
  // indicatorstreepje onderaan zoals de Windows-taakbalk. active = paars->cyaan met witte rand en breed streepje.
  // icon == null && empty = leeg slot: donkerder grijs met stippelrand en een leeg streepje.
  const int S = 288;
  static Bitmap Base(bool active, bool empty) {
    var bmp = new Bitmap(S, S, PixelFormat.Format32bppArgb);
    var g = Graphics.FromImage(bmp);
    g.SmoothingMode = SmoothingMode.AntiAlias;
    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
    g.Clear(Color.FromArgb(255, 0x15, 0x16, 0x1c));
    var rect = new RectangleF(6, 6, S - 12, S - 12);
    using (var path = Round(rect, 40)) {
      if (active) {
        using (var br = new LinearGradientBrush(new PointF(0, 0), new PointF(S, S), Color.FromArgb(255, 0x7c, 0x3a, 0xed), Color.FromArgb(255, 0x22, 0xd3, 0xee)))
        using (var pen = new Pen(Color.White, 10)) { g.FillPath(br, path); g.DrawPath(pen, path); }
      } else if (empty) {
        // leeg slot: alleen het streepje op de zwarte achtergrond
      } else {
        using (var br = new LinearGradientBrush(new PointF(0, 0), new PointF(0, S), Color.FromArgb(255, 0x32, 0x34, 0x40), Color.FromArgb(255, 0x25, 0x27, 0x30)))
        using (var pen = new Pen(Color.FromArgb(255, 0x3f, 0x42, 0x50), 4)) { g.FillPath(br, path); g.DrawPath(pen, path); }
      }
    }
    // Indicator onderaan
    int w = active ? 104 : 44, h = active ? 14 : 10;
    if (w > 0) using (var pill = Round(new RectangleF((S - w) / 2f, S - 38, w, h), h / 2f))
      using (var br = new SolidBrush(active ? Color.White : empty ? Color.FromArgb(255, 0x5c, 0x60, 0x70) : Color.FromArgb(255, 0xa1, 0xa6, 0xb8))) g.FillPath(br, pill);
    g.Dispose();
    return bmp;
  }

  static string Png(Bitmap bmp) {
    using (var ms = new MemoryStream()) { bmp.Save(ms, ImageFormat.Png); return "data:image/png;base64," + Convert.ToBase64String(ms.ToArray()); }
  }

  public static string RenderEmpty() { using (var b = Base(false, true)) return Png(b); }

  public static string Render(Bitmap icon, bool active, string label) {
    using (var bmp = Base(active, false)) {
      using (var g = Graphics.FromImage(bmp)) {
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        int isz = 172;
        if (icon != null) g.DrawImage(icon, new Rectangle((S - isz) / 2, (S - isz) / 2 - 14, isz, isz));
      }
      return Png(bmp);
    }
  }
}
'@

$UIA = [System.Windows.Automation.AutomationElement]
$condTray = New-Object System.Windows.Automation.PropertyCondition($UIA::ClassNameProperty, 'Shell_TrayWnd')
$condBtn = New-Object System.Windows.Automation.PropertyCondition($UIA::ClassNameProperty, 'Taskbar.TaskListButtonAutomationPeer')
$script:tray = $null

function Get-TaskbarApps {
  if (-not $script:tray) { $script:tray = $UIA::RootElement.FindFirst('Children', $condTray) }
  if (-not $script:tray) { return @() }   # taakbalk (explorer) even weg
  try { $btns = $script:tray.FindAll('Descendants', $condBtn) } catch { $script:tray = $null; return @() }
  $script:allIds = New-Object System.Collections.ArrayList
  foreach ($b in $btns) {
    $c = $b.Current
    [void]$script:allIds.Add(($c.AutomationId -replace '^Appid:\s*', ''))
    # Alleen draaiende apps; vastgemaakte zonder venster hebben geen "running window".
    if ($c.Name -notmatch '^(.*) - (\d+) running windows?$') { continue }
    [pscustomobject]@{ Id = ($c.AutomationId -replace '^Appid:\s*', ''); Name = $Matches[1]; Count = [int]$Matches[2]; Rect = $c.BoundingRectangle }
  }
}

# Known folder GUID's in taakbalk-AppId's ({GUID}\pad\app.exe) omzetten naar een echt pad.
$KnownFolders = @{
  '{6D809377-6AF0-444B-8957-A3773F02200E}' = $env:ProgramFiles
  '{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}' = ${env:ProgramFiles(x86)}
  '{F38BF404-1D43-42F2-9305-67DE0B28FC23}' = $env:windir
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}' = "$env:windir\System32"
  '{F1B32785-6FBA-4FCF-9D55-7B8E7F157091}' = $env:LOCALAPPDATA
  '{3EB685DB-65F9-4CF6-A03A-E3EF65729F3D}' = $env:APPDATA
}
function Resolve-AppIdPath([string]$id) {
  if ($id -match '^(\{[0-9A-Fa-f-]+\})\\(.+)$' -and $KnownFolders[$Matches[1].ToUpper()]) { return Join-Path $KnownFolders[$Matches[1].ToUpper()] $Matches[2] }
  if ($id -match '^[A-Za-z]:\\.+\.exe$') { return $id }
  return $null
}

function Get-Short([string]$name) {
  # "Person 1 - Brave" -> "Person 1" (profiel; het icoon toont al Brave), "Microsoft Teams" -> "Teams"
  $n = ($name -split ' - ')[0]
  $n = $n -replace '^Microsoft ', ''
  if ($n.Length -gt 11) { $n = $n.Substring(0, 10) + '…' }
  $n
}

# ---------- Auto-hide fallback ----------
# Met auto-hide geeft UI Automation vaak geen taakbalkknoppen. Dan bouwen we de lijst uit de vensters zelf:
# eerst in de laatst bekende taakbalkvolgorde (cache, ook gebruikt door taskbar-cycle.ahk), daarna nieuwe apps op starttijd.
$script:orderFile = Join-Path $env:LOCALAPPDATA 'avocadodo\taskbar-order.txt'
$script:order = @()
try { if (Test-Path $script:orderFile) { $script:order = @([IO.File]::ReadAllLines($script:orderFile) | Where-Object { $_ }) } } catch { }
$script:mode = ''
$script:startCache = @{}

function Save-Order($ids) {
  $ids = @($ids | Where-Object { $_ })
  if (-not $ids.Count -or (($ids -join "`n") -eq ($script:order -join "`n"))) { return }
  $script:order = $ids
  try {
    [void](New-Item -ItemType Directory -Force (Split-Path $script:orderFile))
    $tmp = "$($script:orderFile).ps.tmp"
    [IO.File]::WriteAllLines($tmp, [string[]]$ids)
    Move-Item -Force $tmp $script:orderFile
  } catch { }
}

function Get-StartTime([int]$procId) {
  if (-not $script:startCache.ContainsKey($procId)) {
    $t = [long]::MaxValue
    try { $t = (Get-Process -Id $procId -ErrorAction Stop).StartTime.Ticks } catch { }
    $script:startCache[$procId] = $t
  }
  $script:startCache[$procId]
}

function Get-Fallback($wins) {
  $wins = @($wins | Where-Object { $_.Class -notmatch '^(Progman|WorkerW|Shell_TrayWnd|Shell_SecondaryTrayWnd)$' })
  $cached = @(foreach ($id in $script:order) { [pscustomobject]@{ Id = $id; Name = ''; Count = 999; Rect = $null } })
  $cmap = Get-Mapping $cached $wins
  $used = @{}
  $apps = New-Object System.Collections.ArrayList
  $map = [ordered]@{}
  foreach ($a in $cached) {
    if ($map.Contains($a.Id)) { continue }
    $ws = @($cmap[$a.Id] | Where-Object { $_ })
    if (-not $ws.Count) { continue }
    foreach ($w in $ws) { $used[[string]$w.H] = $true }
    $map[$a.Id] = [System.Collections.ArrayList]@($ws)
    [void]$apps.Add([pscustomobject]@{ Id = $a.Id; Name = $ws[0].Title; Count = $ws.Count; Rect = $null })
  }
  $extra = [ordered]@{}
  foreach ($w in $wins) {
    if ($used[[string]$w.H]) { continue }
    $key = if ($w.WinAumid) { $w.WinAumid } elseif ($w.PkgAumid) { $w.PkgAumid } else { $w.Exe }
    if (-not $key -or $map.Contains($key)) { continue }
    if (-not $extra.Contains($key)) { $extra[$key] = New-Object System.Collections.ArrayList }
    [void]$extra[$key].Add($w)
  }
  $keys = @($extra.Keys) | Sort-Object { Get-StartTime $extra[$_][0].Pid }
  foreach ($k in $keys) {
    $ws = $extra[$k]
    $map[$k] = $ws
    [void]$apps.Add([pscustomobject]@{ Id = $k; Name = $ws[0].Title; Count = $ws.Count; Rect = $null })
  }
  @{ Apps = @($apps); Map = $map }
}

# Koppel elk taakbalk-item aan zijn vensters (z-volgorde behouden).
function Get-Mapping($apps, $wins) {
  $map = [ordered]@{}
  foreach ($a in $apps) { $map[$a.Id] = New-Object System.Collections.ArrayList }
  $used = @{}
  foreach ($w in $wins) {
    foreach ($a in $apps) {
      $p = Resolve-AppIdPath $a.Id
      $hit = ($w.WinAumid -and $w.WinAumid -eq $a.Id) -or
             (-not $w.WinAumid -and $w.PkgAumid -and $w.PkgAumid -eq $a.Id) -or
             (-not $w.WinAumid -and -not $w.PkgAumid -and $p -and $w.Exe -eq $p)
      if ($hit) { [void]$map[$a.Id].Add($w); $used[[string]$w.H] = $true; break }
    }
  }
  # Fallback op naam (bv. Discord zet zijn AppId per proces, niet per venster).
  foreach ($w in $wins) {
    if ($used[[string]$w.H] -or $w.WinAumid) { continue }
    $exeName = [IO.Path]::GetFileNameWithoutExtension($w.Exe)
    foreach ($a in $apps) {
      if ($map[$a.Id].Count -ge $a.Count) { continue }
      $short = ($a.Name -split ' - ')[-1]
      if (($w.Desc -and $w.Desc -eq $short) -or ($exeName -and $exeName -eq $short) -or ($a.Id -match "(^|[.\\])$([regex]::Escape($exeName))(\.exe)?$")) {
        [void]$map[$a.Id].Add($w); $used[[string]$w.H] = $true; break
      }
    }
  }
  $map
}

$iconCache = @{}
$script:profIds = @{}
function Get-AppIcon($app, $wins) {
  if ($iconCache.ContainsKey($app.Id)) { return $iconCache[$app.Id] }
  # Eerst het venstericoon dat de taakbalk ook gebruikt (Brave-profielen), dan AppsFolder, dan exe.
  $bmp = $null
  $noCache = $false
  # Chromium-profielen (Brave): de taakbalk toont een leeuw in de profielkleur. Die kleur lezen we van de
  # taakbalkknop af en we kleuren het scherpe exe-icoon daarmee in.
  $prof = $wins | Where-Object { $_.RelaunchIcon -match 'Google Profile.ico' } | Select-Object -First 1
  if ($prof) {
    $r = $app.Rect
    $vis = $r -and [OA]::OnScreen($r.X, $r.Y, $r.Width, $r.Height)
    $col = if ($vis) { [OA]::ScreenColor([int]$r.X + 8, [int]$r.Y + 8, [int]$r.Width - 16, [int]$r.Height - 20) }
    $base = [OA]::ShellIcon($prof.Exe, 256)
    if ($base -and $col) { $bmp = [OA]::Recolor($base, $col); $base.Dispose() }
    if (-not $col -and $vis) { $noCache = $true }   # knop zichtbaar maar kleur mislukt: straks opnieuw proberen
    elseif ($base) { $base.Dispose() }
  }
  if (-not $bmp) { foreach ($w in $wins) { if ($w.RelaunchIcon) { $bmp = [OA]::ResourceIcon($w.RelaunchIcon); if ($bmp) { break } } } }
  if (-not $bmp) { $bmp = [OA]::ShellIcon("shell:AppsFolder\$($app.Id)", 256) }
  if (-not $bmp) { $p = Resolve-AppIdPath $app.Id; if ($p) { $bmp = [OA]::ShellIcon($p, 256) } }
  if (-not $bmp -and $wins -and $wins[0].Exe) { $bmp = [OA]::ShellIcon($wins[0].Exe, 256) }
  $label = ''   # alleen icoon, geen tekst
  $entry = @{ normal = [OA]::Render($bmp, $false, $label); active = [OA]::Render($bmp, $true, $label) }
  if ($bmp) { $bmp.Dispose() }
  if ($prof) { $script:profIds[$app.Id] = $true }
  if ($noCache) { $script:needRetry = $true } else { $iconCache[$app.Id] = $entry }
  $entry
}

function Send($obj) { [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 5)); [Console]::Out.Flush() }

# Uitbreidingen (bv. de Plus-editie): plus\helper-plus.ps1 wordt ge-dot-sourced als het bestaat en kan
#  - commando's toevoegen:  $script:ExtCommands['close'] = { param($arg, $map) ... }
#  - de app-lijst aanpassen: $script:ExtStateHooks += { param($apps, $map, $wins) @{ Apps = $apps; Map = $map } }
$script:ExtCommands = @{}
$script:ExtStateHooks = @()
$extFile = Join-Path $PSScriptRoot 'plus\helper-plus.ps1'
if (Test-Path $extFile) {
  try { . $extFile; Send @{ type = 'error'; message = 'extension loaded' } }
  catch { Send @{ type = 'error'; message = "extension failed: $_" } }
}

# [Console]::In.ReadLineAsync blokkeert in .NET Framework; een StreamReader op de ruwe stream niet.
$stdin = New-Object IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$readTask = $stdin.ReadLineAsync()
$lastSig = ''
$script:emptyRuns = 0
$script:emptyImg = [OA]::RenderEmpty()
$lastMap = $null
$tick = 0
while ($true) {
  try {
    # Commando's van de plugin
    while ($readTask.IsCompleted) {
      $line = $readTask.Result
      if ($null -eq $line) { exit 0 }   # plugin weg
      $readTask = $stdin.ReadLineAsync()
      if ($line -match '^focus (.+)$' -and $lastMap) {
        $id = $Matches[1]
        $ws = @($lastMap[$id] | Where-Object { $_ })
        if ($ws.Count) {
          $fg = [OA]::Foreground()
          $idx = -1; for ($i = 0; $i -lt $ws.Count; $i++) { if ($ws[$i].H -eq $fg) { $idx = $i } }
          # Al actief met meerdere vensters? Dan door de vensters heen bladeren (achterste eerst).
          $target = if ($idx -ge 0 -and $ws.Count -gt 1) { $ws[$ws.Count - 1] } else { $ws[0] }
          [OA]::Focus($target.H)
        } else {
          try { Start-Process "shell:AppsFolder\$id" } catch { }
        }
        $lastSig = ''   # direct nieuwe status sturen
      } elseif ($line -match '^(\S+)\s*(.*)$' -and $script:ExtCommands.ContainsKey($Matches[1])) {
        $cmd = $Matches[1]; $arg = $Matches[2]
        try { & $script:ExtCommands[$cmd] $arg $lastMap } catch { Send @{ type = 'error'; message = "ext ${cmd}: $_" } }
        $lastSig = ''
      }
    }

    if (($tick++ % 60) -eq 0) { [OA]::ResetCache() }
    # Brave-kleur mislukt of mogelijk tijdens een animatie gelezen: na 2 s opnieuw, en elke 30 s ververst
    if ($script:needRetry -and ($tick % 5) -eq 0) { $script:needRetry = $false; $lastSig = '' }
    if (($tick % 75) -eq 0 -and $script:mode -eq 'uia') { foreach ($k in @($script:profIds.Keys)) { $iconCache.Remove($k) }; $lastSig = '' }
    $apps = @(Get-TaskbarApps)
    if (-not $apps.Count) { $script:tray = $null; $apps = @(Get-TaskbarApps) }
    $wins = [OA]::Windows()
    if ($apps.Count) {
      # Taakbalk leesbaar (normaal): zoals altijd, en de volgorde bewaren voor de fallback.
      $mode = 'uia'
      Save-Order $script:allIds
      $map = Get-Mapping $apps $wins
    } else {
      # Geen knoppen (auto-hide of UIA-hapering): vensterlijst in laatst bekende taakbalkvolgorde.
      $mode = 'windows'
      $fb = Get-Fallback $wins
      $apps = @($fb.Apps)
      $map = $fb.Map
    }
    foreach ($h in $script:ExtStateHooks) {
      try { $r = & $h $apps $map $wins; if ($r) { $apps = @($r.Apps); $map = $r.Map } }
      catch { Send @{ type = 'error'; message = "ext state: $_" } }
    }
    if ($mode -ne $script:mode) { Send @{ type = 'error'; message = "mode $mode ($($apps.Count) apps)" }; $script:mode = $mode }
    $lastMap = $map
    $fg = [OA]::Foreground()
    $active = ''
    foreach ($k in $map.Keys) { foreach ($w in $map[$k]) { if ($w.H -eq $fg) { $active = $k } } }

    $sig = (($apps | ForEach-Object Id) -join '|') + '#' + $active
    if ($sig -ne $lastSig) {
      $out = foreach ($a in $apps) {
        $ic = Get-AppIcon $a @($map[$a.Id])
        @{ id = $a.Id; name = $a.Name; n = @($map[$a.Id]).Count; img = $(if ($a.Id -eq $active) { $ic.active } else { $ic.normal }) }
      }
      Send @{ type = 'state'; active = $active; empty = $script:emptyImg; apps = @($out) }
      $lastSig = $sig
    }
  } catch {
    Send @{ type = 'error'; message = "$_ (regel $($_.InvocationInfo.ScriptLineNumber))" }
  }
  Start-Sleep -Milliseconds 400
}
