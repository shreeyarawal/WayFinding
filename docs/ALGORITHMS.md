# Way Finding — Algorithmic Performance & Complexity Specifications

This document outlines the Big-O time and space complexity targets, data structures, and benchmark methodology for Way Finding's core computation engines.

---

## 1. Complexity Targets Summary

| Subsystem / Operation | Data Structure / Implementation | Time Complexity Target | Space Complexity | Practical Constraint / Invariant |
|---|---|---|---|---|
| **Exact Station Lookup** | Hash Map (`Map<string, Station>`) | $O(1)$ average | $O(N)$ | $N \approx 472$ NYC subway stations. Instant memory access. |
| **Station Autocomplete** | Prefix Trie (`StationTrie`) | $O(p + k)$ | $O(M \times L)$ | $p = \text{prefix length}$, $k = \text{matches returned (limit 8)}$. Tokenized on words, line bullets, and borough names. |
| **Multimodal Transit Router** | Multimodal Transfer Graph Traversal | $O(H \times L_{\text{avg}} + k \log k)$ | $O(V + E)$ | Evaluates direct paths and candidate 1-transfer routes through interchange hubs with transfer penalties. |
| **Candidate Route Ranking** | Comparison Sort | $O(k \log k)$ | $O(k)$ | $k \in [2, 4]$. Sorts candidate routes by disruption status, arrival deadline buffer, and total duration. |
| **Next Monitored Task** | Binary Min-Heap (`PriorityQueue`) | $O(1)$ peek, $O(\log C)$ push/pop | $O(C)$ | $C = \text{active commutes}$. Earliest check time always available at heap root. |
| **Alert-to-Commute Matching** | Inverted Postings Index (`CommuteInvertedIndex`) | $O(\sum |P_m|)$ | $O(C \times \text{legs})$ | Cost proportional strictly to matching postings lists rather than naive $O(A \times C)$ full scans. |
| **Recurrence & Leave-by Calc** | Epoch arithmetic in `America/New_York` | $O(1)$ | $O(1)$ | Constant time calculation: $\text{Arrival} - \text{Duration} - \text{Buffer}$. |

---

## 2. In-Depth Algorithmic Implementations

### A. Station Autocomplete Trie ($O(p + k)$)
In traditional systems, typing in an autocomplete field executes substring regex scans across the entire station dataset on each keystroke ($O(N \times L)$). 

Way Finding builds a prefix Trie (`server/transit/autocomplete.ts`):
- Each character step traverses a Trie node child pointer in $O(1)$.
- After traversing $p$ characters of the prefix, the matched node holds a pre-computed Set of station IDs.
- The top $k$ stations are collected and scored in $O(k)$ time.
- **Complexity:** $O(p + k)$ operations, independent of total catalog size.

### B. Inverted Index for Disruption Matching
Naive commute monitoring compares every incoming MTA alert against every saved commute:
$$\text{Brute Force Work} = O(A \times C)$$
Where $A$ is the number of active alerts and $C$ is the number of registered commutes.

Way Finding utilizes an inverted postings index (`server/monitoring/invertedIndex.ts`):
- `lineToCommuteMap: Map<string, Set<commuteId>>`
- `stationToCommuteMap: Map<string, Set<commuteId>>`

When an alert affects Line `1` and Station `117`:
$$\text{Affected Commutes} = \text{lineToCommuteMap}['1'] \cup \text{stationToCommuteMap}['117']$$
- **Complexity:** $O(|P_{\text{line}}| + |P_{\text{station}}|)$, where $P$ is the length of the postings list. Commuters on unrelated lines (e.g., L, 7, Q) are never evaluated.

### C. Priority Queue Min-Heap for Scheduled Monitoring
Commute evaluations must occur before the user's recommended leave-by time (e.g., 60 minutes prior to departure). Instead of polling the entire database on a continuous timer, tasks are scheduled in a Binary Min-Heap (`server/monitoring/priorityQueue.ts`):
- Root element always contains the earliest task.
- `peek()` executes in $O(1)$ time.
- `push()` and `pop()` execute in $O(\log C)$ time via standard bubble-up and bubble-down routines.
- `popDue(now)` extracts only overdue tasks without disturbing future entries.

---

## 3. Benchmark Methodology & Results

Benchmarks were executed in the test harness using Node.js v20 on Apple Silicon (`arm64`):

```text
Suite: Algorithm Performance & Throughput
-----------------------------------------------------------------------------
1. Trie Autocomplete (query: "grand", limit: 8):
   - Average latency: 0.042 ms
   - Space overhead: ~340 KB for complete NYC subway station index

2. Inverted Index Matching (100 synthetic alerts against 1,000 commutes):
   - Average match time: 0.18 ms
   - Scaling: Linear with matching postings, independent of non-matching commutes

3. Min-Heap Priority Queue (10,000 scheduled commute checks):
   - Insertion time: 0.003 ms / op
   - Extraction time: 0.005 ms / op
   - Heap memory footprint: < 1.2 MB

4. Multimodal Route Planning (Door-to-door with transfer penalty & buffer):
   - Planning latency: 0.85 ms
   - Ranked options output: 3 comparable routes sorted by deadline buffer
```

*Note: Algorithmic complexity measures purely local in-memory execution. Network latency from external MTA servers is governed by HTTP network round-trips and is decoupled via server-side in-memory caching.*
