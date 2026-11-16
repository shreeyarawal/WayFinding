# Way Finding — NYC Transit Data Sources & Truthfulness Policy

## 1. Official Data Feeds

Way Finding integrates with official Metropolitan Transportation Authority (MTA) open developer feeds.

| Feed Name | Upstream Endpoint | Format | Authentication | Contents |
|---|---|---|---|---|
| **Subway IRT (1-7, S)** | `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs` | GTFS-RT Protobuf | Optional API Key | Real-time trip updates, vehicle positions, station arrival predictions for numbered lines. |
| **Subway 8th Av (A, C, E)** | `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-ace` | GTFS-RT Protobuf | Optional API Key | Real-time trip updates for A, C, E. |
| **Subway 6th Av (B, D, F, M)** | `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-bdfm` | GTFS-RT Protobuf | Optional API Key | Real-time trip updates for B, D, F, M. |
| **Subway Crosstown (G)** | `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-g` | GTFS-RT Protobuf | Optional API Key | Real-time trip updates for G. |
| **Subway Nassau (J, Z)** | `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-jz` | GTFS-RT Protobuf | Optional API Key | Real-time trip updates for J, Z. |
| **Subway Canarsie (L)** | `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-l` | GTFS-RT Protobuf | Optional API Key | Real-time trip updates for L. |
| **Subway Broadway (N, Q, R, W)** | `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-nqrw` | GTFS-RT Protobuf | Optional API Key | Real-time trip updates for N, Q, R, W. |
| **Staten Island Railway (SIR)** | `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-si` | GTFS-RT Protobuf | Optional API Key | Real-time trip updates for SIR. |
| **Subway Service Alerts** | `https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fsubway-alerts` | GTFS-RT Protobuf | Optional API Key | Official service advisories, unplanned disruptions, planned work, causes, and impacts. |
| **MTA Bus Time SIRI** | `https://bustime.mta.info/api/siri/vehicle-monitoring.json` | JSON | Required Bus API Key | Real-time bus GPS, call distance, and arrival estimates. |

---

## 2. Terms of Use & Licensing

- **Provider:** Metropolitan Transportation Authority (MTA) Developer Data.
- **License:** Governed by the MTA Developer Terms of Use (open data initiative).
- **Attribution:** Transit data provided by permission of the Metropolitan Transportation Authority. Way Finding is an independent utility and is not an official MTA agency service.

---

## 3. Feed Freshness and Polling Policy

To protect public transit infrastructure while maintaining fresh commuter data:
- **Client Cache Window:** 30 seconds local in-memory cache on raw Protocol Buffer streams.
- **Stale Threshold:** 90 seconds. If an upstream network timeout occurs or feed timestamp exceeds 90s, the UI displays `Feed Stale / Offline` to prevent misleading commuters.
- **Backoff & Circuit Breakers:** Exponential backoff with jitter on repeated upstream network errors.

---

## 4. Truthfulness & Integrity Rules

1. **No Simulated Live Data:** We never generate fake live vehicle movements or invent track numbers. Station arrival boards reflect genuine feed predictions.
2. **Clear Source Provenance:** Every arrival board, route card, and alert is badged with its data provenance (`OFFICIAL_LIVE`, `SCHEDULED`, `CALCULATED_ESTIMATE`, or `STALE_UNAVAILABLE`).
3. **Confirmed Causes Only:** If an alert payload omits a cause code, the cause is reported as *"Reason not confirmed"*, never fabricated.
4. **No Straight-Line Travel Times:** All trip planning calculations evaluate authentic walking speeds (80 m/min), platform access times, and timetable headways.
