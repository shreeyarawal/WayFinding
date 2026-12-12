# Way Finding — Algorithmic Performance & Complexity Specifications

This document details the Big-O time and space complexities for Way Finding's spatial, geocoding, pedestrian, routing, comparison, and real-time matching subsystems.

---

## 1. Big-O Time & Space Complexity Summary

| Subsystem / Operation | Data Structure / Algorithm | Time Complexity | Space Complexity | Notes & Bounds |
|---|---|---|---|---|
| **Nearby Station & Bus Stop Candidate Lookup** | 2D Uniform Spatial Grid Index (`SpatialGridIndex`, 500m cells) | $O(G^2 + K \log K)$ avg | $O(N_s + N_b)$ | $G \le 3$–$6$ grid cells per axis ($O(1)$ cells in dense areas), $K \le 12$ local candidates before bounding to $4$. Avoids scanning all $N_s = 496$ subway stations or $N_b = 13{,}161$ bus stops. |
| **Station Autocomplete** | Prefix Trie (`StationTrie`) | $O(p + k \log k)$ | $O(M \times L)$ | $p$ = query prefix length, $k$ = bounded matches ($k \le 8$). Tokenized over station names, line IDs, and boroughs. |
| **Bus Stop Autocomplete** | Route Hash Map + Token Inverted Index (`BusStopSearchIndex`) | $O(R_{\text{prefix}} + |T_q| + k)$ | $O(N_b \times w)$ | $R = 345$ bus route keys; avoids scanning $13{,}161$ stops on each keystroke. |
| **Universal Location Search** | LRU-cached OpenStreetMap Nominatim + Debounce (280ms) + `AbortController` | $O(1)$ cache hit / bounded API call | $O(C_{\text{geo}})$ ($C_{\text{geo}} \le 500$) | Rate-spaced Nominatim lookup + Trie + Bus Index + saved places merge & dedup. |
| **Walking Route Search** | Bounded Candidate Pedestrian Routing (Valhalla OSM -> OSRM -> Grid) + LRU Cache | $O(K_{\text{walk}})$ parallel ($K_{\text{walk}} \le 4$) + $O(P)$ polyline6 decode | $O(C_{\text{walk}} \times P)$ ($C_{\text{walk}} \le 1000$) | Only runs network pedestrian routing for the bounded $K \le 4$ nearby stations/stops from the Spatial Grid Index. |
| **Transit Journey Planning** | Multi-Label State-Space Dijkstra (`SubwayGTFSGraph`) over Static GTFS | $O((V_{\text{state}} + E_{\text{state}}) \log V_{\text{state}})$ | $O(V_{\text{state}} + E_{\text{state}})$ | $V = 496$ stations, $E = 2{,}076$ directed GTFS edges + $152$ complex transfers (`transfers.txt`); multi-origin & multi-dest search executes in $< 2\text{ ms}$. |
| **Route Comparison & Deduplication** | Signature Hash + Comparison Sort | $O(C_{\text{routes}} \log C_{\text{routes}})$ | $O(C_{\text{routes}})$ | Compares $C_{\text{routes}} \le 12$ genuine distinct candidate itineraries and emits up to $5$ non-duplicate options. |
| **Real-Time Update Matching** | Inverted Postings Index (`CommuteInvertedIndex`) | $O(\sum |P_m|)$ | $O(C_{\text{commutes}} \times L_{\text{legs}})$ | Matches incoming MTA GTFS-RT alert `affectedLines` and `affectedStationIds` in proportional posting list size rather than $O(A \times C_{\text{commutes}})$. |
| **Scheduled Alarm Queue** | Binary Min-Heap (`PriorityQueue`) | $O(1)$ peek, $O(\log C_{\text{commutes}})$ push/pop | $O(C_{\text{commutes}})$ | Maintains next commute check trigger times in `America/New_York`. |

---

## 2. Key Architectural Decisions

1. **Spatial Grid Index over Linear Scan**: NYC has $496$ MTA subway stations and $13{,}161$ bus stops across five boroughs. Partitioning coordinates into $\approx 500\text{m}$ grid cells (`0.0045°` lat $\times$ `0.006°` lon) restricts candidate lookup strictly to neighboring cells, keeping interactive trip planning fast and responsive.
2. **Entrance-Level Pedestrian Accuracy**: Nearby subway stations resolve to their optimal official MTA station entrance (`entry === true` or `exit === true`, preferring elevators/ramps when ADA Step-Free is requested) before querying Valhalla / OSRM street paths.
3. **Zero Double Counting in Door-to-Door Timing**:
   $$\text{Total Time} = T_{\text{init walk}} + T_{\text{station access}} + T_{\text{initial wait}} + T_{\text{ride}} + T_{\text{transfer (walk + wait)}} + T_{\text{final walk}}$$
   Each segment's time contribution is tracked explicitly in `RouteOption`.
