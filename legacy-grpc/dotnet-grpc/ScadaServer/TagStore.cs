using System.Collections.Concurrent;
using ScadaGrpc;

namespace ScadaServer;

public sealed class TagStore
{
    private readonly ConcurrentDictionary<string, TagValue> _tags = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<Action<TagValue>> _watchers = new();
    private readonly object _lock = new();
    private volatile IReadOnlyList<TagValue> _lastBatch = Array.Empty<TagValue>();

    public IReadOnlyList<TagValue> SetMany(IEnumerable<(string name, string value)> items)
    {
        var results = new List<TagValue>();
        foreach (var (name, value) in items)
        {
            var tv = new TagValue { Name = name, Value = value, Timestamp = DateTime.UtcNow.ToString("O") };
            _tags[name] = tv;
            Notify(tv);
            results.Add(tv);
        }
        _lastBatch = results;
        return results;
    }

    public IOrderedEnumerable<TagValue> GetAll() =>
        _tags.Values.OrderBy(t => t.Name, StringComparer.OrdinalIgnoreCase);

    // The tags from the most recent SetMany call only — used to replay the
    // last published message to a client that just (re)connected.
    public IReadOnlyList<TagValue> GetLastBatch() => _lastBatch;

    public void Subscribe(Action<TagValue> h)   { lock (_lock) _watchers.Add(h); }
    public void Unsubscribe(Action<TagValue> h) { lock (_lock) _watchers.Remove(h); }

    private void Notify(TagValue tv)
    {
        Action<TagValue>[] snap;
        lock (_lock) snap = _watchers.ToArray();
        foreach (var h in snap) h(tv);
    }
}
