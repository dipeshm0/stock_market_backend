# Tickroom local streaming measurement

Run `npm run benchmark` on an authorized development machine. The runner forces the test environment and starts a dedicated temporary MongoDB replica set. It creates 100 unique student identities and sessions, joins them through authenticated Socket.IO handshakes and verifies the snapshots. It disconnects each cohort before starting the next one.

## Observed on Windows, Node 22.13.1

The test used one classroom with 20 stocks at 1× and a requested 500 ms broadcast interval. Each cohort warmed up for one second after joining, then listened for about 12 seconds. The Node processes for the server and client harness shared a runtime. MongoDB ran separately. [Raw results](BENCHMARK.json) include total deliveries, matching batches, CPU and memory observations.

| Students connected | All joined in | Complete broadcasts | Deliveries | p95 arrival interval | p95 event loop delay | Missing / divergent |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 / 10 | 346 ms | 24 | 240 | 529 ms | 20.35 ms | 0 / 0 |
| 30 / 30 | 493 ms | 23 | 690 | 533 ms | 17.25 ms | 0 / 0 |
| 50 / 50 | 1,493 ms | 23 | 1,150 | 569 ms | 36.70 ms | 0 / 0 |
| 100 / 100 | 1,492 ms | 23 | 2,300 | 532 ms | 25.54 ms | 0 / 0 |

The slowest observed p95 update interval was 569 ms. Join time was about 1.5 seconds in the two largest runs. Each student received all observed broadcasts in its measurement window. Missing counts inspect jumps between sequence numbers at each socket. Divergence compares the vector of last prices among clients receiving the same sequence. The interval includes scheduling delay. It is not a one-way network latency measurement.

## Constraints and likely bottlenecks

The measurements cover local market streaming only. Password hashing, browser rendering, HTTP history downloads, placing orders, slow networks, multiple concurrent classrooms and remote Atlas transactions were outside the workload. No maximum or production capacity follows from these results.

Concurrent handshakes require session, user and membership reads. The event loop also runs the tick model and fan-out. Execution writes enter a per-classroom queue. At high speed, scanning pending orders and serializing book updates can delay the next broadcast. The teacher view fetches complete portfolios and journals. Large classrooms would benefit from separate summary and detail requests. Follow-up acceptance testing should include a sustained order workload, teacher reports, simulated 60× speed, reconnection storms and database latency while monitoring tail delays and memory.