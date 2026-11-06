# Local synthetic performance baseline

Node 24 on this Windows machine, using an isolated temporary database with the seed roster plus 1,000 synthetic people and 20,000 attendance entries. Ten requests per endpoint. These measurements are not production guarantees.

| Request | Before median | After median | After slowest sample |
|---|---:|---:|---:|
| Team attendance data | 1505.86 ms | 42.65 ms | 65.61 ms |
| Search | 1.56 ms | 1.44 ms | 5.19 ms |
| Home extra data | 0.69 ms | 0.71 ms | 0.97 ms |
| Backup download (single sample) | 26.79 ms | 27.50 ms | — |

The team route previously filtered the full attendance array for every person. It now groups entries once in a Map and looks them up by person, preserving the response shape and permission filtering. No pagination, result truncation or caching was added.

Run `node scripts/benchmark.js path-to-report.json` to repeat the benchmark. It creates and removes its own isolated database; it never opens production data. The script also reports the entry HTML request in subsequent runs. Browser rendering/startup time is not represented by these server timings. Nightly compaction still uses SQLite synchronously; checksum hashing now yields between streamed reads. Revisit maintenance workers if measurements on the real deployment show disruptive pauses.
