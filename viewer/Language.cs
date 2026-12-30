namespace Downlore.PlaybackViewer;

// Downlore passes the language of its interface; on its own the viewer follows Windows.
internal static class Language
{
    private static readonly bool Italian = (Environment.GetEnvironmentVariable("DOWNLORE_LANG")
        ?? System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName) == "it";
    internal static string Pick(string italian, string english) => Italian ? italian : english;
}
