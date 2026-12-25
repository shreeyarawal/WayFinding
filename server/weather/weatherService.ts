import {
  SavedCommute,
  WeatherAlert,
  WeatherAlertsResponse,
  WeatherAlertType,
  WeatherCommuteMatch,
  WeatherRiskSeverity,
} from '@shared/types.js';
import { recurrenceEngine } from '../schedules/recurrence.js';

export interface HourlyWeatherPoint {
  timeIso: string;
  temperatureF: number;
  windMph: number;
  precipitationInches: number;
  snowfallInches: number;
  weatherCode: number;
  shortForecast?: string;
}

export interface RawWeatherSample {
  temperatureF: number;
  windMph: number;
  precipitationInches: number;
  snowfallInches: number;
  weatherCode: number;
  conditionText?: string;
  observationStation?: string;
  hourlyMaxSnowInches: number;
  hourlyMaxPrecipInches: number;
  hourlyMaxWindMph: number;
  hourlyPoints?: HourlyWeatherPoint[];
  nwsAlerts: Array<{
    id: string;
    event: string;
    headline: string;
    severity: string;
    onset?: string;
    expires?: string;
  }>;
  fetchedAt: string;
  nwsSourceAvailable?: boolean;
  openMeteoAvailable?: boolean;
}

export type UnmatchedWeatherAlert = Omit<WeatherAlert, 'affectedCommutes'>;

const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000; // 10 min cache cadence aligned with NWS & Open-Meteo updates
const WEATHER_STALE_MAX_MS = 30 * 60 * 1000;
const NWS_NYC_ZONES = 'NYZ072,NYZ073,NYZ074,NYZ075,NYZ176,NYZ178';
const NWS_DEFAULT_HEADERS = {
  'User-Agent': 'WayFinding-NYC-Transit/2.0 (way-finding-nyc)',
  Accept: 'application/geo+json',
};

function describeWmoCode(code: number): string {
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'Snow';
  if ([56, 57, 66, 67].includes(code)) return 'Freezing Rain / Sleet';
  if ([95, 96, 99].includes(code)) return 'Thunderstorm';
  if ([61, 63, 65, 80, 81, 82].includes(code)) return 'Rain';
  if ([51, 53, 55].includes(code)) return 'Drizzle';
  if ([45, 48].includes(code)) return 'Fog';
  if ([1, 2, 3].includes(code)) return 'Cloudy';
  return 'Clear';
}

function mapNwsSeverity(rawSeverity: string): WeatherRiskSeverity {
  const lower = (rawSeverity || '').toLowerCase();
  if (lower.includes('extreme') || lower.includes('severe')) return 'WARNING';
  if (lower.includes('moderate')) return 'ADVISORY';
  return 'WATCH';
}

function computeWindChillF(tempF: number, windMph: number): number {
  if (tempF > 50 || windMph <= 3) return tempF;
  return (
    35.74 +
    0.6215 * tempF -
    35.75 * Math.pow(windMph, 0.16) +
    0.4275 * tempF * Math.pow(windMph, 0.16)
  );
}

/**
 * Finds the hourly weather slice nearest a commute's next scheduled travel epoch.
 */
function findHourlyWindowSlice(
  hourlyPoints: HourlyWeatherPoint[] | undefined,
  targetEpochMs: number
): HourlyWeatherPoint | undefined {
  if (!hourlyPoints || hourlyPoints.length === 0) return undefined;
  let best: HourlyWeatherPoint | undefined;
  let bestDiff = Infinity;
  for (const pt of hourlyPoints) {
    const ms = new Date(pt.timeIso).getTime();
    if (!Number.isFinite(ms)) continue;
    const diff = Math.abs(ms - targetEpochMs);
    // Match within 2 hours of travel window
    if (diff <= 2 * 3600 * 1000 && diff < bestDiff) {
      best = pt;
      bestDiff = diff;
    }
  }
  return best;
}

/**
 * Matches an active weather hazard against active saved commutes using
 * each commute's coordinates, preferred transit modes, walk duration, and upcoming schedule window.
 */
export function matchAlertToCommutes(
  alert: UnmatchedWeatherAlert,
  commutes: SavedCommute[],
  hourlyPoints?: HourlyWeatherPoint[]
): WeatherCommuteMatch[] {
  const activeCommutes = commutes.filter((c) => c.isActive);
  const matches: WeatherCommuteMatch[] = [];

  for (const commute of activeCommutes) {
    const modes =
      commute.preferredModes && commute.preferredModes.length > 0
        ? commute.preferredModes
        : (['subway', 'walk'] as ('subway' | 'bus' | 'walk')[]);
    const walkMin = commute.lastEvaluation?.chosenRoute?.walkingMinutes ?? 8;
    const hasBus = modes.includes('bus');
    const hasWalk = modes.includes('walk') || walkMin > 0;

    // Resolve actual next commute date & window in America/New_York
    const nextOcc = recurrenceEngine.getNextOccurrence(commute.schedule);
    const windowStr = `${nextOcc.dateString} · ${commute.schedule.targetArrivalTime}`;
    const windowSlice = findHourlyWindowSlice(hourlyPoints, nextOcc.targetArrivalEpoch);
    const within24Hours = nextOcc.targetArrivalEpoch - Date.now() <= 36 * 3600 * 1000;

    // For non-simulated alerts further out, only match if NWS alert is long-running or hourly forecast matches
    if (!alert.isSimulated && !within24Hours && alert.source === 'OFFICIAL_LIVE' && !alert.id.startsWith('nws_')) {
      continue;
    }

    let extraBuffer = 5;
    const reasons: string[] = [];

    if (alert.type === 'SNOW_ADVISORY') {
      extraBuffer = hasBus ? 12 : 10;
      if (hasWalk) reasons.push(`slick sidewalks (~${walkMin}m walk)`);
      if (hasBus) reasons.push('surface bus slowdowns');
      if (!hasBus) reasons.push('slower station access');
    } else if (alert.type === 'ICE_ADVISORY') {
      extraBuffer = hasBus ? 15 : 12;
      reasons.push(`icy pavement (~${walkMin}m outdoor walk)`);
      if (hasBus) reasons.push('slippery bus braking zones');
    } else if (alert.type === 'FLOODING') {
      extraBuffer = hasBus ? 15 : 10;
      if (hasBus) reasons.push('street flooding & bus detours');
      reasons.push('possible station stair/underpass pooling');
    } else if (alert.type === 'THUNDERSTORM') {
      extraBuffer = hasBus ? 10 : 8;
      reasons.push(`lightning/downpour risk during ~${walkMin}m walk`);
      if (hasBus) reasons.push('surface traffic slowdowns');
    } else if (alert.type === 'HEAVY_RAIN') {
      extraBuffer = hasBus ? 10 : 8;
      if (hasWalk) reasons.push(`heavy rain during ${walkMin}m walk`);
      if (hasBus) reasons.push('bus traffic delays');
    } else if (alert.type === 'HIGH_WIND') {
      extraBuffer = 7;
      reasons.push('strong crosswinds on walks & outdoor platforms');
    } else if (alert.type === 'EXTREME_COLD' || alert.type === 'HEAT_ADVISORY') {
      extraBuffer = walkMin >= 10 ? 5 : 3;
      reasons.push(
        alert.type === 'EXTREME_COLD'
          ? `bitter cold exposure (${walkMin}m outdoor walk)`
          : `extreme heat exposure (${walkMin}m outdoor walk)`
      );
    } else {
      extraBuffer = 10;
      reasons.push('weather advisory across NYC transit routes');
    }

    const forecastNote = windowSlice?.shortForecast ? ` (${windowSlice.shortForecast} near ${commute.schedule.targetArrivalTime})` : '';

    matches.push({
      commuteId: commute.id,
      commuteLabel: commute.label,
      impactSummary: `Affects ${commute.label}: ${reasons.join(' & ')}${forecastNote}.`,
      affectedModes: modes,
      recommendedExtraBufferMinutes: extraBuffer,
      commuteWindow: windowStr,
    });
  }

  return matches;
}

/**
 * Converts real NWS & Open-Meteo NYC measurements into commute-relevant hazards.
 * Covers all 8 severe categories: Heavy rain, Snow, Ice, Flooding, Thunderstorms,
 * Strong winds, Extreme heat, and Dangerous cold.
 * Returns [] during calm weather so the dashboard alert card stays hidden.
 */
export function evaluateRealWeatherHazards(sample: RawWeatherSample): UnmatchedWeatherAlert[] {
  const alerts: UnmatchedWeatherAlert[] = [];

  // 1. Official NWS Active Alerts for NYC boroughs
  for (const nws of sample.nwsAlerts) {
    const lowerEvent = (nws.event || '').toLowerCase();
    const isRelevant =
      lowerEvent.includes('snow') ||
      lowerEvent.includes('winter') ||
      lowerEvent.includes('ice') ||
      lowerEvent.includes('freezing') ||
      lowerEvent.includes('sleet') ||
      lowerEvent.includes('blizzard') ||
      lowerEvent.includes('flood') ||
      lowerEvent.includes('thunderstorm') ||
      lowerEvent.includes('tornado') ||
      lowerEvent.includes('rain') ||
      lowerEvent.includes('wind') ||
      lowerEvent.includes('storm') ||
      lowerEvent.includes('heat') ||
      lowerEvent.includes('cold') ||
      lowerEvent.includes('freeze') ||
      lowerEvent.includes('chill');
    if (!isRelevant) continue;

    let type: WeatherAlertType = 'NWS_ALERT';
    if (lowerEvent.includes('ice') || lowerEvent.includes('freezing') || lowerEvent.includes('sleet')) {
      type = 'ICE_ADVISORY';
    } else if (lowerEvent.includes('snow') || lowerEvent.includes('winter') || lowerEvent.includes('blizzard')) {
      type = 'SNOW_ADVISORY';
    } else if (lowerEvent.includes('flood')) {
      type = 'FLOODING';
    } else if (lowerEvent.includes('thunderstorm') || lowerEvent.includes('tornado')) {
      type = 'THUNDERSTORM';
    } else if (lowerEvent.includes('rain') || lowerEvent.includes('storm')) {
      type = 'HEAVY_RAIN';
    } else if (lowerEvent.includes('wind')) {
      type = 'HIGH_WIND';
    } else if (lowerEvent.includes('heat')) {
      type = 'HEAT_ADVISORY';
    } else if (lowerEvent.includes('cold') || lowerEvent.includes('freeze') || lowerEvent.includes('chill')) {
      type = 'EXTREME_COLD';
    }

    alerts.push({
      id: `nws_${nws.id}`,
      type,
      severity: mapNwsSeverity(nws.severity),
      title: nws.event,
      headline: nws.headline || `${nws.event} active for New York City.`,
      recommendation: 'Allow extra door-to-door buffer time and check official service alerts before leaving.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      ...(sample.snowfallInches > 0 ? { snowfallInches: Number(sample.snowfallInches.toFixed(1)) } : {}),
      source: 'OFFICIAL_LIVE',
      providerLabel: 'National Weather Service (NWS) Live',
      sourceUrl: 'https://www.weather.gov/okx/',
      observationStation: sample.observationStation,
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  // 2. Ice / Freezing Rain
  const hasIce = [56, 57, 66, 67].includes(sample.weatherCode);
  if (hasIce && !alerts.some((a) => a.type === 'ICE_ADVISORY')) {
    alerts.push({
      id: `om_ice_${sample.fetchedAt.slice(0, 13)}`,
      type: 'ICE_ADVISORY',
      severity: 'WARNING',
      title: 'Freezing Rain & Ice Risk',
      headline: 'Observed freezing rain or sleet creates slick sidewalks and stairs.',
      recommendation: 'Walk cautiously, expect +10–15 min slower surface bus speeds.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      source: 'OFFICIAL_LIVE',
      providerLabel: sample.observationStation ? `NWS ${sample.observationStation} + Open-Meteo` : 'Open-Meteo NYC Live',
      observationStation: sample.observationStation,
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  // 3. Snow & Wintry Conditions
  const hasSnow =
    sample.snowfallInches >= 0.1 ||
    sample.hourlyMaxSnowInches >= 0.2 ||
    [71, 73, 75, 77, 85, 86].includes(sample.weatherCode);

  if (hasSnow && !alerts.some((a) => a.type === 'SNOW_ADVISORY')) {
    const estInches = Math.max(sample.snowfallInches, sample.hourlyMaxSnowInches);
    alerts.push({
      id: `om_snow_${sample.fetchedAt.slice(0, 13)}`,
      type: 'SNOW_ADVISORY',
      severity: estInches >= 1 ? 'WARNING' : 'ADVISORY',
      title: 'Snow & Slippery Conditions',
      headline: `Accumulating snow detected (${estInches.toFixed(1)} in/hr rate).`,
      recommendation: 'Allow +10–12 min for slower walking and surface bus delays.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      snowfallInches: Number(estInches.toFixed(1)),
      source: 'OFFICIAL_LIVE',
      providerLabel: sample.observationStation ? `NWS ${sample.observationStation} + Open-Meteo` : 'Open-Meteo NYC Live',
      observationStation: sample.observationStation,
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  // 4. Thunderstorms
  const hasThunder = [95, 96, 99].includes(sample.weatherCode);
  if (hasThunder && !alerts.some((a) => a.type === 'THUNDERSTORM')) {
    alerts.push({
      id: `om_thunder_${sample.fetchedAt.slice(0, 13)}`,
      type: 'THUNDERSTORM',
      severity: 'WARNING',
      title: 'Thunderstorm Alert',
      headline: 'Active thunderstorms across NYC with heavy downpours and gusty winds.',
      recommendation: 'Allow +8–10 min extra travel time and minimize open street exposure.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      source: 'OFFICIAL_LIVE',
      providerLabel: sample.observationStation ? `NWS ${sample.observationStation} + Open-Meteo` : 'Open-Meteo NYC Live',
      observationStation: sample.observationStation,
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  // 5. Heavy Rain (skip duplicating Thunderstorm or Flooding NWS alert)
  const hasHeavyRain =
    sample.precipitationInches >= 0.25 ||
    sample.hourlyMaxPrecipInches >= 0.3 ||
    [65, 82].includes(sample.weatherCode);

  if (
    hasHeavyRain &&
    !alerts.some((a) => a.type === 'HEAVY_RAIN' || a.type === 'FLOODING' || a.type === 'THUNDERSTORM')
  ) {
    alerts.push({
      id: `om_rain_${sample.fetchedAt.slice(0, 13)}`,
      type: 'HEAVY_RAIN',
      severity: 'ADVISORY',
      title: 'Heavy Rain Commute Alert',
      headline: 'Heavy rainfall may slow pedestrian walks and surface bus routes.',
      recommendation: 'Allow +8–10 min extra travel time and prefer underground subway transfers.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      source: 'OFFICIAL_LIVE',
      providerLabel: sample.observationStation ? `NWS ${sample.observationStation} + Open-Meteo` : 'Open-Meteo NYC Live',
      observationStation: sample.observationStation,
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  // 6. Strong Winds
  if (Math.max(sample.windMph, sample.hourlyMaxWindMph) >= 32 && !alerts.some((a) => a.type === 'HIGH_WIND')) {
    const peakWind = Math.round(Math.max(sample.windMph, sample.hourlyMaxWindMph));
    alerts.push({
      id: `om_wind_${sample.fetchedAt.slice(0, 13)}`,
      type: 'HIGH_WIND',
      severity: peakWind >= 45 ? 'WARNING' : 'ADVISORY',
      title: 'High Wind Advisory',
      headline: `Gusty NYC winds up to ${peakWind} mph along exposed walks & bridges.`,
      recommendation: 'Expect brisk walking conditions and allow a few extra minutes.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: peakWind,
      source: 'OFFICIAL_LIVE',
      providerLabel: sample.observationStation ? `NWS ${sample.observationStation} + Open-Meteo` : 'Open-Meteo NYC Live',
      observationStation: sample.observationStation,
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  // 7. Dangerous Cold (Temp <= 18°F or Wind Chill <= 10°F) or Extreme Heat (>= 95°F)
  const windChill = computeWindChillF(sample.temperatureF, sample.windMph);
  if ((sample.temperatureF <= 18 || windChill <= 10) && !alerts.some((a) => a.type === 'EXTREME_COLD')) {
    alerts.push({
      id: `om_cold_${sample.fetchedAt.slice(0, 13)}`,
      type: 'EXTREME_COLD',
      severity: 'ADVISORY',
      title: 'Dangerous Cold Advisory',
      headline: `NYC temperature is ${Math.round(sample.temperatureF)}°F (feels like ${Math.round(windChill)}°F) — limit exposed wait times.`,
      recommendation: 'Time your departure closely to minimize outdoor platform or bus stop waiting.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      source: 'OFFICIAL_LIVE',
      providerLabel: sample.observationStation ? `NWS ${sample.observationStation} + Open-Meteo` : 'Open-Meteo NYC Live',
      observationStation: sample.observationStation,
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  } else if (sample.temperatureF >= 95 && !alerts.some((a) => a.type === 'HEAT_ADVISORY')) {
    alerts.push({
      id: `om_heat_${sample.fetchedAt.slice(0, 13)}`,
      type: 'HEAT_ADVISORY',
      severity: 'ADVISORY',
      title: 'Extreme Heat Advisory',
      headline: `NYC temperature is ${Math.round(sample.temperatureF)}°F — stay hydrated during walks.`,
      recommendation: 'Reduce long outdoor walking legs when air-conditioned transit is available.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      source: 'OFFICIAL_LIVE',
      providerLabel: sample.observationStation ? `NWS ${sample.observationStation} + Open-Meteo` : 'Open-Meteo NYC Live',
      observationStation: sample.observationStation,
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  return alerts;
}

class WeatherService {
  private liveCache: { sample: RawWeatherSample; fetchedAt: number } | null = null;
  private inFlightFetch: Promise<RawWeatherSample | null> | null = null;
  private syntheticAlert: UnmatchedWeatherAlert | null = null;
  private demoMode: boolean = Boolean(process.env.VITEST);

  public setDemoMode(enabled: boolean): void {
    this.demoMode = enabled;
    if (!enabled) {
      this.syntheticAlert = null;
    }
  }

  public isSimulationActive(): boolean {
    return this.demoMode && this.syntheticAlert !== null;
  }

  public simulateSnowAdvisory(
    commutes: SavedCommute[],
    demoModeEnabled: boolean
  ): WeatherAlertsResponse {
    this.demoMode = demoModeEnabled;
    if (!demoModeEnabled) {
      this.syntheticAlert = null;
      throw new Error('Enable Demo Mode in Settings before running weather simulations.');
    }

    const now = new Date().toISOString();
    this.syntheticAlert = {
      id: `demo-snow-${Date.now()}`,
      type: 'SNOW_ADVISORY',
      severity: 'ADVISORY',
      title: 'Snow Advisory',
      headline: 'Simulated 2–4 in snowfall with slippery sidewalks & surface bus delays.',
      recommendation: 'Simulated guidance: leave +10–12 min early for walks and bus connections.',
      temperatureF: 29,
      windMph: 18,
      snowfallInches: 2.5,
      source: 'SYNTHETIC_DEMO',
      providerLabel: 'Demo Simulation (Synthetic — Not Real Weather)',
      isSimulated: true,
      updatedAt: now,
    };

    const matched = matchAlertToCommutes(this.syntheticAlert, commutes);
    const alert: WeatherAlert = {
      ...this.syntheticAlert,
      affectedCommutes: matched,
    };

    return {
      hasRelevantRisk: matched.length > 0,
      alerts: matched.length > 0 ? [alert] : [],
      currentConditions: {
        temperatureF: 29,
        windMph: 18,
        conditionText: 'Simulated Snowfall (Demo)',
        updatedAt: now,
        source: 'SYNTHETIC_DEMO',
      },
      demoModeEnabled: true,
    };
  }

  public clearSimulatedWeather(): void {
    this.syntheticAlert = null;
  }

  private async fetchLiveSample(): Promise<RawWeatherSample | null> {
    if (process.env.VITEST) return null;

    if (this.liveCache && Date.now() - this.liveCache.fetchedAt < WEATHER_CACHE_TTL_MS) {
      return this.liveCache.sample;
    }

    if (this.inFlightFetch) {
      return this.inFlightFetch;
    }

    this.inFlightFetch = this.performWeatherFetch().finally(() => {
      this.inFlightFetch = null;
    });
    return this.inFlightFetch;
  }

  private async performWeatherFetch(): Promise<RawWeatherSample | null> {
    try {
      const [nwsAlertsRes, nwsObsRes, nwsHourlyRes, omRes] = await Promise.allSettled([
        fetch(`https://api.weather.gov/alerts/active?zone=${NWS_NYC_ZONES}`, {
          headers: NWS_DEFAULT_HEADERS,
          signal: AbortSignal.timeout(7000),
        }),
        fetch('https://api.weather.gov/stations/KNYC/observations/latest', {
          headers: NWS_DEFAULT_HEADERS,
          signal: AbortSignal.timeout(7000),
        }),
        fetch('https://api.weather.gov/gridpoints/OKX/34,44/forecast/hourly', {
          headers: NWS_DEFAULT_HEADERS,
          signal: AbortSignal.timeout(7000),
        }),
        fetch(
          'https://api.open-meteo.com/v1/forecast?latitude=40.75&longitude=-73.98&current=temperature_2m,precipitation,snowfall,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation,snowfall,weather_code,wind_speed_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York&forecast_days=2',
          {
            headers: { 'User-Agent': 'WayFinding-NYC-Transit/2.0', Accept: 'application/json' },
            signal: AbortSignal.timeout(7000),
          }
        ),
      ]);

      const nwsAlerts: RawWeatherSample['nwsAlerts'] = [];
      let nwsSourceAvailable = false;

      if (nwsAlertsRes.status === 'fulfilled' && nwsAlertsRes.value.ok) {
        nwsSourceAvailable = true;
        const nwsJson = (await nwsAlertsRes.value.json()) as { features?: any[] };
        for (const f of nwsJson?.features || []) {
          const p = f?.properties || {};
          if (p.event) {
            nwsAlerts.push({
              id: String(f.id || p.id || Date.now()),
              event: String(p.event),
              headline: String(p.headline || p.description || '').slice(0, 220),
              severity: String(p.severity || 'Moderate'),
              onset: p.onset,
              expires: p.expires || p.ends,
            });
          }
        }
      }

      let obsTempF: number | undefined;
      let obsWindMph: number | undefined;
      let obsText: string | undefined;
      let obsStation: string | undefined;
      let obsTimestamp: string | undefined;

      if (nwsObsRes.status === 'fulfilled' && nwsObsRes.value.ok) {
        const obsJson = (await nwsObsRes.value.json()) as any;
        const props = obsJson?.properties;
        const obsAgeMs = props?.timestamp ? Date.now() - new Date(props.timestamp).getTime() : Infinity;
        if (props && obsAgeMs < 3 * 3600 * 1000) {
          nwsSourceAvailable = true;
          obsStation = 'KNYC (Central Park)';
          obsTimestamp = props.timestamp;
          if (typeof props.temperature?.value === 'number') {
            obsTempF = (props.temperature.value * 9) / 5 + 32;
          }
          if (typeof props.windSpeed?.value === 'number') {
            // NWS observation windSpeed.value is km/h -> mph
            obsWindMph = props.windSpeed.value * 0.621371;
          }
          if (typeof props.textDescription === 'string' && props.textDescription.trim()) {
            obsText = props.textDescription.trim();
          }
        }
      }

      const hourlyPoints: HourlyWeatherPoint[] = [];
      let nwsHourlyForecastMap = new Map<string, string>();
      if (nwsHourlyRes.status === 'fulfilled' && nwsHourlyRes.value.ok) {
        nwsSourceAvailable = true;
        const hJson = (await nwsHourlyRes.value.json()) as any;
        for (const p of (hJson?.properties?.periods || []).slice(0, 24)) {
          if (p?.startTime && p?.shortForecast) {
            nwsHourlyForecastMap.set(String(p.startTime).slice(0, 13), String(p.shortForecast));
          }
        }
      }

      let temperatureF: number | undefined = obsTempF;
      let windMph: number | undefined = obsWindMph;
      let precipitationInches = 0;
      let snowfallInches = 0;
      let weatherCode = 0;
      let hourlyMaxSnowInches = 0;
      let hourlyMaxPrecipInches = 0;
      let hourlyMaxWindMph = 0;
      let openMeteoAvailable = false;

      if (omRes.status === 'fulfilled' && omRes.value.ok) {
        const omJson = (await omRes.value.json()) as any;
        const c = omJson?.current;
        if (c && Number.isFinite(c.temperature_2m)) {
          openMeteoAvailable = true;
          if (temperatureF === undefined) temperatureF = Number(c.temperature_2m);
          if (windMph === undefined) windMph = Number(c.wind_speed_10m || 0);
          precipitationInches = Number(c.precipitation || 0);
          snowfallInches = Number(c.snowfall || 0);
          weatherCode = Number(c.weather_code || 0);
        }
        const h = omJson?.hourly;
        if (h && Array.isArray(h.time)) {
          const times = h.time as string[];
          for (let i = 0; i < Math.min(24, times.length); i++) {
            const ptSnow = Number(h.snowfall?.[i] || 0);
            const ptPrecip = Number(h.precipitation?.[i] || 0);
            const ptWind = Number(h.wind_speed_10m?.[i] || 0);
            const ptTemp = Number(h.temperature_2m?.[i] ?? temperatureF ?? 50);
            const ptCode = Number(h.weather_code?.[i] || 0);
            const tIso = String(times[i]);
            hourlyPoints.push({
              timeIso: tIso,
              temperatureF: ptTemp,
              windMph: ptWind,
              precipitationInches: ptPrecip,
              snowfallInches: ptSnow,
              weatherCode: ptCode,
              shortForecast: nwsHourlyForecastMap.get(tIso.slice(0, 13)),
            });
            if (i < 12) {
              hourlyMaxSnowInches = Math.max(hourlyMaxSnowInches, ptSnow);
              hourlyMaxPrecipInches = Math.max(hourlyMaxPrecipInches, ptPrecip);
              hourlyMaxWindMph = Math.max(hourlyMaxWindMph, ptWind);
            }
          }
        }
      }

      if (!openMeteoAvailable && temperatureF === undefined && nwsAlerts.length === 0) {
        return null;
      }

      const sample: RawWeatherSample = {
        temperatureF: temperatureF ?? 0,
        windMph: windMph ?? 0,
        precipitationInches,
        snowfallInches,
        weatherCode,
        conditionText: obsText || describeWmoCode(weatherCode),
        observationStation: obsStation,
        hourlyMaxSnowInches,
        hourlyMaxPrecipInches,
        hourlyMaxWindMph,
        hourlyPoints,
        nwsAlerts,
        fetchedAt: obsTimestamp || new Date().toISOString(),
        nwsSourceAvailable,
        openMeteoAvailable,
      };
      this.liveCache = { sample, fetchedAt: Date.now() };
      return sample;
    } catch {
      return null;
    }
  }

  public async getCommuteWeatherAlerts(
    commutes: SavedCommute[],
    demoModeEnabled: boolean
  ): Promise<WeatherAlertsResponse> {
    this.demoMode = demoModeEnabled;
    if (!demoModeEnabled) {
      this.syntheticAlert = null;
    }

    const alerts: WeatherAlert[] = [];

    if (demoModeEnabled && this.syntheticAlert) {
      const matched = matchAlertToCommutes(this.syntheticAlert, commutes);
      if (matched.length > 0) {
        alerts.push({
          ...this.syntheticAlert,
          affectedCommutes: matched,
        });
      }
    }

    const liveSample = await this.fetchLiveSample();
    if (liveSample) {
      const liveHazards = evaluateRealWeatherHazards(liveSample);
      for (const h of liveHazards) {
        const matched = matchAlertToCommutes(h, commutes, liveSample.hourlyPoints);
        if (matched.length > 0) {
          alerts.push({
            ...h,
            affectedCommutes: matched,
          });
        }
      }
    }

    const weatherUnavailable =
      !process.env.VITEST &&
      !liveSample &&
      !(demoModeEnabled && this.syntheticAlert);

    const isCacheExpired =
      this.liveCache !== null && Date.now() - this.liveCache.fetchedAt > WEATHER_STALE_MAX_MS;

    const currentConditions =
      demoModeEnabled && this.syntheticAlert
        ? {
            temperatureF: this.syntheticAlert.temperatureF ?? 29,
            windMph: this.syntheticAlert.windMph ?? 18,
            conditionText: 'Simulated Snowfall (Demo)',
            updatedAt: this.syntheticAlert.updatedAt,
            source: 'SYNTHETIC_DEMO' as const,
          }
        : liveSample
        ? {
            temperatureF: Math.round(liveSample.temperatureF),
            windMph: Math.round(liveSample.windMph),
            conditionText: liveSample.conditionText || describeWmoCode(liveSample.weatherCode),
            updatedAt: liveSample.fetchedAt,
            source: 'OFFICIAL_LIVE' as const,
            observationStation: liveSample.observationStation,
          }
        : weatherUnavailable || isCacheExpired
        ? {
            temperatureF: 0,
            windMph: 0,
            conditionText: 'Unavailable',
            updatedAt: new Date().toISOString(),
            source: 'STALE_UNAVAILABLE' as const,
          }
        : undefined;

    return {
      hasRelevantRisk: alerts.length > 0,
      alerts,
      currentConditions,
      ...(weatherUnavailable
        ? {
            weatherUnavailable: true,
            weatherError: 'Live NWS and Open-Meteo weather feeds are temporarily unavailable.',
          }
        : {}),
      demoModeEnabled,
    };
  }
}

export const weatherService = new WeatherService();
