using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.ServiceProcess;
using System.Threading;
using System.Windows.Forms;
using System.Reflection;

[assembly: AssemblyVersion("2.0.0.0")]
static class FieldHub {
    const string Origin = "http://127.0.0.1:8069";
    static void EnsureService(string name) {
        using (var service = new ServiceController(name)) {
            if (service.Status == ServiceControllerStatus.Stopped) service.Start();
            service.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(2));
        }
    }
    static void Ready() {
        for(int i=0; i<90; i++) {
            try {
                var request = (HttpWebRequest)WebRequest.Create(Origin + "/web/health");
                request.Proxy=null; request.Timeout=2000; request.AllowAutoRedirect=false;
                using(var response=(HttpWebResponse)request.GetResponse()) {
                    if(response.StatusCode == HttpStatusCode.OK) return;
                }
            } catch(WebException) {}
            Thread.Sleep(1000);
        }
        throw new Exception("FieldHub ERP health check failed.");
    }
    [STAThread]
    static int Main(string[] args) {
        try {
            if(args.Length!=0) throw new Exception("Legacy startup options are retired.");
            EnsureService("postgresql-x64-16");
            EnsureService("FieldHubERP");
            Ready();
            var legacy=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"MEP-FieldHub","mep_pm.db");
            if(File.Exists(legacy)) {
                var root=AppDomain.CurrentDomain.BaseDirectory;
                var process=new ProcessStartInfo(Path.Combine(root,"runtime","venv","Scripts","python.exe"),
                    "\"scripts\\migrate_sqlite_to_odoo.py\" \""+legacy+"\"");
                process.WorkingDirectory=root; process.UseShellExecute=false;
                using(var migration=Process.Start(process)) {
                    migration.WaitForExit();
                    if(migration.ExitCode!=0 || File.Exists(legacy))
                        throw new Exception("Upgrade blocked. Check migration permissions, coverage and reconciliation before opening FieldHub.");
                }
            }
            Process.Start(new ProcessStartInfo(Origin+"/fieldhub"){UseShellExecute=true});
            return 0;
        } catch(Exception error) {MessageBox.Show(error.Message,"FieldHub ERP");return 1;}
    }
}
