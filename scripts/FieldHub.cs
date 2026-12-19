using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyVersion("__VERSION__.0")]
[assembly: AssemblyFileVersion("__VERSION__.0")]
[assembly: AssemblyInformationalVersion("__VERSION__")]

static class FieldHub {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer {MaxJsonLength=Int32.MaxValue};
    static readonly Assembly Self = Assembly.GetExecutingAssembly();
    static bool Ready(string url) {
        try {
            var req=(HttpWebRequest)WebRequest.Create(url+"/api/ready");
            req.Timeout=1000;
            req.AllowAutoRedirect=false;
            req.Proxy=null;
            using(var res=req.GetResponse())
            using(var reader=new StreamReader(res.GetResponseStream())) {
                var info=Json.Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
                return (bool)info["ready"] && (string)info["db"]=="connected" && (string)info["version"]=="__VERSION__";
            }
        } catch {return false;}
    }
    static int CheckLocalInstall(string dir,string url,string password) {
        using(var client=new WebClient()){
            client.Proxy=null;
            client.Headers[HttpRequestHeader.ContentType]="application/json";
            var auth=Json.Deserialize<Dictionary<string,object>>(client.UploadString(url+"/api/login",Json.Serialize(new {username="admin",password=password})));
            client.Headers[HttpRequestHeader.Authorization]="Bearer "+(string)auth["token"];
            client.Headers[HttpRequestHeader.ContentType]="application/json";
            var summary=Json.Deserialize<Dictionary<string,object>>(client.UploadString(url+"/api/erp/work",Json.Serialize(new {action="summary"})));
            if(!summary.ContainsKey("counts"))return 4;
        }
        // Confirm that the scheduled process completed with the embedded runtime.
        string folder=Path.Combine(dir,"backups");
        for(int i=0;i<60;i++){
            if(Directory.Exists(folder) && Directory.GetFiles(folder,"*.db.sha256").Length>0){
                var psi=new ProcessStartInfo(Path.Combine(dir,"runtime","node.exe"),"runtime/backup.cjs --verify");
                psi.WorkingDirectory=dir;psi.CreateNoWindow=true;psi.UseShellExecute=false;
                psi.EnvironmentVariables["BACKUP_DIR"]=folder;
                using(var check=Process.Start(psi)){
                    if(check.WaitForExit(15000))return check.ExitCode;
                    check.Kill();return 5;
                }
            }
            Thread.Sleep(250);
        }
        return 6;
    }
    static void Extract(string dir) {
        Directory.CreateDirectory(Path.Combine(dir,"runtime"));
        foreach(var name in new[]{"node.exe","node-LICENSE.txt"}) {
            using(var src=Self.GetManifestResourceStream(name))
            using(var dst=File.Create(Path.Combine(dir,"runtime",name))) src.CopyTo(dst);
        }
        using(var raw=Self.GetManifestResourceStream("app-bundle.gz"))
        using(var gz=new GZipStream(raw,CompressionMode.Decompress))
        using(var reader=new StreamReader(gz)) {
            var payload=Json.Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
            foreach(var pair in (Dictionary<string,object>)payload["files"]) {
                var dest=Path.GetFullPath(Path.Combine(dir,pair.Key));
                if(!dest.StartsWith(dir+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException();
                Directory.CreateDirectory(Path.GetDirectoryName(dest));
                File.WriteAllBytes(dest,Convert.FromBase64String((string)pair.Value));
            }
        }
    }
    static string SetupPassword() {
        using(var form=new Form {Text="FieldHub · Local administrator",Width=465,Height=245,StartPosition=FormStartPosition.CenterScreen,MaximizeBox=false,FormBorderStyle=FormBorderStyle.FixedDialog}) {
            var prompt=new Label {Text="Sign in as admin. Choose a password of at least 12 characters.\nThis creates a local database on this PC only.",Left=16,Top=15,Width=420,Height=42};
            var password=new TextBox {Left=16,Top=62,Width=410,UseSystemPasswordChar=true};
            var confirm=new TextBox {Left=16,Top=116,Width=410,UseSystemPasswordChar=true};
            var save=new Button {Text="Create account",Left=266,Top=150,Width=160,Height=30,DialogResult=DialogResult.OK};
            form.Controls.AddRange(new Control[]{prompt,password,new Label{Text="Repeat password",Left=16,Top=94,Width=180},confirm,save});
            form.AcceptButton=save;
            while(form.ShowDialog()==DialogResult.OK) {
                if(password.Text.Trim().Length>=12 && password.Text==confirm.Text)return password.Text;
                MessageBox.Show("Use matching passwords with at least 12 characters.","FieldHub");
            }
            return null;
        }
    }
    static void Open(string url) {
        foreach(var location in new[]{Environment.SpecialFolder.ProgramFilesX86,Environment.SpecialFolder.ProgramFiles}) {
            var edge=Path.Combine(Environment.GetFolderPath(location),@"Microsoft\Edge\Application\msedge.exe");
            if(File.Exists(edge)){Process.Start(new ProcessStartInfo(edge,"--app="+url+" --window-size=1440,900"){UseShellExecute=true});return;}
        }
        Process.Start(new ProcessStartInfo(url){UseShellExecute=true});
    }
    [STAThread]
    static int Main(string[] args) {
        bool test=Array.IndexOf(args,"--verify-install")>=0;
        var dir=test?Path.Combine(Path.GetTempPath(),"fieldhub-"+Guid.NewGuid().ToString("N")):
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"MEP-FieldHub");
        Process server=null;
        try {
            Application.EnableVisualStyles();
            var flag=Path.Combine(dir,"local-mode");
            bool local=test||Array.IndexOf(args,"--local")>=0||Environment.GetEnvironmentVariable("MEP_LOCAL")=="1"||File.Exists(flag);
            if(!test && Array.IndexOf(args,"--cloud")>=0) local=false;
            else if(!local && String.IsNullOrEmpty(Environment.GetEnvironmentVariable("MEP_CLOUD_URL"))) {
                var choice=MessageBox.Show("Use your shared company server?\n\nYes   Open the hosted workspace\nNo    Use local records on this PC only\n\nLocal data does not synchronise with the hosted company.","FieldHub",MessageBoxButtons.YesNoCancel);
                if(choice==DialogResult.Cancel)return 0;
                local=choice==DialogResult.No;
            }
            if(!local) {
                string cloud=Environment.GetEnvironmentVariable("MEP_CLOUD_URL")??"https://mep-server-production.up.railway.app";
                var uri=new Uri(cloud);
                if(uri.Scheme!=Uri.UriSchemeHttps || !String.IsNullOrEmpty(uri.UserInfo))throw new Exception("Use an HTTPS company server address.");
                Open(uri.AbsoluteUri);return 0;
            }
            string port=test?"38926":"3000";
            string url="http://127.0.0.1:"+port;
            if(!test && Ready(url)){Open(url);return 0;}
            string database=test?Path.Combine(dir,"test.db"):(Environment.GetEnvironmentVariable("MEP_DB_PATH")??Path.Combine(dir,"mep_pm.db"));
            string password=test?Guid.NewGuid().ToString("N"):Environment.GetEnvironmentVariable("MEP_BOOTSTRAP_ADMIN_PASSWORD");
            if(!File.Exists(database) && (password??"").Length<12){
                password=SetupPassword();if(password==null)return 0;
            }
            Extract(dir);
            var psi=new ProcessStartInfo(Path.Combine(dir,"runtime","node.exe"),"dist/server-standalone.cjs");
            psi.WorkingDirectory=dir;psi.CreateNoWindow=true;psi.UseShellExecute=false;
            var env=psi.EnvironmentVariables;
            env["NODE_ENV"]="production";env["PORT"]=port;env["FIELDHUB_DESKTOP_LOCAL"]="1";
            env["MEP_DB_PATH"]=database;env["BACKUP_DIR"]=Path.Combine(dir,"backups");
            env["MEP_BOOTSTRAP_ADMIN_PASSWORD"]=password??"";
            foreach(var key in new[]{"NODE_OPTIONS","NODE_PATH","ODOO_URL","ORBIT_DATABASE","FIELDHUB_ERP_USERS"})env.Remove(key);
            server=Process.Start(psi);
            for(int i=0;i<100 && !server.HasExited;i++){
                if(Ready(url) && !server.HasExited) {
                    if(test) return File.Exists(database)?CheckLocalInstall(dir,url,password):3;
                    File.WriteAllText(flag,"Local mode. Use --cloud to open the hosted workspace.");
                    Open(url);return 0;
                }
                Thread.Sleep(400);
            }
            throw new Exception("Local server failed to start. Close older FieldHub servers using port 3000 before upgrading.");
        } catch(Exception e) {
            if(!test)MessageBox.Show(e.Message,"FieldHub");
            return 1;
        } finally {
            if(test) {
                if(server!=null && !server.HasExited){server.Kill();server.WaitForExit();}
                for(int n=0;n<20 && Directory.Exists(dir);n++) {
                    try {Directory.Delete(dir,true);}catch(IOException){Thread.Sleep(250);}
                }
            }
        }
    }
}
