// Position Check / Windows. No elevated access, background service or network.
// The browser starts a separate, short-lived process for each native message.
using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Drawing;
using System.Windows.Forms;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Reflection;
using Microsoft.Win32;

[assembly: AssemblyTitle("Position Check")]
[assembly: AssemblyProduct("Position Check")]
[assembly: AssemblyVersion("2.1.0.0")]

internal static class Program {
    [STAThread]
    public static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "--mcp") return LocalReader.Run();
        if (args.Length > 0) return NativeHost.Run(args);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            var appData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            Application.Run(new SetupForm(new Pairing(appData, new UserRegistration())));
        } catch {
            MessageBox.Show("The setup window could not open. Check the extracted folder and Windows permissions.",
                            "Position Check", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        return 0;
    }
}

internal interface Registration {
    string Read();
    void Add(string manifest);
    void Remove(string manifest);
}

internal sealed class UserRegistration : Registration {
    const string KeyName = @"Software\Google\Chrome\NativeMessagingHosts\com.positioncheck.file";
    public string Read() {
        using (var k = Registry.CurrentUser.OpenSubKey(KeyName, false)) {
            if (k == null) return null;
            var raw = k.GetValue("", null, RegistryValueOptions.DoNotExpandEnvironmentNames);
            if (!(raw is string) || k.GetValueKind("") != RegistryValueKind.String)
                throw new IOException("Unknown Windows registration.");
            return (string)raw;
        }
    }
    public void Add(string path) {
        if (Read() != null) throw new IOException();
        using (var k = Registry.CurrentUser.CreateSubKey(KeyName)) {
            if (k == null || k.GetValue("", null) != null) throw new IOException();
            k.SetValue("", path, RegistryValueKind.String);
        }
        if (Read() != path) throw new IOException();
    }
    public void Remove(string path) {
        if (Read() != path) throw new IOException();
        using (var k = Registry.CurrentUser.OpenSubKey(KeyName, true)) {
            if (k == null || (string)k.GetValue("") != path || k.SubKeyCount != 0 || k.ValueCount != 1)
                throw new IOException();
        }
        Registry.CurrentUser.DeleteSubKey(KeyName, true);
    }
}

internal sealed class Pairing {
    const string FileName = "Position-Check.json";
    const string HostFile = "com.positioncheck.file.json";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    readonly Registration registration;
    readonly string root;
    public readonly string DefaultFolder;
    public string Id, Local, Cloud, Host;
    string configPath, original, manifestPath;
    public bool Registered { get { return Host != null; } }
    public Pairing(string data, Registration store) {
        registration = store;
        root = Path.Combine(data, "PositionCheck", "FileHelper");
        DefaultFolder = Path.Combine(data, "PositionCheck", "Snapshots");
    }
    static void Check(bool ok) { if (!ok) throw new IOException("Check setup details."); }
    internal static bool IsId(string id) { return id != null && Regex.IsMatch(id, @"\A[a-p]{32}\z"); }
    static string Hash(string file) {
        using (var hash = SHA256.Create())
        using (var stream = File.OpenRead(file))
            return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }
    internal static string IdForPath(string dir) {
        // Chromium uses UTF-16LE and an uppercase drive letter on Windows.
        var normal = Char.ToUpperInvariant(dir[0]) + dir.Substring(1);
        using (var hash = SHA256.Create()) {
            var b = hash.ComputeHash(Encoding.Unicode.GetBytes(normal));
            var id = new StringBuilder(32);
            for (int i=0; i<16; i++) id.Append((char)('a'+(b[i]>>4))).Append((char)('a'+(b[i]&15)));
            return id.ToString();
        }
    }
    internal static void SafePath(string path, bool allowNew) {
        Check(!String.IsNullOrWhiteSpace(path) && path.Length < 246 &&
              Regex.IsMatch(path, @"\A[A-Za-z]:\\[^:]+\z") && Path.GetFullPath(path) == path);
        var drive = new DriveInfo(path.Substring(0,3));
        Check(drive.DriveType == DriveType.Fixed && drive.DriveFormat == "NTFS");
        var current = drive.RootDirectory.FullName;
        bool missing = false;
        foreach (var part in path.Substring(3).Split('\\')) {
            Check(part.Length>0 && part.IndexOfAny(Path.GetInvalidFileNameChars())<0 &&
                  !Regex.IsMatch(part, @"[. ]\z|~\d|^(?:aux|nul|prn|con|com\d|lpt\d)(?:\.|$)", RegexOptions.IgnoreCase));
            current = Path.Combine(current, part);
            if (missing) continue;
            try {
                var attr = File.GetAttributes(current);
                Check((attr & FileAttributes.ReparsePoint) == 0);
            } catch (FileNotFoundException) { Check(allowNew); missing=true; }
              catch (DirectoryNotFoundException) { Check(allowNew); missing=true; }
        }
    }
    internal static string BundledId(string directory) {
        SafePath(directory, false);
        Check(Directory.Exists(directory) && Bundle.Names.Length==Bundle.Hashes.Length && Bundle.Names.Length>0);
        for (int i=0; i<Bundle.Names.Length; i++) {
            var f=Path.Combine(directory, Bundle.Names[i]);
            SafePath(f, false);
            Check(new FileInfo(f).Length < 2097152 && Hash(f)==Bundle.Hashes[i]);
        }
        foreach (string f in Directory.GetFiles(directory))
            Check(Bundle.Names.Contains(Path.GetFileName(f)));
        return IdForPath(directory);
    }
    static string Q(string value) {
        return value==null ? "null" : "\"" + value.Replace("\\","\\\\").Replace("\"","\\\"") + "\"";
    }
    static string Settings(string id, string local, string cloud) {
        return "{\"extensionId\":"+Q(id)+",\"local\":"+Q(local)+",\"cloud\":"+Q(cloud)+"}";
    }
    static string Manifest(string id, string exe) {
        return "{\"name\":\"com.positioncheck.file\",\"description\":\"Position Check file writer\","+
               "\"type\":\"stdio\",\"path\":"+Q(exe)+",\"allowed_origins\":[\"chrome-extension://"+id+"/\"]}";
    }
    static void Create(string file, string data) {
        using (var fs = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
            var bytes=Utf8.GetBytes(data);
            fs.Write(bytes,0,bytes.Length);
            fs.Flush(true);
        }
    }
    static string ReadSmall(string file) {
        SafePath(file, false);
        Check(new FileInfo(file).Length<=8192);
        return File.ReadAllText(file, Utf8);
    }
    static bool Same(string a, string b) { return String.Equals(a,b,StringComparison.OrdinalIgnoreCase); }
    static string NewTarget(string folder, bool allowNew) {
        SafePath(folder,allowNew);
        Check(Directory.Exists(folder) || (allowNew && !File.Exists(folder)));
        var result=Path.Combine(folder,FileName);
        SafePath(result,true);
        Check(!File.Exists(result) && !Directory.Exists(result));
        return result;
    }
    public void Load() {
        string entry=registration.Read();
        if (entry==null) return;
        // Only manage this installer's own known files. Never adopt another host.
        SafePath(entry,false);
        var folder=Path.GetDirectoryName(entry);
        Check(Path.GetFileName(entry)==HostFile && Same(Path.GetDirectoryName(folder),root)
            && Regex.IsMatch(Path.GetFileName(folder),@"\A[a-f0-9]{32}\z"));
        var exe=Path.Combine(folder,"Position-Check.exe");
        SafePath(exe,false);
        Check(Hash(exe)==Hash(Assembly.GetExecutingAssembly().Location));
        string cfg=Path.Combine(folder,"host-config.json");
        var raw=ReadSmall(cfg);
        var match=Regex.Match(raw,@"\A\{""extensionId"":""([a-p]{32})"",""local"":""([^""]+)"",""cloud"":(null|""([^""]+)"")\}\z");
        Check(match.Success);
        string id=match.Groups[1].Value, local=match.Groups[2].Value.Replace("\\\\","\\");
        string cloud=match.Groups[4].Success ? match.Groups[4].Value.Replace("\\\\","\\") : null;
        Check(raw==Settings(id,local,cloud) && ReadSmall(entry)==Manifest(id,exe));
        Check(Path.GetFileName(local)==FileName && (cloud==null || Path.GetFileName(cloud)==FileName));
        Local=local; Cloud=cloud; Id=id; Host=exe;
        manifestPath=entry; configPath=cfg; original=raw;
    }
    public void Install(string id,string localFolder,string cloudFolder) {
        Check(!Registered && registration.Read()==null && IsId(id));
        var local=NewTarget(localFolder,Same(localFolder,DefaultFolder));
        var cloud=cloudFolder==null ? null : NewTarget(cloudFolder,false);
        Check(!Same(local,cloud));
        var directory=Path.Combine(root,Guid.NewGuid().ToString("N"));
        SafePath(directory,true);
        Check(!Directory.Exists(directory));
        if (Same(localFolder,DefaultFolder)) Directory.CreateDirectory(localFolder);
        SafePath(localFolder,false);
        Directory.CreateDirectory(directory);
        SafePath(directory,false);
        string exe=Path.Combine(directory,"Position-Check.exe");
        string manifest=Path.Combine(directory,HostFile);
        var self=Assembly.GetExecutingAssembly().Location;
        File.Copy(self,exe,false);
        Check(Hash(self)==Hash(exe));
        Create(Path.Combine(directory,"host-config.json"),Settings(id,local,cloud));
        Create(manifest,Manifest(id,exe));
        registration.Add(manifest);
        Load();
        Check(Registered && Id==id);
    }
    public void AddCloud(string folder) {
        Check(Registered && Cloud==null && registration.Read()==manifestPath && ReadSmall(configPath)==original);
        string file=NewTarget(folder,false);
        Check(!Same(file,Local));
        var temp=configPath+"."+Guid.NewGuid().ToString("N")+".tmp";
        Create(temp,Settings(Id,Local,file));
        Check(ReadSmall(configPath)==original);
        File.Replace(temp,configPath,null);
        Load();
    }
    public string ClientConfig() {
        Check(Registered && registration.Read()==manifestPath);
        return "{\"mcpServers\":{\"position-check\":{\"command\":"+Q(Host)+",\"args\":[\"--mcp\"]}}}";
    }
    public void Remove() {
        Check(Registered && registration.Read()==manifestPath && ReadSmall(manifestPath)==Manifest(Id,Host));
        registration.Remove(manifestPath);
        Host=null;
    }
}

internal sealed class SetupForm : Form {
    static readonly Color Ink=Color.FromArgb(20,42,61);
    static readonly Color Teal=Color.FromArgb(0,104,89);
    static readonly Color Hint=Color.FromArgb(59,79,96);
    readonly Pairing pairing;
    string folder;
    string detected;
    readonly Font normal=new Font("Segoe UI",10f);
    readonly Font strong=new Font("Segoe UI",10f,FontStyle.Bold);
    readonly Font headline=new Font("Segoe UI",17f,FontStyle.Bold);
    readonly Font small=new Font("Segoe UI",9f);
    Label status;
    public SetupForm(Pairing p) {
        pairing=p;
        folder=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"extension");
        Text="Position Check  |  File setup";
        BackColor=Color.White;
        Font=normal;
        ForeColor=Ink;
        StartPosition=FormStartPosition.CenterScreen;
        AutoScaleMode=AutoScaleMode.None;
        ClientSize=new Size(572,524);
        MaximizeBox=false;
        FormBorderStyle=FormBorderStyle.FixedDialog;
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        try { pairing.Load(); }
        catch {
            Header("Existing helper detected");
            Line("Setup will leave your current helper in place. If automatic updates work, keep using that version.",116,58);
            Line("To switch versions, disconnect linked files in the original extension, then use its original removal instructions. Your last saved files remain.",190,94);
            ActionButton("Close",376,453,164,true,delegate { Close(); });
            return;
        }
        if (pairing.Registered) Done();
        else Start();
    }
    Label Line(string text,int y,int height) {
        var label=new Label { Text=text, ForeColor=Hint, Location=new Point(28,y), Size=new Size(516,height),
                              Font=normal,UseMnemonic=false };
        Controls.Add(label);return label;
    }
    void Header(string title) {
        Controls.Clear();
        var top=new Panel {BackColor=Ink,Location=new Point(0,0),Size=new Size(572,55)};
        top.Controls.Add(new Label {Text="POSITION CHECK",ForeColor=Color.White,Font=strong,
                         Location=new Point(28,16),Size=new Size(280,25)});
        top.Controls.Add(new Label {Text="WINDOWS     /     2.1",ForeColor=Color.FromArgb(143,227,201),
                         Location=new Point(360,17),Size=new Size(180,24),TextAlign=ContentAlignment.TopRight,Font=small});
        Controls.Add(top);
        var heading=Line(title,70,42);heading.Font=headline;heading.ForeColor=Ink;
    }
    Button ActionButton(string text,int x,int y,int w,bool primary,EventHandler click) {
        var b=new Button { Text=text,Location=new Point(x,y),Size=new Size(w,39),
            Font=primary?strong:normal,FlatStyle=FlatStyle.Flat,BackColor=primary?Teal:Color.White,
            ForeColor=primary?Color.White:Ink,Cursor=Cursors.Hand };
        b.FlatAppearance.BorderColor=primary?Teal:Color.FromArgb(194,209,215);
        b.Click+=click;
        Controls.Add(b);return b;
    }
    TextBox Field(string text,string name,int y,int width,bool editable) {
        var box=new TextBox {Text=text, AccessibleName=name, Location=new Point(28,y),Size=new Size(width,28),
            Font=normal,ReadOnly=!editable,BackColor=Color.FromArgb(243,248,249),BorderStyle=BorderStyle.FixedSingle};
        Controls.Add(box); return box;
    }
    string Browse(string label) {
        using (var d=new FolderBrowserDialog {Description=label,ShowNewFolderButton=true}) {
            if (d.ShowDialog(this)==DialogResult.OK) return d.SelectedPath;
        }
        return null;
    }
    void ErrorText(string text) { status.Text=text;status.ForeColor=Color.FromArgb(152,54,30); }
    void Start() {
        Header("Keep a file on this PC");
        Line("First load the extension folder in your browser. This optional helper registers for your Windows user and one extension only.",115,49);
        if (Directory.Exists(folder)) {
            try { detected=Pairing.BundledId(folder); }
            catch {
                Line("The extension files could not be verified. Extract a fresh copy from the release into a private, local NTFS folder. Keep the two items together.",189,95);
                ActionButton("Close",376,453,164,true,delegate{Close();});
                return;
            }
        }
        var idLabel=Line(detected==null?"Paste the extension ID shown in Manage files":"Extension found  /  Check this ID against Manage files",172,26);
        idLabel.Font=strong;
        var id=Field(detected??"","Extension ID",201,348,detected==null);
        id.MaxLength=32;
        ActionButton("Other folder…",390,194,154,false,delegate{
            string chosen=Browse("Choose the folder you loaded in your browser. It must contain this release's manifest.json.");
            if (chosen==null) return;
            try {
                string candidate=Pairing.BundledId(chosen);
                folder=chosen;
                detected=candidate;
                id.Text=candidate;
                id.ReadOnly=true;
                idLabel.Text="Extension found  /  Check this ID against Manage files";
                status.Text="Folder verified. Confirm that the ID matches the one in your browser.";
                status.ForeColor=Teal;
            } catch { ErrorText("The files did not match this release. The previous selection is unchanged."); }
        });
        var folderLabel=Line("Private folder for Position-Check.json",243,25);
        folderLabel.Font=strong;
        var local=Field(pairing.DefaultFolder,"Local folder",273,395,false);
        ActionButton("Choose…",434,266,110,false,delegate{
            var path=Browse("Choose an unsynced, private local folder with no Position-Check.json.");
            if (path!=null) local.Text=path;
        });
        Line("The extension will save tickers, quantities, CFD directions and time in plain text after you connect it. Keep this folder outside backups and cloud services. You can add a separate synced folder later.",322,71);
        status=Line("Local only. No administrator access needed.",403,46);status.Font=small;status.ForeColor=Teal;
        ActionButton("Cancel",28,459,122,false,delegate{ Close(); });
        ActionButton("Set up local file",311,459,233,true,delegate{
            if (!Pairing.IsId(id.Text)) {ErrorText("Use the 32 letters shown by your own Position Check extension.");return;}
            try {
                if (detected!=null && Pairing.BundledId(folder)!=id.Text) throw new IOException();
                if (File.Exists(Path.Combine(local.Text,"Position-Check.json"))) {
                    ErrorText("That file already exists. Choose a fresh private folder.");return;
                }
                pairing.Install(id.Text,local.Text,null);
                Done();
            } catch {
                ErrorText("Could not verify setup. Check Windows permissions and the folder. Reopen this app to check registration before retrying.");
            }
        });
    }
    void Done() {
        Header("Connect in your browser");
        var first=Line("1    Open Position Check → Manage files",120,28);first.Font=strong;
        Line("Choose Connect local file via helper. Review the browser permission.\nExtension ID   "+pairing.Id,151,55);
        var second=Line("2    Check the first update",213,27);second.Font=strong;
        Line("Keep one unlocked Invest Home tab open. Check the last write time, then check again after 15 minutes.",245,48);
        Field(pairing.Local,"Local snapshot path",294,516,false);
        var add=ActionButton(pairing.Cloud==null?"Add cloud folder…":"Cloud folder linked",28,338,217,false,delegate{
            var path=Browse("Select a private folder already mirrored by your drive app. Use a new destination.");
            if (path==null) return;
            if (MessageBox.Show(this,"Allow this second folder?\n\n"+path+"\n\nAfter you turn on cloud sync in the extension, your drive app may upload unencrypted positions. This app cannot verify who can read the folder.",
                     "Add a synced folder",MessageBoxButtons.OKCancel,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.OK) return;
            try { pairing.AddCloud(path); Done(); status.Text="Folder allowed. Use the cloud switch in the extension to connect it."; }
            catch { ErrorText("Select another local NTFS folder without an existing snapshot, links or online-only files."); }
        });
        add.Enabled=pairing.Cloud==null;
        ActionButton("Copy desktop MCP config",258,338,286,false,delegate{
            try {
                Clipboard.SetText(pairing.ClientConfig());
                status.Text="Copied a desktop client configuration with a local program path. No holdings copied. Add it only to a trusted client.";
                status.ForeColor=Teal;
            } catch { ErrorText("Unable to copy the configuration. Reopen setup and try again."); }
        });
        status=Line("Optional MCP access lets a compatible desktop client read saved quantities. Each AI client needs its own setup.",391,60);
        status.Font=small;
        ActionButton("Unregister helper",28,459,204,false,delegate {
            if (MessageBox.Show(this,"Stop new browser writes from this helper? Saved files and program files remain. Remove desktop AI connections separately.",
                 "Unregister Position Check",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes) return;
            try { pairing.Remove();Close(); }
            catch { ErrorText("Unable to verify or remove the registration. No portfolio files were deleted."); }
        });
        ActionButton("Close",398,459,146,true,delegate { Close(); });
    }
}
