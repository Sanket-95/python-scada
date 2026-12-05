namespace ScadaServer;

public static class ConsoleMenu
{
    public static void Run(TagStore store, int port)
    {
        Console.ForegroundColor = ConsoleColor.Cyan;
        Console.WriteLine(@"
  ╔══════════════════════════════════════════╗
  ║   PROTOVEC SCADA  —  gRPC Tag Server     ║
  ╚══════════════════════════════════════════╝");
        Console.ResetColor();
        Console.WriteLine($"  gRPC  → 0.0.0.0:{port}\n");
        Console.WriteLine("  Send tags in either format:");
        Console.WriteLine("    { key1: value1, key2: value2 }");
        Console.WriteLine("    key1 = value1 , key2 = value2");
        Console.WriteLine("  Commands:  list  |  clear  |  exit\n");

        while (true)
        {
            Console.Write("SCADA> ");
            var line = Console.ReadLine()?.Trim();
            if (string.IsNullOrEmpty(line)) continue;

            switch (line.ToLowerInvariant())
            {
                case "list": case "ls":
                    var tags = store.GetAll().ToList();
                    if (tags.Count == 0) { Console.WriteLine("  (no tags)"); break; }
                    Console.ForegroundColor = ConsoleColor.Cyan;
                    Console.WriteLine();
                    foreach (var t in tags)
                        Console.WriteLine($"  {t.Name,-32} = {t.Value}");
                    Console.WriteLine($"\n  {tags.Count} tag(s)");
                    Console.ResetColor();
                    break;

                case "clear": case "cls":
                    Console.Clear(); break;

                case "exit": case "quit": case "q":
                    Console.ForegroundColor = ConsoleColor.DarkGray;
                    Console.WriteLine("  Shutting down…");
                    Console.ResetColor();
                    return;

                default:
                    ParseAndSend(line, store);
                    break;
            }
        }
    }

    // Supports:
    //   { key1: val1, key2: val2 }      ← JSON-style braces
    //   key1: val1, key2: val2          ← colon-separated
    //   key1 = val1, key2 = val2        ← equals-separated
    private static void ParseAndSend(string line, TagStore store)
    {
        // Strip outer braces
        var s = line.Trim();
        if (s.StartsWith('{')) s = s[1..];
        if (s.EndsWith('}'))   s = s[..^1];

        // Normalise: collapse spaces around = and : into a single separator
        // Then split on comma
        var pairs = new List<(string name, string value)>();
        foreach (var segment in s.Split(',', StringSplitOptions.RemoveEmptyEntries))
        {
            var seg = segment.Trim();
            int sep = seg.IndexOf(':');
            if (sep <= 0) sep = seg.IndexOf('=');
            if (sep <= 0)
            {
                Console.ForegroundColor = ConsoleColor.Red;
                Console.WriteLine($"  ✘  can't parse: '{seg}'  (expected  key: value)");
                Console.ResetColor();
                continue;
            }
            var name  = seg[..sep].Trim();
            var value = seg[(sep + 1)..].Trim();
            if (name.Length > 0)
                pairs.Add((name, value));
        }

        if (pairs.Count == 0) return;

        store.SetMany(pairs);

        var ts = DateTime.Now.ToString("HH:mm:ss");
        Console.ForegroundColor = ConsoleColor.Green;
        Console.WriteLine($"\n  [{ts}]  {pairs.Count} tag(s) written:");
        foreach (var (name, value) in pairs)
            Console.WriteLine($"    ✔  {name,-32} = {value}");
        Console.ResetColor();
    }
}
