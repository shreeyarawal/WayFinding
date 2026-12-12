# Way Finding — NYC Transit Data Sources & Truthfulness Policy

## 1. Live & Official Static Data Sources

| Subsystem | Provider / Endpoint | Status & Mode | License / Attribution |
|---|---|---|---|
| **Location Search & Reverse Geocoding** | OpenStreetMap Nominatim (`nominatim.openstreetmap.org`) | Live (optional network) | `© OpenStreetMap contributors` |
| **Pedestrian Street Walking Paths & Times** | Valhalla Pedestrian (`valhalla1.openstreetmap.de/route`), fallback OSRM Foot (`router.project-osrm.org`) | Live street paths when reachable; clearly labeled NYC grid approximation fallback when offline | OSM / Valhalla / OSRM |
| **Subway Stations & Real Entrances** | NY State Open Data (`39hk-dx4f.json`, `i9wp-a4ja.json`) | Local snapshot (`data/mta-subway.json`: 496 stations, 2,120 entrances, ADA metadata) | Metropolitan Transportation Authority |
| **Subway Graph, Schedules & Transfers** | MTA Static GTFS (`google_transit.zip`: `stop_times.txt`, `transfers.txt`, `trips.txt`, `routes.txt`) | Local compiled snapshot (`data/mta-subway.json`: 2,076 edges, 152 transfers) | Metropolitan Transportation Authority |
| **Bus Stops & Scheduled Runtimes** | MTA Bus Static GTFS (`gtfs_m`, `gtfs_b`, `gtfs_q`, `gtfs_bx`, `gtfs_si`, `gtfs_busco`) | Local compiled snapshot (`data/mta-bus.json`: 345 routes, 13,161 stops) | Metropolitan Transportation Authority |
| **Subway Live Arrivals & Service Alerts** | MTA GTFS-Realtime Protobuf Feeds (`api-endpoint.mta.info/Dataservice/mtagtfsfeeds/...`) | Live (30s cache, 90s stale threshold); gracefully degrades to labeled `SCHEDULED` GTFS headways when offline | Metropolitan Transportation Authority (optional `MTA_API_KEY`) |
| **Interactive Map Tiles** | CartoDB Positron / OpenStreetMap (`basemaps.cartocdn.com`) via Leaflet | Live tiles | `© OpenStreetMap contributors © CARTO` |

## 2. Truthfulness & Provenance Guarantees

1. **No Fake Live Predictions**: When live MTA GTFS-RT feeds are unreachable or lack a prediction for a trip, arrivals and route waiting times are strictly badged `SCHEDULED` using official static GTFS headways — never `OFFICIAL_LIVE`.
2. **Walk Approximation Disclosure**: When Valhalla and OSRM pedestrian routers are unreachable, walking fallback switches to a rotated Manhattan-grid approximation (`APPROXIMATE_GRID`) and explicitly labels both the UI badge (`Walk: Street-Grid Est.`) and leg instructions as approximate.
3. **Indoor Station Access Disclosure**: Because public MTA GTFS does not include 3D indoor mezzanine geometry, station entrance-to-platform and platform-to-exit concourse access (`1–2 min`) is itemized separately and explicitly disclosed as an estimate.
4. **Rideshare Estimates**: Uber and Lyft driving estimates and fares are heuristic approximations based on driving distance and NYC TLC factors, linking directly to deep-link pickup pages (`m.uber.com`, `ride.lyft.com`).
5. **Bus Live GPS**: Live MTA Bus Time GPS requires `MTA_BUS_API_KEY` (`SIRI`); without it, bus journeys use official MTA Bus Static GTFS schedules and are badged `SCHEDULED`.
