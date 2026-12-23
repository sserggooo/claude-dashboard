// Shows a Windows toast; a click opens the address. Compiled only into the program (TOAST): it needs the Windows metadata
// files. The fallback is scripts/notify.ps1.
#if TOAST
using System.Security;
using System.Text.RegularExpressions;
using Windows.Data.Xml.Dom;
using Windows.UI.Notifications;

public static class DashToast {
  // Toasts need a registered program: PowerShell is one on every Windows.
  const string AppId = @"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe";
  // XML refuses control characters (colour codes of a terminal, for example): without them the toast is still shown
  static string Safe(string s) { return SecurityElement.Escape(Regex.Replace(s, @"[\x00-\x08\x0B\x0C\x0E-\x1F]", "")); }

  public static string Run(string title, string body, string url) {
    var doc = new XmlDocument();
    doc.LoadXml("<toast activationType=\"protocol\" launch=\"" + Safe(url) + "\"><visual><binding template=\"ToastGeneric\"><text>" + Safe(title)
      + "</text><text>" + Safe(body) + "</text></binding></visual><audio src=\"ms-winsoundevent:Notification.Default\"/></toast>");
    ToastNotificationManager.CreateToastNotifier(AppId).Show(new ToastNotification(doc));
    return "shown";
  }
}
#endif
