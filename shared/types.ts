import type { PlaceCategory } from './placeCategories.js';

/**
 * Domain types for Way Finding — NYC Public Transit Companion
 */

export type DataSourceType = 
  | 'OFFICIAL_LIVE' 
  | 'SCHEDULED' 
  | 'CALCULATED_ESTIMATE' 
  | 'STALE_UNAVAILABLE' 
  | 'UNVERIFIED_RIDER_REPORT';

export type CommuteStatus = 
  | 'ON_TRACK' 
  | 'DELAY_RISK' 
  | 'DISRUPTED' 
  | 'NO_DATA';

export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday, 1 = Monday, ..., 6 = Saturday

export interface ScheduleRule {
  isRecurring: boolean;
  daysOfWeek: DayOfWeek[]; // e.g. [1, 2, 3, 4, 5] for Mon-Fri
  oneTimeDate?: string;     // YYYY-MM-DD in America/New_York
  targetArrivalTime: string; // HH:mm format (24h or local) e.g. "09:00"
  safetyBufferMinutes: number; // e.g. 15
}

export interface SavedPlace {
  id: string;
  name: string; // "Home", "Work", "College", "Gym", "Mom's House"
  address?: string;
  neighborhood?: string;
  borough?: string;
  stationId?: string;
  latitude: number;
  longitude: number;
  type?: PlaceCategory | 'custom' | 'station' | 'bus_stop';
  icon?: string;
}

export interface BusStop {
  id: string;
  name: string;
  busLines: string[];
  borough: 'Manhattan' | 'Brooklyn' | 'Queens' | 'Bronx' | 'Staten Island';
  latitude: number;
  longitude: number;
  connectedSubwayStationId?: string;
}

export type SubwayPredictionStatusLabel = 'Live MTA' | 'Scheduled' | 'Data Delayed' | 'Unavailable';

export type TransitOperationStatus =
  | 'ON_TRACK'
  | 'DELAYED'
  | 'SERVICE_CHANGE'
  | 'SUSPENDED'
  | 'UNKNOWN';

export interface BusLine {
  id: string; // e.g. "M15-SBS", "B44-SBS", "M34-SBS", "Q32"
  name: string; // "M15 Select Bus Service (1st & 2nd Aves)"
  borough: 'Manhattan' | 'Brooklyn' | 'Queens' | 'Bronx' | 'Staten Island' | 'Citywide';
  serviceType: 'SBS' | 'LOCAL' | 'EXPRESS';
  color: string;
  textColor: string;
  status: 'Good Service' | 'Delays' | 'Service Change' | 'Planned Work' | 'Detour' | 'Suspended' | 'Unavailable';
  statusDescription?: string;
  headwayMinutes: number;
  stops: Array<{ id: string; name: string; latitude: number; longitude: number }>;
  lastUpdated: string;
  dataSource?: DataSourceType;
  activeVehiclesCount?: number;
}

export interface BusArrivalPrediction {
  lineId: string;
  stopId: string;
  stopName: string;
  directionId?: number;
  headsign?: string;
  expectedArrivalTime: string;
  minutesAway: number;
  vehicleId?: string;
  tripId: string;
  distanceMeters?: number;
  acceptingPassengers: boolean;
  source: DataSourceType;
  statusLabel: SubwayPredictionStatusLabel;
  feedTimestamp?: string;
  isStale?: boolean;
}

export interface BusVehiclePosition {
  vehicleId: string;
  lineId: string;
  tripId?: string;
  directionId?: number;
  stopId?: string;
  currentStatus?: 'INCOMING_AT' | 'STOPPED_AT' | 'IN_TRANSIT_TO';
  latitude: number;
  longitude: number;
  bearing?: number;
  timestamp: string;
  acceptingPassengers: boolean;
  isStale: boolean;
}

export interface SavedCommute {
  id: string;
  userId: string;
  label: string; // "Work", "Clinic", "Columbia Campus"
  origin: SavedPlace;
  destination: SavedPlace;
  schedule: ScheduleRule;
  preferredModes: ('subway' | 'bus' | 'walk')[];
  notificationsEnabled: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  
  // Last calculated evaluation
  lastEvaluation?: CommuteEvaluation;
}

export type WalkDataSource =
  | 'OSM_PEDESTRIAN_LIVE'
  | 'OSRM_FOOT_LIVE'
  | 'APPROXIMATE_GRID';

export interface StationEntrance {
  lat: number;
  lon: number;
  type: string; // e.g. 'Stair', 'Elevator', 'Escalator', 'Ramp'
  entry: boolean;
  exit: boolean;
}

export interface Station {
  id: string;             // e.g. "127" (Times Sq - 42 St)
  gtfsStopId: string;     // e.g. "127"
  complexId?: string;     // MTA station complex ID
  name: string;           // "Times Sq - 42 St"
  lines: string[];        // ["1", "2", "3", "7", "N", "Q", "R", "W", "S", "A", "C", "E"]
  platformLines?: string[]; // Lines stopping directly at this gtfsStopId platform
  borough: 'Manhattan' | 'Brooklyn' | 'Queens' | 'Bronx' | 'Staten Island';
  latitude: number;
  longitude: number;
  isTransferPoint: boolean;
  accessible: boolean;
  northLabel?: string;
  southLabel?: string;
  entrances?: StationEntrance[];
}

export interface TransitLine {
  id: string;             // "1", "A", "7", "L", etc.
  name: string;           // "1 Broadway - 7 Avenue Local"
  color: string;          // Hex color e.g. "#EE352E"
  textColor: string;      // "#FFFFFF" or "#000000"
  division: 'IRT' | 'BMT' | 'IND' | 'SIR';
  status: 'Good Service' | 'Delays' | 'Service Change' | 'Planned Work' | 'Suspended' | 'Unknown';
  statusDescription?: string;
  lastUpdated: string;
  feedTimestamp?: string;
  dataSource?: DataSourceType;
}

export interface WalkInstruction {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  streetName?: string;
  maneuverType?: string;
  pathCoordinates?: Array<[number, number]>; // Optional step-level geometry from live pedestrian router
}

export interface LegStep {
  type: 'WALK' | 'SUBWAY' | 'BUS' | 'TRANSFER';
  lineId?: string;
  lineColor?: string;
  lineTextColor?: string;
  fromStationName: string;
  fromStationId?: string;
  toStationName: string;
  toStationId?: string;
  departureTime: string; // ISO or local HH:mm
  arrivalTime: string;   // ISO or local HH:mm
  durationMinutes: number;
  waitMinutes?: number;
  stationAccessMinutes?: number;
  distanceMeters?: number;
  stopCount?: number;
  stops?: string[]; // intermediate stop names
  fromCoordinates?: [number, number]; // [lat, lon]
  toCoordinates?: [number, number];   // [lat, lon]
  pathCoordinates?: Array<[number, number]>; // [[lat, lon], ...]
  walkInstructions?: WalkInstruction[];
  walkSource?: WalkDataSource;
  walkUnavailableReason?: string;
  isOutdoorTransfer?: boolean;
  headsign?: string;
  entranceLabel?: string;
  accessible?: boolean;
  disrupted?: boolean;
  disruptionReason?: string;
  vehicleId?: string;
  feedTimestamp?: string;
  statusLabel?: SubwayPredictionStatusLabel;
  source: DataSourceType;
}

export interface RideshareEstimate {
  provider: 'Uber' | 'Lyft';
  serviceName: string; // e.g. "UberX", "Lyft Standard"
  estimatedDurationMinutes: number;
  departureTime: string;
  arrivalTime: string;
  estimatedPriceMin: number;
  estimatedPriceMax: number;
  currency: string;
  deepLink: string;
  timeSavingsMinutes?: number;
}

export interface RideshareComparison {
  uber: RideshareEstimate;
  lyft: RideshareEstimate;
  recommendedWhenDelayed: boolean;
  drivingDistanceMiles: number;
}

export type RouteCategory =
  | 'FASTEST'
  | 'LEAST_WALKING'
  | 'FEWEST_TRANSFERS'
  | 'DISRUPTION_ALTERNATIVE'
  | 'ACCESSIBLE'
  | 'BUS_OPTION';

export interface RouteOption {
  id: string;
  summary: string; // "1 Train direct" or "L -> 4/5 with 1 transfer"
  category?: RouteCategory;
  categoryLabel?: string;
  legs: LegStep[];
  departureTime: string;      // Recommended leave-by time (HH:mm)
  arrivalTime: string;        // Destination arrival time (HH:mm)
  totalDurationMinutes: number;
  walkingMinutes: number;
  walkingDistanceMeters?: number;
  initialWalkMinutes?: number;
  initialWalkDistanceMeters?: number;
  stationAccessMinutes?: number;
  waitingMinutes?: number;
  transitMinutes?: number;
  transferMinutes?: number;
  finalWalkMinutes?: number;
  transferCount: number;
  minutesDifferenceFromDeadline: number; // Negative = early (buffer), positive = late
  isRecommended: boolean;
  recommendationReason: string; // Plain English explanation
  status: CommuteStatus;
  accessible?: boolean;
  boardingStationId?: string;
  boardingStationName?: string;
  exitStationId?: string;
  exitStationName?: string;
  walkSource?: WalkDataSource;
  scheduleSourceNote?: string;
  dataSource: DataSourceType;
  statusLabel?: SubwayPredictionStatusLabel;
  transitOperationStatus?: TransitOperationStatus;
  freshnessTimestamp: string;
  activeAlerts: ServiceAlert[];
  rideshare?: RideshareComparison;
}

export interface NearbyTransitCandidate {
  id: string;
  name: string;
  mode: 'SUBWAY' | 'BUS';
  lines: string[];
  borough: string;
  latitude: number;
  longitude: number;
  entrance?: StationEntrance;
  walkDistanceMeters: number;
  walkDurationMinutes: number;
  walkSource: WalkDataSource;
  accessible: boolean;
  recommended?: boolean;
  estimatedTotalTripMinutes?: number;
}

export interface TripPlanDetailedResponse {
  routes: RouteOption[];
  originResolved: {
    name: string;
    address?: string;
    latitude: number;
    longitude: number;
    stationId?: string;
  };
  destinationResolved: {
    name: string;
    address?: string;
    latitude: number;
    longitude: number;
    stationId?: string;
  };
  nearbyOriginStations: NearbyTransitCandidate[];
  nearbyOriginBusStops: NearbyTransitCandidate[];
  nearbyDestStations: NearbyTransitCandidate[];
  nearbyDestBusStops: NearbyTransitCandidate[];
  routingProvider: string;
  walkProvider: WalkDataSource;
}

export interface TripRequest {
  originStationId?: string;
  originCoordinates?: { latitude: number; longitude: number };
  originName: string;
  destinationStationId?: string;
  destinationCoordinates?: { latitude: number; longitude: number };
  destinationName: string;
  preferredOriginStationId?: string;
  preferredDestinationStationId?: string;
  accessibleOnly?: boolean;
  targetArrivalTime?: string; // HH:mm or ISO
  departureTime?: string;     // HH:mm or ISO
  targetDate?: string;        // YYYY-MM-DD
  safetyBufferMinutes?: number;
  mode: 'arrive_by' | 'leave_now';
  preferredModes?: ('subway' | 'bus' | 'walk')[];
}

export interface PlaceSearchResult {
  id: string;
  providerPlaceId?: string;
  name: string;
  address?: string;
  neighborhood?: string;
  categoryLabel?: string;
  suggestedPlaceType?: PlaceCategory;
  type: 'saved_place' | 'address' | 'landmark' | 'station' | 'bus_stop';
  borough: string;
  latitude: number;
  longitude: number;
  lines?: string[];
  stationId?: string;
  distanceFromFocusMeters?: number;
  confidence?: number;
  matchScore: number;
}

export interface PlaceSearchResponse {
  results: PlaceSearchResult[];
  providerError?: string;
}

export interface ServiceAlert {
  id: string;
  source: 'MTA_GTFS_RT' | 'SCHEDULED_WORK' | 'COMMUNITY_REPORT' | 'SYNTHETIC_DEMO';
  mode?: 'SUBWAY' | 'BUS' | 'ALL';
  isSimulated?: boolean;
  affectedLines: string[];
  affectedStationIds: string[];
  headerText: string;
  descriptionText: string;
  cause: string; // e.g. "Signal malfunction", "Track inspection", "Reason not confirmed"
  effect: string; // "SIGNIFICANT_DELAYS", "DETOUR", "NO_SERVICE"
  activePeriod: {
    start: string;
    end?: string;
  };
  lastUpdated: string;
}

export interface FeedStatus {
  feedName: string; // "subway_1234567", "subway_ace", "alerts", etc.
  status: 'ONLINE' | 'DEGRADED' | 'OFFLINE';
  lastSuccessTimestamp: string;
  feedTimestamp?: string;
  ageSeconds?: number;
  lastError?: string;
  itemCount: number;
  isStale: boolean; // true if older than threshold (e.g. 90s)
}

export interface CommuteLiveStatusSummary {
  transitStatus: TransitOperationStatus;
  transitStatusLabel: 'On Track' | 'Delayed' | 'Service Change' | 'Suspended' | 'Unknown';
  transitReason?: string;
  usesSubway: boolean;
  usesBus: boolean;
  nextSubway?: {
    lineId: string;
    stationId: string;
    stationName: string;
    minutesAway: number | null;
    expectedArrivalTime?: string;
    directionLabel?: string;
    statusLabel: SubwayPredictionStatusLabel;
    source: DataSourceType;
    feedTimestamp?: string;
  };
  nextBus?: {
    lineId: string;
    stopId: string;
    stopName: string;
    minutesAway: number | null;
    expectedArrivalTime?: string;
    vehicleId?: string;
    statusLabel: SubwayPredictionStatusLabel;
    source: DataSourceType;
    feedTimestamp?: string;
  };
  weatherStatus: {
    summary: string;
    hasAdvisory: boolean;
    advisoryTitle?: string;
    severity?: WeatherRiskSeverity;
    source: 'OFFICIAL_LIVE' | 'SYNTHETIC_DEMO' | 'STALE_UNAVAILABLE';
    isSimulated?: boolean;
    updatedAt?: string;
  };
  lastUpdated: string;
}

export interface CommuteEvaluation {
  commuteId: string;
  evaluatedAt: string;
  nextScheduledDate: string; // YYYY-MM-DD
  targetArrivalTime: string; // e.g. "09:00"
  recommendedLeaveTime: string; // e.g. "08:15"
  estimatedArrivalTime: string; // e.g. "08:48"
  deadlineDeltaMinutes: number; // e.g. -12 (12 min early)
  status: CommuteStatus;
  statusMessage: string;
  chosenRoute?: RouteOption;
  alternativeRoute?: RouteOption; // Side-by-side alternative if disrupted
  activeAlerts: ServiceAlert[];
  isMaterialChange: boolean; // whether reevaluation caused a notification
  dataSource: DataSourceType;
  liveSummary?: CommuteLiveStatusSummary;
}

export interface NotificationLog {
  id: string;
  userId: string;
  commuteId: string;
  commuteLabel: string;
  title: string;
  body: string;
  sentAt: string;
  type: 'SCHEDULED_REMINDER' | 'DISRUPTION_ALERT' | 'RESOLVED_ALERT' | 'WEATHER_ALERT' | 'LEAVE_BY_CHANGE';
  currentRouteETA: string;
  alternativeRouteETA?: string;
  disruptionReason?: string;
  read: boolean;
  actionUrl?: string;
}

export interface PushSubscriptionRecord {
  userId: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  createdAt: string;
}

export interface StationSearchResult {
  id: string;
  name: string;
  lines: string[];
  borough: string;
  matchScore: number;
}

export type WeatherRiskSeverity = 'ADVISORY' | 'WATCH' | 'WARNING';

export type WeatherAlertType =
  | 'SNOW_ADVISORY'
  | 'ICE_ADVISORY'
  | 'HEAVY_RAIN'
  | 'FLOODING'
  | 'THUNDERSTORM'
  | 'HIGH_WIND'
  | 'EXTREME_COLD'
  | 'HEAT_ADVISORY'
  | 'NWS_ALERT';

export interface WeatherCommuteMatch {
  commuteId: string;
  commuteLabel: string;
  impactSummary: string;
  affectedModes: ('subway' | 'bus' | 'walk')[];
  recommendedExtraBufferMinutes: number;
  commuteWindow?: string;
}

export interface WeatherAlert {
  id: string;
  type: WeatherAlertType;
  severity: WeatherRiskSeverity;
  title: string;
  headline: string;
  recommendation: string;
  temperatureF?: number;
  windMph?: number;
  snowfallInches?: number;
  source: 'OFFICIAL_LIVE' | 'SYNTHETIC_DEMO';
  providerLabel: string;
  sourceUrl?: string;
  observationStation?: string;
  isSimulated: boolean;
  updatedAt: string;
  affectedCommutes: WeatherCommuteMatch[];
}

export interface WeatherAlertsResponse {
  hasRelevantRisk: boolean;
  alerts: WeatherAlert[];
  currentConditions?: {
    temperatureF: number;
    windMph: number;
    conditionText: string;
    updatedAt: string;
    source: 'OFFICIAL_LIVE' | 'SYNTHETIC_DEMO' | 'STALE_UNAVAILABLE';
    observationStation?: string;
  };
  weatherUnavailable?: boolean;
  weatherError?: string;
  demoModeEnabled: boolean;
}
