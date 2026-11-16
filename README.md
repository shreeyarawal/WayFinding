# Way Finding — Real-Time NYC Transit Companion

> **"Know when to leave, whether your route is still viable, and which alternative gets you to your destination earliest."**

Way Finding is an editorial-quality, mobile-first NYC public transit companion designed for real commuters. Built for clarity at 6:00 AM in a hurry, it strips away visual clutter, neon maps, and distracting widgets to focus strictly on arrival deadlines, leave-by times, and disruption mitigation.

---

## Key Features

1. **Check in Seconds (Hero Card)**
   - Displays your next upcoming saved commute.
   - Prominently highlights **Recommended Leave-by Time** (factoring in duration and your custom safety buffer) and **Destination Arrival ETA**.
   - Accessible status chips: `On Track`, `Delay Risk`, or `Disrupted`.
2. **Plan a Trip by Arrival Deadline**
   - Plan journeys using **Arrive by [Time]** (the primary commuter decision) or **Leave now**.
   - Fast $O(p + k)$ station autocomplete.
   - Outputs 2–4 comparable route cards with door-to-door duration, walking time, transfer count, and deadline difference (e.g., *“8 min early”* vs *“12 min late”*).
   - Plain English recommendation explanations.
3. **Smart Commute Alarms (Recurring & One-Time)**
   - Save recurring commutes with alarm-clock-like weekday toggles (Mon–Fri or custom).
   - Save one-time appointment, interview, or airport commutes with specific dates.
   - Configurable safety buffer (5, 10, 15, or 20 minutes).
   - Edit, pause, resume, and delete with one click.
4. **Actionable Alerts & Side-by-Side Alternatives**
   - Detects service delays, track work, or skip-stops affecting your saved trip.
   - In-app actionable notification with a side-by-side comparison:
     - **Regular Route** (delayed duration & late ETA) vs **Recommended Alternative** (viable duration & early ETA).
   - Confirmed MTA cause display (or honest *"Reason not confirmed"*).
   - Deduplication and throttling to prevent spam.
5. **Live Transit & Map Tracking**
   - All 24 NYC subway lines with live service statuses.
   - Real-time station arrival countdown boards powered by official MTA GTFS-RT feeds.
   - Feed health transparency monitor.
6. **Disruption Simulator & Demo Mode**
   - Built-in simulation tool to trigger synthetic delays (e.g. 18-minute 1 train track inspection delay) to immediately test event-driven re-evaluations and alternative comparisons.

---

## Tech Stack & Architecture

- **Frontend:** React 18, TypeScript, Tailwind CSS, Lucide icons, Vite.
- **Backend:** Node.js, Express, TypeScript.
- **Transit Data:** Protocol Buffer decoding (`gtfs-realtime-bindings`) for official MTA GTFS-RT feeds, GTFS static station catalog, MTA Bus Time adapter.
- **Algorithms:**
  - Station Autocomplete: Prefix Trie $O(p + k)$.
  - Exact Station Lookup: Hash Map $O(1)$.
  - Route Evaluation: Multimodal transfer graph traversal + $O(k \log k)$ candidate ranking.
  - Commute Scheduler: Binary Min-Heap Priority Queue $O(1)$ peek, $O(\log n)$ push/pop.
  - Alert Matcher: Inverted Postings Index $O(\sum |P|)$.
  - Recurrence Engine: Daylight Saving Time-aware date arithmetic in `America/New_York`.
- **Testing:** Vitest 2.1 (25 unit, integration, and E2E journey tests).

---

## Getting Started

### Prerequisites
- Node.js (v20+ recommended)
- npm (v10+)

### 1. Installation
```bash
git clone https://github.com/example/way-finding.git
cd way-finding
npm install
```

### 2. Environment Variables
Create a `.env` file based on `.env.example`:
```bash
cp .env.example .env
```

| Variable | Description | Default |
|---|---|---|
| `PORT` | API and server port | `3001` |
| `NODE_ENV` | Environment mode (`development` / `production`) | `development` |
| `MTA_API_KEY` | Optional developer key from api.mta.info | *(Empty)* |
| `MTA_BUS_API_KEY` | MTA Bus Time SIRI API key for live bus tracking | *(Empty)* |
| `TZ` | Timezone | `America/New_York` |

### 3. Running Development Server
```bash
# Terminal 1: Backend server
npm run server

# Terminal 2: Frontend client
npm run client
```
The app will be accessible at `http://localhost:5173`.

### 4. Running Production Build
```bash
npm run build
npm start
```
The unified production app will be accessible at `http://localhost:3001`.

### 5. Running Tests
```bash
npm test
```

---

## Honest Completion Report

### Working Features
- **Hero Card Next Commute:** Instant leave-by time, ETA, status chip, and alternative view.
- **Trip Planner:** Multimodal routes with walking legs, transfer complex penalties, timetable headways, and deadline comparison.
- **Saved Commutes:** Full CRUD, recurring weekly days (M T W T F S S), one-time date events, active/pause toggles.
- **Real-Time GTFS-RT Engine:** Official Protocol Buffer parser, station countdown boards, and line statuses.
- **Disruption Monitoring:** Event-driven re-evaluation, inverted index matching, side-by-side alternative comparison.
- **Simulation Harness:** Interactive delay injector and resolver in Settings to test smart alarms on demand.
- **Accessibility & Design:** Responsive 360px mobile to desktop layout, WCAG-minded contrast, keyboard navigation.
- **Test Suite:** 25 passing unit, algorithmic, scheduling, and E2E tests.

### Requires Credentials / Deployment
- **MTA Bus Real-Time Tracking:** Requires an active `MTA_BUS_API_KEY`. Without it, bus tracking is honestly labeled as unconfigured to prevent fake moving bus positions.
- **Web Push Notifications / Service Worker FCM:** Requires VAPID push keys and an HTTPS deployment context; in-app actionable alerts are fully functional.

### Demo-Only Features
- **Synthetic Disruption Scenarios:** Built into Settings/Demo Mode to simulate realistic MTA track inspections and signal failures for predictable testing.

### Not Yet Implemented (Future Roadmap)
- Unverified crowdsourced rider reporting (deferred per Section 9 to keep the core commute path robust).
- Historical variance reliability models.
