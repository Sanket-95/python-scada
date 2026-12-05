# `dotnet-grpc` Folder — What Each File Does

This is a map of every file in `dotnet-grpc/`, what it's for, and how they connect to
each other. Read top to bottom — it roughly follows the order data flows through the
app when it starts up.

```
dotnet-grpc/
├── proto/
│   └── tag.proto                      ← the contract (data + methods)
└── ScadaServer/
    ├── ScadaServer.csproj             ← project settings + packages
    ├── Program.cs                     ← app entry point, starts the server
    ├── ConsoleMenu.cs                 ← the "SCADA>" typing interface
    ├── TagStore.cs                    ← in-memory storage of tag values
    └── Services/
        └── TagServiceImpl.cs          ← the actual gRPC logic (SetTags / Watch)
```

---

## `proto/tag.proto`

**What it is:** The contract. Defines what data looks like (`TagValue`, `TagEvent`, ...)
and what remote calls exist (`SetTags`, `Watch`). Written in Protocol Buffers syntax, not
C#.

**What it's for:** This is the single source of truth shared between *every* program that
talks gRPC in this system — the .NET server, the Node.js backend, and (once embedded)
the MVVM app. Nobody hand-writes networking/serialization code; the build tools read this
file and generate it for you.

**When it matters to you:** Only when you need to add a new field or a new
method (e.g. a new tag property, or a new RPC). Everyone consuming this file needs the
same copy.

---

## `ScadaServer/ScadaServer.csproj`

**What it is:** The project file — tells `dotnet` how to build this thing.

**What it's for:**
- Declares it's an `Exe` (a runnable console app, not a library).
- Lists the 3 gRPC NuGet packages (`Google.Protobuf`, `Grpc.Core`, `Grpc.Tools`).
- Points at `../proto/tag.proto` with `GrpcServices="Server"` — this is the line that
  tells the build to auto-generate the C# server-side classes (`TagService.TagServiceBase`,
  `TagValue`, etc.) from the `.proto` file above.

**When it matters to you:** When adding packages, or when copying this setup into another
project (see `GRPC-SERVER-GUIDE.md` for the client-side version of this).

---

## `ScadaServer/Program.cs`

**What it is:** The entry point — the first code that runs when you launch the exe.

**What it's for:** Only 4 jobs, in order:
1. Set `PORT = 50055`.
2. Create a `TagStore` (the in-memory value cache — see below).
3. Create a `Server`, register `TagServiceImpl` on it, bind it to the port.
4. Call `server.Start()`, then hand control over to `ConsoleMenu.Run(...)` so you can type
   commands. When you `exit` the menu, it shuts the server down.

**When it matters to you:** Almost never — this file barely changes. It's just wiring.

---

## `ScadaServer/ConsoleMenu.cs`

**What it is:** The `SCADA>` text prompt you type into when you run the exe.

**What it's for:** A manual testing/demo tool — **not** part of the real gRPC pipeline.
It lets a human type `key: value` pairs (or `key1: val1, key2: val2`) to simulate tags
changing, plus commands:
- `list` — print every tag currently stored
- `clear` — clear the screen
- `exit` — shut down

When you type a tag line, it parses it and calls `store.SetMany(...)` — the exact same
method a real client (Node.js, or your MVVM app) triggers via the `SetTags` gRPC call.
This file exists so you can test the whole pipeline without writing a second program.

**When it matters to you:** If you want to change how you manually feed test data in, or
add new console commands. Your real MVVM app will call `SetTagsAsync` directly instead of
going through this menu — this is just the developer's manual "keyboard" input.

---

## `ScadaServer/TagStore.cs`

**What it is:** The in-memory "last known value" cache. No database, no file — just a
dictionary living in RAM while the process runs.

**What it's for:**
- `_tags` — a `ConcurrentDictionary<name, TagValue>` holding the latest value of *every*
  tag ever set. Used by the `list` console command and by clients that want the full
  current state.
- `_lastBatch` — remembers only the tags from the *most recent* `SetMany` call. Used to
  replay just the last published message to a client that just connected (instead of
  dumping the entire history of every tag ever set).
- `_watchers` — a list of callback functions. Every connected `Watch` stream subscribes
  one of these; whenever a tag changes, every watcher gets notified so it can push the
  update out over the network.
- `SetMany(...)` — called whenever new tag values come in (from `ConsoleMenu` or from a
  real gRPC `SetTags` call). Updates `_tags`, updates `_lastBatch`, and notifies all
  watchers.

**When it matters to you:** If you ever want to change *how* values are cached — e.g.
adding history/logging, persisting to disk, or changing what gets replayed to a new
connection.

---

## `ScadaServer/Services/TagServiceImpl.cs`

**What it is:** The actual gRPC service implementation — this is where the two methods
defined in `tag.proto` (`SetTags`, `Watch`) get their real C# behavior.

**What it's for:**
- **`SetTags(...)`** — called remotely by any client (Node.js, or your future MVVM app).
  Takes the incoming tag list, hands it to `TagStore.SetMany(...)`, returns a success
  response. This is the "write" side.
- **`Watch(...)`** — called remotely by a client that wants live updates (currently only
  Node.js does this). It:
  1. Subscribes to `TagStore` so it hears every future change.
  2. Immediately replays `TagStore.GetLastBatch()` so the client isn't left blank if it
     connected late or reconnected after a crash.
  3. Streams every subsequent change to the client until it disconnects.

**When it matters to you:** This is the file that actually connects `tag.proto`'s
promises to `TagStore`'s data. If you add a new RPC method to the `.proto` file, its
implementation goes here.

---

## How it all fits together (data flow)

```
Your MVVM app / ConsoleMenu
        │  calls SetTags(...)
        ▼
TagServiceImpl.SetTags
        │  calls
        ▼
TagStore.SetMany  ──► updates _tags + _lastBatch ──► notifies _watchers
                                                            │
                                                            ▼
                                          TagServiceImpl.Watch (per connected client)
                                                            │  streams TagEvent
                                                            ▼
                                                   Node.js backend (or any Watch client)
```

`Program.cs` just boots all of this up and opens port `50055`; `tag.proto` and
`ScadaServer.csproj` are what make the auto-generated plumbing between these files
possible in the first place.
