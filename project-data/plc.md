# PLC Connectivity — Reference

**Read this first if you're a Claude Code session (or developer) picking up
this project.** This project talks to three PLC brands — Siemens, Omron, and
Mitsubishi — each over its own protocol, using its own Python library, but
all three follow the *same* hand-built pattern: a `<Brand>Client` class with
`connect()` / `read_tag()` / `write_tag()` / `read_all_tags()`, a `tags.py`
listing known addresses, a console menu ("1) Read tags / 2) Write tag"), and
a `.env` file for connection settings. Copy that pattern for any new PLC
rather than inventing a new shape.

Each module lives in its own top-level folder (`Siemens/`, `Omron/`,
`Mitsubishi/`) with a matching root-level launcher script (`run_s7.py`,
`run_omron.py`, `run_mitsubishi.py`) used to build each one's standalone exe
via PyInstaller — build from the launcher script, not the module file
directly, or the relative imports break inside the frozen exe.

## At a glance

| | Siemens | Omron | Mitsubishi |
|---|---|---|---|
| Protocol | S7 (ISO-on-TCP) | FINS (UDP) | SLMP / MC protocol, 3E frame (TCP) |
| Library | `python-snap7` | `finscommand` | `pymcprotocol` |
| Transport | TCP, port 102 | UDP, port 9600 (fixed by library) | TCP, port varies per PLC (this one: 5002) |
| Tag address example | `DB403.DBW90` | `D3001` | `D4181` |
| Status | ✅ Verified working (connect, read, write) | ✅ Verified working (connect, read, write) | ⚠️ Connects, but device reads/writes are blocked — see Known Issues below |

## Siemens (S7)

**`Siemens/.env`:**
```
PLC_IP=192.168.3.1
PLC_PORT=102
PLC_RACK=0
PLC_SLOT=0
```

**Connect + read + write** (`Siemens/s7_client.py`):
```python
import snap7, snap7.util

self._client = snap7.client.Client()
self._client.connect(self.ip, self.rack, self.slot, self.port)

# read: raw bytes -> typed value, size/type both explicit
raw = self._client.db_read(tag["db"], tag["start"], size)   # size from type (bool/byte=1, int=2, dint/real=4)
value = snap7.util.get_int(raw, 0)                           # or get_bool/get_byte/get_dint/get_real

# write: typed value -> raw bytes
buffer = bytearray(size)
snap7.util.set_int(buffer, 0, int(value))
self._client.db_write(tag["db"], tag["start"], buffer)
```

Tag address = DB number + byte offset + explicit type — there's no symbol
browsing over the wire. Tags come from a TIA Portal DB variable export, not
from scanning the PLC (this PLC actively rejects the "list blocks" service).

## Omron (FINS)

**`Omron/.env`:**
```
OMRON_PLC_IP=192.168.250.1
OMRON_DEST_NODE=0.0.0
OMRON_SRC_NODE=0.127.0
OMRON_TIMEOUT=2
```

**Connect + read + write** (`Omron/omron_client.py`):
```python
import struct
from finscommand import fins

self._client = fins(self.ip, self.dest_node, self.src_node, self.timeout)
self._client.ReadUnitStatus()          # FINS is UDP/connectionless — this proves a real reply, not just a socket

# read: raw bytes -> typed value (manual struct unpack, same idea as Siemens)
raw = self._client.read(tag["address"], words)   # e.g. read("D3001", 1)
value = struct.unpack(">h", raw)[0]

# write: typed value -> raw bytes
data = struct.pack(">h", int(value))
self._client.write(tag["address"], data)
```

Tag address is a single string combining area + offset (e.g. `"D3001"` for
DM area word 3001). `fins.__del__` in `finscommand` 0.1.3 has a real bug (a
typo closing the socket) — patched at import time in `omron_client.py`.

## Mitsubishi (SLMP / MC protocol)

**`Mitsubishi/.env`:**
```
MITSUBISHI_PLC_IP=192.168.3.13
MITSUBISHI_PORT=5002
MITSUBISHI_PLC_TYPE=Q
MITSUBISHI_COMM_TYPE=binary
```

**Connect + read + write** (`Mitsubishi/mc_client.py`):
```python
import pymcprotocol

self._client = pymcprotocol.Type3E(plctype=self.plc_type)   # "Q"/"L"/"QnA"/"iQ-L"/"iQ-R" — real CPU is FX5U, not in this list
self._client.connect(self.ip, self.port)                     # real TCP — fails immediately if unreachable
self._client.read_cputype()                                  # lightweight proof-of-life call

# read/write: the library fully handles encode/decode — no manual struct packing
values = self._client.batchread_wordunits(tag["address"], 1)   # -> plain Python ints, e.g. read("D4181", 1)
self._client.batchwrite_wordunits(tag["address"], [int(value)])
```

Tag address is a device letter + number (e.g. `"D4181"`). This is the most
abstracted of the three libraries — no manual byte packing needed at all.

**Known issue, unresolved**: the real PLC is an **FX5U (MELSEC iQ-F
series)**, which `pymcprotocol` doesn't officially support. Connecting and
`read_cputype()` work, but device-memory reads/writes (`batchread_wordunits`
etc.) get a 0-byte response — the PLC closes the connection on that specific
command. `pymcprotocol` silently decodes an empty response as value `0`
instead of erroring, so `mc_client.py` added `_guarded_call()` to catch this
and raise a clear error instead of a misleading `0`. Root cause is believed
to be on the PLC/GX Works3 side (this SLMP connection/port's permissions),
not a code bug — see `CLAUDE.md`'s Known Issues section for the live status
and what's been tried.

## Building each exe

```
venv\Scripts\pyinstaller.exe --onefile --clean --name s7_client run_s7.py
venv\Scripts\pyinstaller.exe --onefile --clean --name omron_client run_omron.py
venv\Scripts\pyinstaller.exe --onefile --clean --name mitsubishi_client run_mitsubishi.py
```

Copy the matching `.env` into `dist\` next to each exe (`.env` is read at
runtime from the exe's own folder, not baked in — see the `load_dotenv()`
frozen-exe path fix at the top of each `*_client.py`). If multiple exes
share one `dist\.env`, that's fine — merge variables into one file rather
than overwrite, since each client only reads its own prefixed variable
names (`PLC_*` / `OMRON_*` / `MITSUBISHI_*`).

## Where this feeds into the rest of the project

`api.py` (FastAPI, root of this project) wraps these clients as HTTP
endpoints for a separate React frontend — see `REACT_INTEGRATION.md` for
that handoff. Right now only `GET /mitsubishi/tags` exists; the same pattern
(open client, `read_all_tags()`, return JSON, catch connection errors as
HTTP 503) applies to add Siemens/Omron endpoints later.

For full history of what was tried, what broke, and why — see `CLAUDE.md`
at the project root. That file is the authoritative day-by-day log; this
file is the standing reference.
