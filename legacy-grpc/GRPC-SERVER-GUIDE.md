# gRPC Server — Beginner's Guide (for the MVVM team)

This explains, in plain language, how the little gRPC server in `dotnet-grpc/ScadaServer`
works, so you can rebuild the same thing (or paste it) inside your existing WPF/MVVM app.
No prior gRPC knowledge needed.

---

## 0. New to gRPC? Practice first (hands-on, no copy-paste)

Before touching the real project, build a tiny throwaway gRPC server yourself so the
concepts stick. Do this in a separate scratch folder, outside this repo — and write the
code yourself using these steps, don't copy from section 2 below.

1. **Create a fresh console project.** New folder (e.g. `PracticeGrpcServer`), then
   `dotnet new console` inside it. Keep it separate from `ScadaServer`.
2. **Add the 3 gRPC NuGet packages**: `Google.Protobuf`, `Grpc.Core`, `Grpc.Tools`
   (via `dotnet add package <name>`).
3. **Write your own `.proto` file.** Make a `Protos` folder, add a `.proto` file.
   Invent something simple to practice with — e.g. a "Greeter" service with one method
   that takes a name and returns a greeting. Use `tag.proto` (section 2 below) only as a
   reference for the *shape*, not to copy field names from.
4. **Wire the proto into your `.csproj`**: add an `ItemGroup` with a `<Protobuf>` entry
   pointing at your proto file, `GrpcServices="Server"` since this project *is* the
   server.
5. **Build once, just to generate code.** Run `dotnet build`, then look inside
   `obj/Debug/net8.0/Protos/` — you'll find auto-generated `.cs` files. Open (don't
   edit) them to see the base class you're about to implement, e.g.
   `YourService.YourServiceBase`.
6. **Implement the service.** Create a class that inherits from that generated base
   class and override the method(s) it exposes, returning a response object for each.
7. **Write `Program.cs`.** Create a `Server` object, register your service with
   `.BindService(...)`, give it a port via `ServerPort` + `ServerCredentials.Insecure`,
   call `server.Start()`, then keep the process alive (e.g. `Console.ReadLine()`).
8. **Run it** (`dotnet run`) and confirm it's listening:
   `netstat -ano | findstr :<yourport>`.
9. **Test it from the terminal without writing a client** — install `grpcurl` and call
   your method directly. Fastest feedback loop while learning.
10. **(Stretch) Write a client.** Second console project, same proto but
    `GrpcServices="Client"`, create a `GrpcChannel` + generated client class, call your
    method. This mirrors exactly what the MVVM app does to call `SetTags` in section 4.

Once this mini version works end-to-end, the real explanation below will make a lot more
sense — everything in `ScadaServer` is the exact same 10 steps, just with tags instead of
greetings.

---

## 1. What is this thing, in one sentence?

It's a small program that:
1. Keeps the **latest value of every tag/variable** in memory (like a live dictionary:
   `"Tank1_Level" → "82.5"`).
2. Lets **other programs** (like our Node.js backend) connect to it over the network and
   **watch** those values change in real time.

Think of it like a radio station:
- Your app is the **broadcaster** — it announces "Tank1_Level is now 82.5".
- The gRPC server is the **radio tower** — it remembers the last announcement and
  re-broadcasts every new one to anyone tuned in.
- Node.js is the **listener** — it tunes in and hears every update, plus the last
  announcement immediately when it tunes in late.

---

## 2. The 4 things you actually need to know

### ① The "contract" file — `tag.proto`

gRPC needs a file that says *exactly* what data looks like and what functions exist.
This is the `.proto` file. Ours (`dotnet-grpc/proto/tag.proto`) says:

```proto
service TagService {
  rpc SetTags (SetTagsRequest)  returns (SetTagsResponse);   // "send data in"
  rpc Watch   (WatchRequest)    returns (stream TagEvent);   // "stream data out"
}

message TagValue {
  string name      = 1;   // e.g. "Tank1_Level"
  string value     = 2;   // e.g. "82.5"
  string timestamp = 3;
}
```

You don't write any networking code by hand — when you build the project, gRPC tools
read this file and **auto-generate** a C# class called `TagService` with a ready-made
`SetTags(...)` method you can just call. That's the magic of gRPC.

### ② The NuGet packages

Add these 3 packages to whichever `.csproj` you embed this into:

```xml
<PackageReference Include="Google.Protobuf" Version="3.27.0" />
<PackageReference Include="Grpc.Core"       Version="2.46.6" />
<PackageReference Include="Grpc.Tools"      Version="2.62.0" />
<!-- and link the same tag.proto file so it gets generated in your project too -->
```

### ③ The port

The server listens on **port `50055`** on your local machine (`0.0.0.0:50055` = "any
network interface, port 50055"). Node.js connects to `localhost:50055`. That's the whole
"address" of this system — one number. If you ever run two things on the same machine,
just make sure nothing else already uses `50055`.

It uses `ServerCredentials.Insecure` — meaning **no password/certificate**, plain
connection. Fine for a local/trusted network; not something you'd expose to the internet
as-is.

### ④ The "Send" method — `SetTags`

This is the one method your MVVM app actually needs to **call** whenever a value
changes. In noob terms: *"Hey server, remember this new value."*

```csharp
// One-time setup (do this once when your app starts):
var channel = GrpcChannel.ForAddress("http://localhost:50055");
var client  = new TagService.TagServiceClient(channel);

// Every time a value changes in your app, call this:
await client.SetTagsAsync(new SetTagsRequest
{
    Tags = { new TagValue { Name = "Tank1_Level", Value = "82.5" } }
});
```

That's it. You can send one tag or a whole batch of tags in a single call by adding
more `TagValue` entries to `Tags`.

---

## 3. How the server remembers the "last value" (no DB needed)

Everything lives in memory, in a class called `TagStore`. It's just a dictionary:

```csharp
ConcurrentDictionary<string, TagValue> _tags;   // name -> latest value, always up to date
```

- Whenever `SetTags` is called, it overwrites the entry for that tag name.
- If a listener (Node.js) connects **after** your app already sent data — or reconnects
  after a crash — the server immediately replays the **last batch of tags it sent**, so
  the listener isn't left blank. This is why you don't need to worry about "did the
  listener miss it" — the server always has the answer ready.
- Nothing is written to disk. If the server process restarts, memory is cleared (this is
  intentional — it's a live cache, not a database).

---

## 4. Building this from scratch — checklist

If your MVVM app doesn't have gRPC yet, here's the whole recipe:

1. **Copy** `dotnet-grpc/proto/tag.proto` into your solution (e.g. `Proto/tag.proto`).
2. **Add the 3 NuGet packages** above to your `.csproj`, and reference the proto file:
   ```xml
   <ItemGroup>
     <Protobuf Include="Proto\tag.proto" GrpcServices="Client" />
   </ItemGroup>
   ```
   Use `GrpcServices="Client"` since your MVVM app only needs to **send** (call
   `SetTags`) — it doesn't need to run its own server. The actual server
   (`ScadaServer`) keeps running separately, exactly as it does today.
3. **Create the channel + client once**, e.g. in `App.xaml.cs` on startup, and keep it
   around (a static/singleton is fine — don't recreate it per call).
4. **Call `SetTagsAsync(...)`** wherever your ViewModel currently updates a value that
   the SCADA screen needs to know about (e.g. inside a property setter, or wherever
   your PLC/OPC polling loop updates a reading).
5. **Wrap the call in a try/catch.** If the `ScadaServer` process isn't running yet, the
   call will throw — just log it and move on; nothing crashes, and once the server comes
   back up your next `SetTags` call will succeed normally.

That's the entire integration — one file (`tag.proto`), 3 packages, one client object,
and one method call (`SetTagsAsync`) sprinkled wherever a value changes.

---

## 5. Quick glossary

| Term | Plain meaning |
|---|---|
| gRPC | A way for two programs to call each other's functions over the network, using a shared "contract" file (`.proto`) instead of writing custom networking code. |
| `.proto` file | The contract — defines what data and functions exist. Auto-generates C# classes for you. |
| Server | The program that stays running and holds the current values (`ScadaServer`). |
| Client | Any program that connects to the server to send or receive data (your MVVM app, Node.js). |
| `SetTags` | The "send a value" call — client → server. |
| `Watch` | The "stream live updates" call — server → client, used by Node.js, not needed by the MVVM app. |
| Port `50055` | The "phone number" the server listens on. |
