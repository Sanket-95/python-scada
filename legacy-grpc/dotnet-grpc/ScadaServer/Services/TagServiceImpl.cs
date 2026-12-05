using Grpc.Core;
using ScadaGrpc;

namespace ScadaServer.Services;

public sealed class TagServiceImpl : TagService.TagServiceBase
{
    private readonly TagStore _store;
    public TagServiceImpl(TagStore store) => _store = store;

    public override Task<SetTagsResponse> SetTags(SetTagsRequest req, ServerCallContext ctx)
    {
        var pairs = req.Tags.Select(t => (t.Name.Trim(), t.Value));
        var written = _store.SetMany(pairs);
        return Task.FromResult(new SetTagsResponse { Success = true, Count = written.Count });
    }

    public override async Task Watch(WatchRequest req,
        IServerStreamWriter<TagEvent> stream, ServerCallContext ctx)
    {
        var ch = System.Threading.Channels.Channel.CreateUnbounded<TagValue>(
            new System.Threading.Channels.UnboundedChannelOptions { SingleReader = true });

        void OnChange(TagValue tv) => ch.Writer.TryWrite(tv);
        _store.Subscribe(OnChange);
        try
        {
            // Send only the most recently published batch first, so a client that
            // connects (or reconnects after a crash) after the .NET side has already
            // been running gets the last message immediately instead of waiting for
            // the next change — without replaying every tag ever set.
            foreach (var tv in _store.GetLastBatch())
                await stream.WriteAsync(new TagEvent { Tag = tv, Timestamp = DateTime.UtcNow.ToString("O") });

            await foreach (var tv in ch.Reader.ReadAllAsync(ctx.CancellationToken))
                await stream.WriteAsync(new TagEvent { Tag = tv, Timestamp = DateTime.UtcNow.ToString("O") });
        }
        catch (OperationCanceledException) { }
        finally { _store.Unsubscribe(OnChange); ch.Writer.TryComplete(); }
    }
}
