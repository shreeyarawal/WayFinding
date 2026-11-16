# Way Finding — System Architecture

## 1. High-Level Overview

**Way Finding** is an editorial-grade, real-time NYC public transit companion built to help commuters answer three core questions in under five seconds:
1. **When do I need to leave?**
2. **Is my route still viable?**
3. **If disrupted, which alternative gets me there earliest?**

```mermaid
flowchart TD
    subgraph Client["Frontend Client (React 18 + Vite + Tailwind CSS)"]
        Dashboard["Dashboard View (Hero Card & Quick Plan)"]
        Planner["Trip Results (Comparative Route Cards)"]
        LiveView["Live Map & Station Arrival Board"]
        Commutes["Commute Editor & Weekday Toggles"]
        NotifModal["Disruption Alert & Side-by-Side Comparison"]
    end

    subgraph Server["Backend API (Node.js + Express + TypeScript)"]
        API["REST API Router (/api/*)"]
        Router["Multimodal Transit Router"]
        Scheduler["Recurrence & DST Engine (America/New_York)"]
        Monitor["Commute Monitor Service"]
        PQueue["Priority Queue (Binary Min-Heap)"]
        InvIndex["Inverted Index (Line/Station -> Commute)"]
        Store["File & Memory DB Store"]
        MTAClient["MTA GTFS-RT Protobuf Client"]
    end

    subgraph External["External Upstream Feeds"]
        MTA_GTFS["MTA GTFS-RT Protocol Buffer Feeds"]
        MTA_Alerts["MTA Subway Service Alerts (Camsys)"]
        MTA_Bus["MTA Bus Time SIRI API"]
    end

    Client -->|HTTP / JSON| API
    API --> Router
    API --> Store
    API --> Monitor
    Router --> Scheduler
    Router --> MTAClient
    Monitor --> PQueue
    Monitor --> InvIndex
    Monitor --> Router
    MTAClient --> MTA_GTFS
    MTAClient --> MTA_Alerts
    MTAClient -.->|Optional Key| MTA_Bus
```

---

## 2. Core Service Boundaries

### A. Frontend Layer (`src/`)
- **Technology:** React 18, TypeScript, Tailwind CSS, Lucide icons.
- **Visual Design:** Apple-calm editorial utility. `#F8FAFC` slate background, `#FFFFFF` clean surfaces, neutral Inter typography, restrained shadows, and official MTA subway bullet colors.
- **Accessibility:** High contrast indicators, semantic HTML tags, screen-reader aria labels, and complete keyboard navigation across all autocomplete and modal interactions.
- **Truthfulness Indicators:** Every card displays explicit data source badges (`OFFICIAL_LIVE`, `SCHEDULED`, `CALCULATED_ESTIMATE`, `STALE_UNAVAILABLE`, `UNVERIFIED_RIDER_REPORT`).

### B. Transit Data & Feed Parsing (`server/transit/`)
- **Protocol Buffer Decoding:** Subway feeds utilize `gtfs-realtime-bindings` to unpack binary Protocol Buffer payloads directly from official MTA feeds.
- **Cache & Freshness Layer:** Short TTL (30 seconds) prevents redundant requests or rate limiting. Feeds older than 90 seconds are automatically flagged with an honest `isStale: true` condition.
- **Bus Adapter:** Bus tracking is isolated behind an explicit adapter. When `MTA_BUS_API_KEY` is not present, the system displays a clear setup state and **never fabricates moving bus positions**.

### C. Multimodal Routing Engine (`server/routing/`)
- **Door-to-Door Journey:** Origin access walk (Haversine at 80 m/min) $\rightarrow$ Initial station boarding wait (headway-dependent) $\rightarrow$ Transit riding leg(s) $\rightarrow$ Transfer walking penalty (3–5 min in complex interchanges) $\rightarrow$ Destination access walk.
- **Disruption Awareness:** Routes traversing lines or stations affected by significant delays, service changes, or suspensions have penalties applied or are flagged as `DISRUPTED`.
- **Alternative Route Generation:** When a commute's primary route is degraded, the engine identifies viable alternatives, compares door-to-door duration and ETA against the user's required deadline, and selects the earliest arrival.

### D. Recurrence & Leave-by Engine (`server/schedules/`)
- **Timezone Safety:** All internal time evaluations are anchored in **`America/New_York`**, correctly accounting for Eastern Standard Time (UTC-5) and Eastern Daylight Time (UTC-4) transitions.
- **Formula:**
  $$\text{recommendedLeaveTime} = \text{desiredArrival} - \text{doorToDoorDuration} - \text{safetyBuffer}$$
- **Overnight & Late Night:** Handles cross-midnight departures and arrivals without date wrapping errors.

### E. Monitoring & Inverted Index (`server/monitoring/`)
- **Priority Queue:** A binary min-heap tracks the earliest upcoming commute check in $O(1)$ peek and $O(\log n)$ insertion/removal.
- **Inverted Index:** Commutes are indexed by their component lines and stations. Incoming alerts identify affected commuters in $O(\text{affected postings})$ rather than scanning every commute against every alert.
- **Deduplication:** Hashed evaluation fingerprints and a 10-minute throttling window eliminate duplicate notification noise.

---

## 3. Data Protection and Security
- **Per-User Isolation:** Saved commutes, places, and notification logs are strictly scoped by user ID.
- **Zero Sensitive Geolocation Leaks:** Station IDs and coarse coordinates are used; private addresses are never written to unauthenticated logs.
- **Server-Side Secret Management:** Upstream API keys remain strictly on the backend.
