import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { NearbyTransitCandidate, RouteOption } from '@shared/types.js';

interface TransitMapProps {
  origin: { name: string; latitude: number; longitude: number };
  destination: { name: string; latitude: number; longitude: number };
  route: RouteOption;
  nearbyOriginStations?: NearbyTransitCandidate[];
  nearbyDestStations?: NearbyTransitCandidate[];
  highlightedStepIndex: number | null;
  highlightedWalkStepCoords?: Array<[number, number]> | null;
  onSelectOriginStation?: (stationId: string) => void;
  onSelectDestStation?: (stationId: string) => void;
  onSelectStep?: (stepIndex: number) => void;
}

export const TransitMap: React.FC<TransitMapProps> = ({
  origin,
  destination,
  route,
  nearbyOriginStations = [],
  nearbyDestStations = [],
  highlightedStepIndex,
  highlightedWalkStepCoords = null,
  onSelectOriginStation,
  onSelectDestStation,
  onSelectStep,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const highlightLayerRef = useRef<L.LayerGroup | null>(null);
  const lastRouteIdRef = useRef<string>('');

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [origin.latitude, origin.longitude],
      zoom: 13,
      zoomControl: true,
      scrollWheelZoom: true,
      touchZoom: true,
      dragging: true,
    });

    // Standard OpenStreetMap street tiles (free, no API key required)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    routeLayerRef.current = L.layerGroup().addTo(map);
    highlightLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      highlightLayerRef.current = null;
    };
  }, []);

  // Draw route geometry, endpoints, nearby stations, and fit bounds
  useEffect(() => {
    const map = mapRef.current;
    const layer = routeLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const boundsPoints: L.LatLngExpression[] = [
      [origin.latitude, origin.longitude],
      [destination.latitude, destination.longitude],
    ];

    // 1. Nearby origin boarding station candidates (clickable!)
    for (const st of nearbyOriginStations) {
      const isSelected = st.id === route.boardingStationId;
      const marker = L.circleMarker([st.latitude, st.longitude], {
        radius: isSelected ? 8 : 6,
        color: isSelected ? '#1D4ED8' : '#64748B',
        weight: isSelected ? 3 : 2,
        fillColor: isSelected ? '#FFFFFF' : '#F8FAFC',
        fillOpacity: 1,
      }).addTo(layer);

      const linesStr = st.lines.slice(0, 5).join(' ');
      marker.bindTooltip(
        `<div style="font-size:11px;line-height:1.3">
          <strong>${st.name}</strong>${isSelected ? ' (Selected)' : st.recommended ? ' (Recommended)' : ''}<br/>
          <span>Lines: ${linesStr} · Walk ${st.walkDurationMinutes}m (${st.walkDistanceMeters}m)</span>
        </div>`,
        { direction: 'top', offset: [0, -6] }
      );
      if (onSelectOriginStation) {
        marker.on('click', () => onSelectOriginStation(st.id));
      }
      boundsPoints.push([st.latitude, st.longitude]);
    }

    // 2. Nearby exit station candidates
    for (const st of nearbyDestStations) {
      const isSelected = st.id === route.exitStationId;
      if (!isSelected && st.id === route.boardingStationId) continue;
      const marker = L.circleMarker([st.latitude, st.longitude], {
        radius: isSelected ? 8 : 5,
        color: isSelected ? '#0F172A' : '#94A3B8',
        weight: isSelected ? 3 : 1.5,
        fillColor: '#FFFFFF',
        fillOpacity: 0.95,
      }).addTo(layer);

      marker.bindTooltip(
        `<div style="font-size:11px;line-height:1.3">
          <strong>${st.name}</strong>${isSelected ? ' (Exit Station)' : ''}<br/>
          <span>Walk ${st.walkDurationMinutes}m to destination</span>
        </div>`,
        { direction: 'top', offset: [0, -6] }
      );
      if (onSelectDestStation) {
        marker.on('click', () => onSelectDestStation(st.id));
      }
      boundsPoints.push([st.latitude, st.longitude]);
    }

    // 3. Draw every leg with distinct walking vs transit styles
    route.legs.forEach((leg, idx) => {
      const coords =
        leg.pathCoordinates && leg.pathCoordinates.length >= 2
          ? leg.pathCoordinates
          : leg.fromCoordinates && leg.toCoordinates
          ? [leg.fromCoordinates, leg.toCoordinates]
          : [];

      if (coords.length < 2) return;
      coords.forEach(c => boundsPoints.push(c));

      const isWalk = leg.type === 'WALK' || leg.type === 'TRANSFER';
      const isBus = leg.type === 'BUS';
      const isApproxWalk = isWalk && leg.walkSource === 'APPROXIMATE_GRID';
      const color = isApproxWalk
        ? '#94A3B8'
        : isWalk
        ? '#334155'
        : leg.lineColor || (isBus ? '#00A3E0' : '#2563EB');

      const line = L.polyline(coords, {
        color,
        weight: isApproxWalk ? 3 : isWalk ? 4.5 : 6,
        opacity: isApproxWalk ? 0.75 : isWalk ? 0.9 : 0.94,
        dashArray: isApproxWalk ? '3, 7' : isWalk ? '7, 7' : undefined,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(layer);

      line.bindTooltip(
        isWalk
          ? `${leg.type === 'TRANSFER' ? 'Transfer walk' : 'Walk'} (${leg.durationMinutes} min${leg.distanceMeters ? `, ${leg.distanceMeters}m` : ''})${
              isApproxWalk ? ' · Approx. path unavailable' : ''
            }`
          : `${leg.lineId || ''} ${leg.type === 'BUS' ? 'Bus' : 'Train'}: ${leg.fromStationName} → ${leg.toStationName} (${leg.durationMinutes} min)`,
        { sticky: true }
      );

      if (onSelectStep) {
        line.on('click', () => onSelectStep(idx));
      }

      // Draw transfer node icon/circle
      if (leg.type === 'TRANSFER' && leg.fromCoordinates) {
        const xf = L.circleMarker(leg.fromCoordinates, {
          radius: 7,
          color: '#0F172A',
          weight: 2.5,
          fillColor: '#FACC15',
          fillOpacity: 1,
        }).addTo(layer);
        xf.bindTooltip(`Transfer at ${leg.fromStationName} (${leg.durationMinutes} min)`, { direction: 'top' });
      }

      // Intermediate stops subtle dots on transit legs
      if (!isWalk && coords.length > 2) {
        for (let sIdx = 1; sIdx < coords.length - 1; sIdx++) {
          L.circleMarker(coords[sIdx], {
            radius: 3,
            color: color,
            weight: 1.5,
            fillColor: '#FFFFFF',
            fillOpacity: 1,
          }).addTo(layer);
        }
      }
    });

    // 4. Dedicated Boarding & Exit Markers derived from actual selected itinerary legs
    const firstTransitIdx = route.legs.findIndex(l => l.type === 'SUBWAY' || l.type === 'BUS');
    const lastTransitIdx = (() => {
      for (let i = route.legs.length - 1; i >= 0; i--) {
        if (route.legs[i].type === 'SUBWAY' || route.legs[i].type === 'BUS') return i;
      }
      return -1;
    })();

    if (firstTransitIdx !== -1) {
      const firstTransit = route.legs[firstTransitIdx];
      const prevWalk = firstTransitIdx > 0 && route.legs[firstTransitIdx - 1].type === 'WALK' ? route.legs[firstTransitIdx - 1] : null;
      const boardCoord = prevWalk?.toCoordinates || firstTransit.fromCoordinates;
      if (boardCoord) {
        const boardPointName = prevWalk?.entranceLabel || prevWalk?.toStationName || firstTransit.fromStationName;
        const boardMarker = L.circleMarker(boardCoord, {
          radius: 9,
          color: '#FFFFFF',
          weight: 2.5,
          fillColor: firstTransit.lineColor || (firstTransit.type === 'BUS' ? '#00A3E0' : '#2563EB'),
          fillOpacity: 1,
        }).addTo(layer);
        boardMarker.bindTooltip(
          `<div style="font-size:11px;line-height:1.35">
            <strong>Board ${firstTransit.lineId || ''} ${firstTransit.type === 'BUS' ? 'Bus' : 'Train'}</strong><br/>
            <span>${boardPointName}</span>
            ${prevWalk ? `<br/><span style="color:#475569">Walk ${prevWalk.durationMinutes} min (${prevWalk.distanceMeters || 0}m)</span>` : ''}
          </div>`,
          { direction: 'top', offset: [0, -8] }
        );
        boundsPoints.push(boardCoord);
      }
    }

    if (lastTransitIdx !== -1) {
      const lastTransit = route.legs[lastTransitIdx];
      const nextWalk = lastTransitIdx + 1 < route.legs.length && route.legs[lastTransitIdx + 1].type === 'WALK'
        ? route.legs[lastTransitIdx + 1]
        : null;
      const exitCoord = nextWalk?.fromCoordinates || lastTransit.toCoordinates;
      if (exitCoord) {
        const exitPointName = nextWalk?.entranceLabel || nextWalk?.fromStationName || lastTransit.toStationName;
        const exitMarker = L.circleMarker(exitCoord, {
          radius: 8,
          color: '#0F172A',
          weight: 2.5,
          fillColor: '#FFFFFF',
          fillOpacity: 1,
        }).addTo(layer);
        exitMarker.bindTooltip(
          `<div style="font-size:11px;line-height:1.35">
            <strong>Exit ${lastTransit.lineId || ''} ${lastTransit.type === 'BUS' ? 'Bus' : 'Train'}</strong><br/>
            <span>${exitPointName}</span>
          </div>`,
          { direction: 'top', offset: [0, -8] }
        );
        boundsPoints.push(exitCoord);
      }
    }

    // 5. Origin Pin ("A") & Destination Pin ("B")
    const originIcon = L.divIcon({
      className: 'wayfinding-pin-origin',
      html: `<div style="width:26px;height:26px;border-radius:9999px;background:#10B981;color:#fff;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:center;border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);">A</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
    L.marker([origin.latitude, origin.longitude], { icon: originIcon, zIndexOffset: 500 })
      .addTo(layer)
      .bindTooltip(`Origin: ${origin.name}`, { direction: 'top', offset: [0, -10] });

    const destIcon = L.divIcon({
      className: 'wayfinding-pin-dest',
      html: `<div style="width:26px;height:26px;border-radius:9999px;background:#0F172A;color:#fff;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:center;border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);">B</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
    L.marker([destination.latitude, destination.longitude], { icon: destIcon, zIndexOffset: 500 })
      .addTo(layer)
      .bindTooltip(`Destination: ${destination.name}`, { direction: 'top', offset: [0, -10] });

    // Fit map bounds around selected journey when route changes
    if (boundsPoints.length >= 2 && lastRouteIdRef.current !== `${route.id}-${origin.latitude}-${destination.latitude}`) {
      lastRouteIdRef.current = `${route.id}-${origin.latitude}-${destination.latitude}`;
      const bounds = L.latLngBounds(boundsPoints);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }
  }, [origin, destination, route, nearbyOriginStations, nearbyDestStations]);

  // Highlight and pan to clicked itinerary step or individual turn-by-turn walk step
  useEffect(() => {
    const map = mapRef.current;
    const hLayer = highlightLayerRef.current;
    if (!map || !hLayer) return;
    hLayer.clearLayers();

    if (highlightedWalkStepCoords && highlightedWalkStepCoords.length >= 2) {
      L.polyline(highlightedWalkStepCoords, {
        color: '#F59E0B',
        weight: 12,
        opacity: 0.45,
        lineCap: 'round',
      }).addTo(hLayer);

      L.polyline(highlightedWalkStepCoords, {
        color: '#1D4ED8',
        weight: 6,
        opacity: 1,
        dashArray: '6, 6',
        lineCap: 'round',
      }).addTo(hLayer);

      L.circleMarker(highlightedWalkStepCoords[0], {
        radius: 5,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#1D4ED8',
        fillOpacity: 1,
      }).addTo(hLayer);

      const stepBounds = L.latLngBounds(highlightedWalkStepCoords);
      map.fitBounds(stepBounds, { padding: [56, 56], maxZoom: 17, animate: true });
      return;
    }

    if (highlightedStepIndex === null || highlightedStepIndex < 0 || highlightedStepIndex >= route.legs.length) {
      return;
    }

    const leg = route.legs[highlightedStepIndex];
    const coords =
      leg.pathCoordinates && leg.pathCoordinates.length >= 2
        ? leg.pathCoordinates
        : leg.fromCoordinates && leg.toCoordinates
        ? [leg.fromCoordinates, leg.toCoordinates]
        : [];

    if (coords.length >= 2) {
      // Halo glow polyline + focused stroke
      L.polyline(coords, {
        color: '#2563EB',
        weight: 11,
        opacity: 0.3,
        lineCap: 'round',
      }).addTo(hLayer);

      const isWalk = leg.type === 'WALK' || leg.type === 'TRANSFER';
      L.polyline(coords, {
        color: isWalk ? '#1D4ED8' : leg.lineColor || '#2563EB',
        weight: 7,
        opacity: 1,
        dashArray: isWalk ? '6, 8' : undefined,
        lineCap: 'round',
      }).addTo(hLayer);

      const segBounds = L.latLngBounds(coords);
      map.fitBounds(segBounds, { padding: [48, 48], maxZoom: 16, animate: true });
    }
  }, [highlightedStepIndex, highlightedWalkStepCoords, route]);

  return (
    <div className="relative w-full h-72 sm:h-80 lg:h-96 rounded-card overflow-hidden border border-slate-200 bg-slate-100">
      <div ref={containerRef} className="w-full h-full z-0" aria-label="Interactive journey route map" />

      {/* Clean floating legend */}
      <div className="absolute bottom-2.5 left-2.5 z-[400] bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-700 shadow-sm flex items-center gap-3 flex-wrap">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="w-4 border-t-2 border-dashed border-slate-600 inline-block" />
          Walk ({route.walkSource === 'APPROXIMATE_GRID' ? 'Est.' : 'OSM'})
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="w-4 border-t-[3px] border-accent inline-block" />
          Subway / Bus
        </span>
        {nearbyOriginStations.length > 0 && (
          <span className="inline-flex items-center gap-1 font-medium text-slate-500">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-slate-500 bg-white inline-block" />
            Click station to switch
          </span>
        )}
      </div>
    </div>
  );
};
