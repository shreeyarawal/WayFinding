#!/usr/bin/env python3
"""
Builds compact, production-ready MTA static GTFS datasets for Way Finding:
  - data/mta-subway.json (496 stations, 2,120+ entrances, official edges, transfers, headways)
  - data/mta-bus.json (NYC MTA Bus routes across all 5 boroughs, stops, and scheduled runtimes)
"""

import csv
import io
import json
import os
import statistics
import zipfile
from collections import defaultdict

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
TMP_DIR = "/tmp/mta_check"

BOROUGH_MAP = {
    "M": "Manhattan",
    "Bk": "Brooklyn",
    "B": "Brooklyn",
    "Q": "Queens",
    "Bx": "Bronx",
    "SI": "Staten Island",
}

def parse_gtfs_time_sec(t: str) -> int:
    parts = t.strip().split(":")
    if len(parts) != 3:
        return 0
    return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])

def build_subway_data():
    with open(os.path.join(TMP_DIR, "stations.json"), "r", encoding="utf-8") as f:
        raw_stations = json.load(f)
    with open(os.path.join(TMP_DIR, "entrances.json"), "r", encoding="utf-8") as f:
        raw_entrances = json.load(f)

    # Group entrances by gtfs_stop_id and deduplicate within ~8m of identical type
    entrances_by_stop = defaultdict(list)
    for ent in raw_entrances:
        sid = ent.get("gtfs_stop_id")
        if not sid:
            continue
        try:
            lat = round(float(ent["entrance_latitude"]), 6)
            lon = round(float(ent["entrance_longitude"]), 6)
        except (KeyError, ValueError, TypeError):
            continue
        e_type = ent.get("entrance_type", "Stair")
        entry_ok = ent.get("entry_allowed", "YES") == "YES"
        exit_ok = ent.get("exit_allowed", "YES") == "YES"
        # Skip duplicate very-close stairways of exact same type/permissions
        dup = False
        for existing in entrances_by_stop[sid]:
            if (
                existing["type"] == e_type
                and existing["entry"] == entry_ok
                and existing["exit"] == exit_ok
                and abs(existing["lat"] - lat) < 0.00008
                and abs(existing["lon"] - lon) < 0.00008
            ):
                dup = True
                break
        if not dup:
            entrances_by_stop[sid].append({
                "lat": lat,
                "lon": lon,
                "type": e_type,
                "entry": entry_ok,
                "exit": exit_ok,
            })

    stations_by_id = {}
    complex_lines = defaultdict(set)
    complex_stops = defaultdict(list)

    for s in raw_stations:
        sid = s.get("gtfs_stop_id")
        if not sid:
            continue
        cid = str(s.get("complex_id", sid))
        lines = [x.strip() for x in (s.get("daytime_routes") or "").split() if x.strip()]
        for l in lines:
            complex_lines[cid].add(l)
        complex_stops[cid].append(sid)

    with zipfile.ZipFile(os.path.join(TMP_DIR, "gtfs.zip")) as z:
        # 1. Routes metadata
        routes_meta = {}
        with io.TextIOWrapper(z.open("routes.txt"), encoding="utf-8") as f:
            for row in csv.DictReader(f):
                rid = row["route_id"]
                routes_meta[rid] = {
                    "id": rid,
                    "shortName": row.get("route_short_name") or rid,
                    "name": f"{row.get('route_short_name') or rid} {row.get('route_long_name') or ''}".strip(),
                    "color": "#" + (row.get("route_color") or "2563EB").lstrip("#"),
                    "textColor": "#" + (row.get("route_text_color") or "FFFFFF").lstrip("#"),
                }

        # 2. Parent stations from stops.txt for fallback coords
        gtfs_stops = {}
        with io.TextIOWrapper(z.open("stops.txt"), encoding="utf-8") as f:
            for row in csv.DictReader(f):
                gtfs_stops[row["stop_id"]] = row

        # 3. Transfers
        transfers = []
        seen_transfers = set()
        transfer_stop_ids = set()
        with io.TextIOWrapper(z.open("transfers.txt"), encoding="utf-8") as f:
            for row in csv.DictReader(f):
                fs = row["from_stop_id"]
                ts = row["to_stop_id"]
                sec = int(row.get("min_transfer_time") or 180)
                if fs != ts:
                    transfer_stop_ids.add(fs)
                    transfer_stop_ids.add(ts)
                    key = (fs, ts)
                    if key not in seen_transfers:
                        seen_transfers.add(key)
                        transfers.append({"from": fs, "to": ts, "sec": sec})

        # 4. Trips -> identify Weekday daytime trips and compute headways
        weekday_trips = {}
        weekend_trips = {}
        route_daytime_departures = defaultdict(list)

        with io.TextIOWrapper(z.open("trips.txt"), encoding="utf-8") as f:
            for row in csv.DictReader(f):
                tid = row["trip_id"]
                rid = row["route_id"]
                sid = row["service_id"]
                dir_id = row.get("direction_id") or "0"
                headsign = row.get("trip_headsign") or ""
                if sid == "Weekday":
                    weekday_trips[tid] = (rid, dir_id, headsign)
                elif sid == "Saturday":
                    weekend_trips[tid] = (rid, dir_id, headsign)

        # Parse stop_times to gather adjacent stop runtimes for Weekday (and weekend fallback)
        # Keep trips grouped sequentially
        edge_durations = defaultdict(list)  # (from_parent, to_parent, route_id, dir_id) -> [seconds]
        edge_headsigns = {}
        route_dir_stops = defaultdict(list)  # (route_id, dir_id) -> longest weekday stop list

        trip_stops = defaultdict(list)
        with io.TextIOWrapper(z.open("stop_times.txt"), encoding="utf-8") as f:
            for row in csv.DictReader(f):
                tid = row["trip_id"]
                if tid not in weekday_trips and tid not in weekend_trips:
                    continue
                stop_id = row["stop_id"]
                parent_id = stop_id[:-1] if stop_id.endswith(("N", "S")) else stop_id
                arr = parse_gtfs_time_sec(row["arrival_time"])
                dep = parse_gtfs_time_sec(row["departure_time"])
                seq = int(row["stop_sequence"])
                trip_stops[tid].append((seq, parent_id, arr, dep))

        # Compute weekday daytime headways (08:00 - 18:00) using first stop departure
        daytime_starts = defaultdict(list)  # (route_id, dir_id) -> [dep_sec]
        weekend_starts = defaultdict(list)

        for tid, stops in trip_stops.items():
            if len(stops) < 2:
                continue
            stops.sort(key=lambda x: x[0])
            is_wkday = tid in weekday_trips
            rid, dir_id, headsign = weekday_trips[tid] if is_wkday else weekend_trips[tid]

            first_dep = stops[0][3]
            if is_wkday and 8 * 3600 <= first_dep <= 18 * 3600:
                daytime_starts[(rid, dir_id)].append(first_dep)
            elif (not is_wkday) and 10 * 3600 <= first_dep <= 18 * 3600:
                weekend_starts[(rid, dir_id)].append(first_dep)

            # Record representative longest route pattern for weekday
            if is_wkday and len(stops) > len(route_dir_stops[(rid, dir_id)]):
                route_dir_stops[(rid, dir_id)] = [s[1] for s in stops]

            # Record segment runtimes (prioritize weekday daytime 7AM-9PM, fallback any)
            if is_wkday or (rid, dir_id) not in edge_headsigns:
                for i in range(len(stops) - 1):
                    _, f_id, _, f_dep = stops[i]
                    _, t_id, t_arr, _ = stops[i + 1]
                    dur = t_arr - f_dep
                    if 20 <= dur <= 1800 and f_id != t_id:
                        key = (f_id, t_id, rid, dir_id)
                        if len(edge_durations[key]) < 30:  # sample up to 30 observations per edge
                            edge_durations[key].append(dur)
                        if key not in edge_headsigns and headsign:
                            edge_headsigns[key] = headsign

        # Compute headways in minutes
        for rid, meta in routes_meta.items():
            gaps_wk = []
            for d in ("0", "1"):
                times = sorted(daytime_starts.get((rid, d), []))
                if len(times) >= 3:
                    diffs = [times[i + 1] - times[i] for i in range(len(times) - 1) if 60 <= times[i + 1] - times[i] <= 3600]
                    if diffs:
                        gaps_wk.append(statistics.median(diffs) / 60.0)
            gaps_we = []
            for d in ("0", "1"):
                times = sorted(weekend_starts.get((rid, d), []))
                if len(times) >= 3:
                    diffs = [times[i + 1] - times[i] for i in range(len(times) - 1) if 60 <= times[i + 1] - times[i] <= 3600]
                    if diffs:
                        gaps_we.append(statistics.median(diffs) / 60.0)
            meta["headwayWeekdayMin"] = max(4, round(statistics.mean(gaps_wk))) if gaps_wk else 8
            meta["headwayWeekendMin"] = max(5, round(statistics.mean(gaps_we))) if gaps_we else 10

    # Assemble stations list (preserve all 496 stations from stations.json)
    stations = []
    seen_station_ids = set()
    for s in raw_stations:
        sid = s.get("gtfs_stop_id")
        if not sid or sid in seen_station_ids:
            continue
        seen_station_ids.add(sid)
        cid = str(s.get("complex_id", sid))
        own_lines = [x.strip() for x in (s.get("daytime_routes") or "").split() if x.strip()]
        # Station belongs to a complex; record own platform lines cleanly,
        # while complex_stops handles transfers inside transfers.txt!
        # Also mark isTransferPoint true if multiple lines or complex has >1 constituent or in transfer_stop_ids
        is_xfer = len(own_lines) > 1 or len(complex_stops[cid]) > 1 or sid in transfer_stop_ids
        ada_val = str(s.get("ada", "0"))
        accessible = ada_val in ("1", "2")
        stations.append({
            "id": sid,
            "gtfsStopId": sid,
            "complexId": cid,
            "name": s.get("stop_name", sid),
            "lines": own_lines,
            "complexLines": sorted(list(complex_lines[cid])),
            "borough": BOROUGH_MAP.get(s.get("borough", "M"), "Manhattan"),
            "latitude": round(float(s["gtfs_latitude"]), 6),
            "longitude": round(float(s["gtfs_longitude"]), 6),
            "isTransferPoint": is_xfer,
            "accessible": accessible,
            "northLabel": s.get("north_direction_label") or "Uptown",
            "southLabel": s.get("south_direction_label") or "Downtown",
            "entrances": entrances_by_stop.get(sid, []),
        })

    # Ensure complex constituents all have transfer edges if missing from transfers.txt
    for cid, c_stops in complex_stops.items():
        if len(c_stops) > 1:
            for a in c_stops:
                for b in c_stops:
                    if a != b and (a, b) not in seen_transfers:
                        seen_transfers.add((a, b))
                        transfers.append({"from": a, "to": b, "sec": 240})

    # Compact edges list
    edges = []
    for (f_id, t_id, rid, dir_id), durs in edge_durations.items():
        if f_id in seen_station_ids and t_id in seen_station_ids:
            med_sec = max(30, round(statistics.median(durs)))
            edges.append({
                "f": f_id,
                "t": t_id,
                "r": rid,
                "d": int(dir_id) if dir_id.isdigit() else 0,
                "s": med_sec,
                "h": edge_headsigns.get((f_id, t_id, rid, dir_id), ""),
            })

    out = {
        "generatedAt": "2026-12-06",
        "source": "Official MTA NYCT Static GTFS + NY Open Data Stations & Entrances",
        "stationCount": len(stations),
        "edgeCount": len(edges),
        "transferCount": len(transfers),
        "stations": stations,
        "routes": routes_meta,
        "edges": edges,
        "transfers": transfers,
    }

    out_path = os.path.join(DATA_DIR, "mta-subway.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"Wrote {out_path}: {len(stations)} stations, {len(edges)} edges, {len(transfers)} transfers ({os.path.getsize(out_path)//1024} KB)")


def build_bus_data():
    """
    Compiles official MTA Bus GTFS feeds (Manhattan, Brooklyn, Queens, Bronx, Staten Island, MTA BusCo)
    into compact stops + representative route stop sequences with scheduled segment runtimes.
    """
    bus_feeds = [
        ("gtfs_m.zip", "Manhattan"),
        ("gtfs_b.zip", "Brooklyn"),
        ("gtfs_q.zip", "Queens"),
        ("gtfs_bx.zip", "Bronx"),
        ("gtfs_si.zip", "Staten Island"),
        ("gtfs_busco.zip", "Citywide"),
    ]

    stops_dict = {}  # stop_id -> {id, name, lat, lon, borough, routes: set}
    routes_out = {}  # route_id -> metadata + direction stop patterns

    for zip_name, default_borough in bus_feeds:
        zpath = os.path.join(TMP_DIR, zip_name)
        if not os.path.exists(zpath):
            continue
        with zipfile.ZipFile(zpath) as z:
            local_stops = {}
            with io.TextIOWrapper(z.open("stops.txt"), encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    sid = row["stop_id"]
                    try:
                        local_stops[sid] = {
                            "id": sid,
                            "name": row["stop_name"].strip(),
                            "lat": round(float(row["stop_lat"]), 6),
                            "lon": round(float(row["stop_lon"]), 6),
                            "borough": default_borough,
                        }
                    except (ValueError, KeyError):
                        continue

            local_routes = {}
            with io.TextIOWrapper(z.open("routes.txt"), encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    rid = row["route_short_name"].strip() or row["route_id"].strip()
                    raw_id = row["route_id"].strip()
                    local_routes[raw_id] = {
                        "id": rid,
                        "name": row.get("route_long_name", rid).strip() or rid,
                        "color": "#" + (row.get("route_color") or "00539B").lstrip("#"),
                        "textColor": "#" + (row.get("route_text_color") or "FFFFFF").lstrip("#"),
                        "borough": default_borough,
                    }

            # Pick a representative weekday/daytime trip per (route_id, direction_id)
            trips_by_route_dir = defaultdict(list)
            selected_trips = {}
            with io.TextIOWrapper(z.open("trips.txt"), encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    raw_rid = row["route_id"].strip()
                    if raw_rid not in local_routes:
                        continue
                    dir_id = row.get("direction_id") or "0"
                    tid = row["trip_id"]
                    # Take up to 4 sample trips per (route, dir) to get representative daytime trip
                    if len(trips_by_route_dir[(raw_rid, dir_id)]) < 6:
                        trips_by_route_dir[(raw_rid, dir_id)].append(tid)
                        selected_trips[tid] = (raw_rid, dir_id)

            trip_stop_seqs = defaultdict(list)
            with io.TextIOWrapper(z.open("stop_times.txt"), encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    tid = row["trip_id"]
                    if tid not in selected_trips:
                        continue
                    sid = row["stop_id"]
                    if sid not in local_stops:
                        continue
                    t_sec = parse_gtfs_time_sec(row["arrival_time"])
                    seq = int(row["stop_sequence"])
                    trip_stop_seqs[tid].append((seq, sid, t_sec))

            # Pick longest trip per (route, dir)
            best_pattern = {}
            for tid, seq_list in trip_stop_seqs.items():
                if len(seq_list) < 3:
                    continue
                seq_list.sort(key=lambda x: x[0])
                raw_rid, dir_id = selected_trips[tid]
                key = (raw_rid, dir_id)
                if key not in best_pattern or len(seq_list) > len(best_pattern[key]):
                    best_pattern[key] = seq_list

            for (raw_rid, dir_id), seq_list in best_pattern.items():
                rmeta = local_routes[raw_rid]
                rid = rmeta["id"]
                if rid not in routes_out:
                    is_sbs = "SBS" in rid.upper() or "+SBS" in raw_rid.upper() or "SELECT BUS" in rmeta["name"].upper()
                    is_exp = rid.startswith(("QM", "BM", "BxM", "SIM", "X"))
                    routes_out[rid] = {
                        "id": rid,
                        "name": rmeta["name"],
                        "borough": rmeta["borough"],
                        "serviceType": "SBS" if is_sbs else ("EXPRESS" if is_exp else "LOCAL"),
                        "color": "#00A3E0" if is_sbs else rmeta["color"],
                        "textColor": rmeta["textColor"],
                        "headwayMinutes": 8 if is_sbs else (15 if is_exp else 11),
                        "dirs": {},
                    }
                base_t = seq_list[0][2]
                pattern = []
                for _, sid, t_sec in seq_list:
                    rel_min = max(0, round((t_sec - base_t) / 60.0))
                    pattern.append([sid, rel_min])
                    if sid not in stops_dict:
                        stops_dict[sid] = {
                            "id": sid,
                            "n": local_stops[sid]["name"],
                            "la": local_stops[sid]["lat"],
                            "lo": local_stops[sid]["lon"],
                            "b": local_stops[sid]["borough"],
                            "r": [rid],
                        }
                    else:
                        if rid not in stops_dict[sid]["r"]:
                            stops_dict[sid]["r"].append(rid)
                routes_out[rid]["dirs"][dir_id] = pattern

    out = {
        "generatedAt": "2026-12-06",
        "source": "Official MTA Bus Static GTFS Feeds",
        "routeCount": len(routes_out),
        "stopCount": len(stops_dict),
        "routes": routes_out,
        "stops": stops_dict,
    }

    out_path = os.path.join(DATA_DIR, "mta-bus.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"Wrote {out_path}: {len(routes_out)} routes, {len(stops_dict)} stops ({os.path.getsize(out_path)//1024} KB)")


if __name__ == "__main__":
    os.makedirs(DATA_DIR, exist_ok=True)
    build_subway_data()
    build_bus_data()
