import {
  SavedCommute,
  WeatherAlert,
  WeatherAlertsResponse,
  WeatherAlertType,
  WeatherCommuteMatch,
  WeatherRiskSeverity,
} from '@shared/types.js';

interface RawWeatherSample {
  temperatureF: number;
  windMph: number;
  precipitationInches: number;
  snowfallInches: number;
  weatherCode: number;
  hourlyMaxSnowInches: number;
  hourlyMaxPrecipInches: number;
  hourlyMaxWindMph: number;
  nwsAlerts: Array<{
    id: string;
    event: string;
    headline: string;
    severity: string;
  }>;
  fetchedAt: string;
}

export type UnmatchedWeatherAlert = Omit<WeatherAlert, 'affectedCommutes'>;

const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000;
const NWS_NYC_ZONES = 'NYZ072,NYZ073,NYZ074,NYZ075,NYZ176,NYZ178';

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

/**
 * Matches an active weather hazard against the user's active saved commutes.
 * Considers walking exposure, surface bus sensitivity, and outdoor/elevated subway access.
 */
export function matchAlertToCommutes(
  alert: UnmatchedWeatherAlert,
  commutes: SavedCommute[]
): WeatherCommuteMatch[] {
  const activeCommutes = commutes.filter((c) => c.isActive);
  const matches: WeatherCommuteMatch[] = [];

  for (const commute of activeCommutes) {
    const modes = commute.preferredModes && commute.preferredModes.length > 0
      ? commute.preferredModes
      : (['subway', 'walk'] as ('subway' | 'bus' | 'walk')[]);
    const walkMin = commute.lastEvaluation?.chosenRoute?.walkingMinutes ?? 8;
    const hasBus = modes.includes('bus');
    const hasWalk = modes.includes('walk') || walkMin > 0;

    let extraBuffer = 5;
    const reasons: string[] = [];

    if (alert.type === 'SNOW_ADVISORY') {
      extraBuffer = hasBus ? 12 : 10;
      if (hasWalk) reasons.push(`slick sidewalks (~${walkMin}m walk)`);
      if (hasBus) reasons.push('surface bus slowdowns');
      if (!hasBus) reasons.push('slower station access');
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

    matches.push({
      commuteId: commute.id,
      commuteLabel: commute.label,
      impactSummary: `Affects ${commute.label}: ${reasons.join(' & ')}.`,
      affectedModes: modes,
      recommendedExtraBufferMinutes: extraBuffer,
    });
  }

  return matches;
}

/**
 * Converts real NWS & Open-Meteo NYC measurements into commute-relevant hazards.
 * Returns [] during normal weather so the dashboard alert card stays hidden.
 */
export function evaluateRealWeatherHazards(sample: RawWeatherSample): UnmatchedWeatherAlert[] {
  const alerts: UnmatchedWeatherAlert[] = [];

  // 1. Official NWS Active Alerts for NYC boroughs
  for (const nws of sample.nwsAlerts) {
    const lowerEvent = nws.event.toLowerCase();
    const isRelevant =
      lowerEvent.includes('snow') ||
      lowerEvent.includes('winter') ||
      lowerEvent.includes('ice') ||
      lowerEvent.includes('blizzard') ||
      lowerEvent.includes('flood') ||
      lowerEvent.includes('wind') ||
      lowerEvent.includes('storm') ||
      lowerEvent.includes('heat') ||
      lowerEvent.includes('cold') ||
      lowerEvent.includes('freeze');
    if (!isRelevant) continue;

    let type: WeatherAlertType = 'NWS_ALERT';
    if (lowerEvent.includes('snow') || lowerEvent.includes('winter') || lowerEvent.includes('blizzard') || lowerEvent.includes('ice')) {
      type = 'SNOW_ADVISORY';
    } else if (lowerEvent.includes('flood') || lowerEvent.includes('rain') || lowerEvent.includes('storm')) {
      type = 'HEAVY_RAIN';
    } else if (lowerEvent.includes('wind')) {
      type = 'HIGH_WIND';
    } else if (lowerEvent.includes('heat')) {
      type = 'HEAT_ADVISORY';
    } else if (lowerEvent.includes('cold') || lowerEvent.includes('freeze')) {
      type = 'EXTREME_COLD';
    }

    alerts.push({
      id: `nws_${nws.id}`,
      type,
      severity: mapNwsSeverity(nws.severity),
      title: nws.event,
      headline: nws.headline || `${nws.event} active for New York City.`,
      recommendation: 'Allow extra door-to-door buffer time and check service alerts before leaving.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      ...(sample.snowfallInches > 0 ? { snowfallInches: Number(sample.snowfallInches.toFixed(1)) } : {}),
      source: 'OFFICIAL_LIVE',
      providerLabel: 'National Weather Service (NWS) Live',
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  // 2. Open-Meteo Real-Time / Near-Term Forecast Thresholds (skip duplicating if NWS already flagged same hazard)
  const hasSnow =
    sample.snowfallInches >= 0.1 ||
    sample.hourlyMaxSnowInches >= 0.2 ||
    [71, 73, 75, 77, 85, 86, 56, 57, 66, 67].includes(sample.weatherCode);

  if (hasSnow && !alerts.some((a) => a.type === 'SNOW_ADVISORY')) {
    const estInches = Math.max(sample.snowfallInches, sample.hourlyMaxSnowInches);
    alerts.push({
      id: `om_snow_${sample.fetchedAt.slice(0, 13)}`,
      type: 'SNOW_ADVISORY',
      severity: estInches >= 1 ? 'WARNING' : 'ADVISORY',
      title: 'Snow & Slippery Conditions',
      headline: `Accumulating snow or wintry mix detected (${estInches.toFixed(1)} in/hr rate).`,
      recommendation: 'Allow +10–12 min for slower walking and surface bus delays.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      snowfallInches: Number(estInches.toFixed(1)),
      source: 'OFFICIAL_LIVE',
      providerLabel: 'Open-Meteo NYC Live',
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  const hasHeavyRain =
    sample.precipitationInches >= 0.25 ||
    sample.hourlyMaxPrecipInches >= 0.3 ||
    [65, 82, 95, 96, 99].includes(sample.weatherCode);

  if (hasHeavyRain && !alerts.some((a) => a.type === 'HEAVY_RAIN')) {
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
      providerLabel: 'Open-Meteo NYC Live',
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  if (Math.max(sample.windMph, sample.hourlyMaxWindMph) >= 32 && !alerts.some((a) => a.type === 'HIGH_WIND')) {
    const peakWind = Math.round(Math.max(sample.windMph, sample.hourlyMaxWindMph));
    alerts.push({
      id: `om_wind_${sample.fetchedAt.slice(0, 13)}`,
      type: 'HIGH_WIND',
      severity: 'ADVISORY',
      title: 'High Wind Advisory',
      headline: `Gusty NYC winds up to ${peakWind} mph along exposed walks & bridges.`,
      recommendation: 'Expect brisk walking conditions and allow a few extra minutes.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: peakWind,
      source: 'OFFICIAL_LIVE',
      providerLabel: 'Open-Meteo NYC Live',
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  if (sample.temperatureF <= 18 && !alerts.some((a) => a.type === 'EXTREME_COLD')) {
    alerts.push({
      id: `om_cold_${sample.fetchedAt.slice(0, 13)}`,
      type: 'EXTREME_COLD',
      severity: 'ADVISORY',
      title: 'Extreme Cold Warning',
      headline: `NYC temperature is ${Math.round(sample.temperatureF)}°F — limit exposed wait times.`,
      recommendation: 'Time your departure closely to minimize outdoor platform or bus stop waiting.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      source: 'OFFICIAL_LIVE',
      providerLabel: 'Open-Meteo NYC Live',
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  } else if (sample.temperatureF >= 95 && !alerts.some((a) => a.type === 'HEAT_ADVISORY')) {
    alerts.push({
      id: `om_heat_${sample.fetchedAt.slice(0, 13)}`,
      type: 'HEAT_ADVISORY',
      severity: 'ADVISORY',
      title: 'Heat Advisory',
      headline: `NYC temperature is ${Math.round(sample.temperatureF)}°F — stay hydrated during walks.`,
      recommendation: 'Reduce long outdoor walking legs when air-conditioned transit is available.',
      temperatureF: Math.round(sample.temperatureF),
      windMph: Math.round(sample.windMph),
      source: 'OFFICIAL_LIVE',
      providerLabel: 'Open-Meteo NYC Live',
      isSimulated: false,
      updatedAt: sample.fetchedAt,
    });
  }

  return alerts;
}

class WeatherService {
  private liveCache: { sample: RawWeatherSample; timestamp: number } | null = null;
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

  /**
   * Triggers a strictly labeled demo-only Snow Advisory affecting saved commutes.
   * Rejects when Demo Mode is disabled.
   */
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

    if (this.liveCache && Date.now() - this.liveCache.timestamp < WEATHER_CACHE_TTL_MS) {
      return this.liveCache.sample;
    }

    const now = new Date().toISOString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);

    try {
      const [nwsRes, omRes] = await Promise.allSettled([
        fetch(`https://api.weather.gov/alerts/active?zone=${NWS_NYC_ZONES}`, {
          headers: { 'User-Agent': 'WayFinding-NYC-Transit/2.0', Accept: 'application/geo+json' },
          signal: controller.signal,
        }),
        fetch(
          'https://api.open-meteo.com/v1/forecast?latitude=40.75&longitude=-73.98&current=temperature_2m,precipitation,snowfall,weather_code,wind_speed_10m&hourly=precipitation,snowfall,wind_speed_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York&forecast_days=1',
          {
            headers: { 'User-Agent': 'WayFinding-NYC-Transit/2.0', Accept: 'application/json' },
            signal: controller.signal,
          }
        ),
      ]);
      clearTimeout(timer);

      const nwsAlerts: RawWeatherSample['nwsAlerts'] = [];
      if (nwsRes.status === 'fulfilled' && nwsRes.value.ok) {
        const nwsJson = (await nwsRes.value.json()) as { features?: any[] };
        for (const f of nwsJson?.features || []) {
          const p = f?.properties || {};
          if (p.event) {
            nwsAlerts.push({
              id: String(f.id || p.id || Date.now()),
              event: String(p.event),
              headline: String(p.headline || p.description || '').slice(0, 220),
              severity: String(p.severity || 'Moderate'),
            });
          }
        }
      }

      let temperatureF = 50;
      let windMph = 8;
      let precipitationInches = 0;
      let snowfallInches = 0;
      let weatherCode = 0;
      let hourlyMaxSnowInches = 0;
      let hourlyMaxPrecipInches = 0;
      let hourlyMaxWindMph = 0;
      let hasOpenMeteo = false;

      if (omRes.status === 'fulfilled' && omRes.value.ok) {
        const omJson = (await omRes.value.json()) as any;
        const c = omJson?.current;
        if (c && Number.isFinite(c.temperature_2m)) {
          hasOpenMeteo = true;
          temperatureF = Number(c.temperature_2m);
          windMph = Number(c.wind_speed_10m || 0);
          precipitationInches = Number(c.precipitation || 0);
          snowfallInches = Number(c.snowfall || 0);
          weatherCode = Number(c.weather_code || 0);
        }
        const h = omJson?.hourly;
        if (h && Array.isArray(h.snowfall)) {
          const nextHours = h.snowfall.slice(0, 12).map(Number).filter(Number.isFinite);
          hourlyMaxSnowInches = nextHours.length > 0 ? Math.max(...nextHours) : 0;
        }
        if (h && Array.isArray(h.precipitation)) {
          const nextPrecip = h.precipitation.slice(0, 12).map(Number).filter(Number.isFinite);
          hourlyMaxPrecipInches = nextPrecip.length > 0 ? Math.max(...nextPrecip) : 0;
        }
        if (h && Array.isArray(h.wind_speed_10m)) {
          const nextWind = h.wind_speed_10m.slice(0, 12).map(Number).filter(Number.isFinite);
          hourlyMaxWindMph = nextWind.length > 0 ? Math.max(...nextWind) : 0;
        }
      }

      if (!hasOpenMeteo && nwsAlerts.length === 0) {
        return null;
      }

      const sample: RawWeatherSample = {
        temperatureF,
        windMph,
        precipitationInches,
        snowfallInches,
        weatherCode,
        hourlyMaxSnowInches,
        hourlyMaxPrecipInches,
        hourlyMaxWindMph,
        nwsAlerts,
        fetchedAt: now,
      };
      this.liveCache = { sample, timestamp: Date.now() };
      return sample;
    } catch {
      clearTimeout(timer);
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

    // Include synthetic demo alert ONLY when Demo Mode is enabled and simulation was triggered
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
        const matched = matchAlertToCommutes(h, commutes);
        if (matched.length > 0) {
          alerts.push({
            ...h,
            affectedCommutes: matched,
          });
        }
      }
    }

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
            conditionText: describeWmoCode(liveSample.weatherCode),
            updatedAt: liveSample.fetchedAt,
            source: 'OFFICIAL_LIVE' as const,
          }
        : undefined;

    return {
      hasRelevantRisk: alerts.length > 0,
      alerts,
      currentConditions,
      demoModeEnabled,
    };
  }
}

export const weatherService = new WeatherService();
