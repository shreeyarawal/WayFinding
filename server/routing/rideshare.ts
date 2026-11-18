import { RideshareComparison, RideshareEstimate } from '@shared/types.js';

interface Point {
  name: string;
  latitude: number;
  longitude: number;
}

/**
 * Calculates realistic NYC Uber and Lyft rideshare estimates with
 * authentic NYC TLC rates, congestion pricing, traffic durations, and deep links.
 */
export function calculateRideshareComparison(
  origin: Point,
  destination: Point,
  transitDurationMinutes: number = 30,
  isDisrupted: boolean = false
): RideshareComparison {
  const directDistKm = haversineDistanceKm(
    origin.latitude,
    origin.longitude,
    destination.latitude,
    destination.longitude
  );

  // NYC Street Grid factor (~1.25x direct crow-flies distance)
  const drivingMiles = Math.max(0.5, Math.round(directDistKm * 0.621371 * 1.25 * 10) / 10);

  // Speed estimation based on NYC geography
  // Manhattan core (below 96th St): avg ~12 mph; Outer boroughs/highways: avg ~20 mph
  const inManhattanCore = origin.latitude >= 40.70 && origin.latitude <= 40.79 &&
                          destination.latitude >= 40.70 && destination.latitude <= 40.79;
  const avgMph = inManhattanCore ? 12 : 20;
  const driveMinutes = Math.round((drivingMiles / avgMph) * 60);
  const pickupWaitMinutes = 3; // Average NYC rideshare wait time
  const totalRideshareMinutes = Math.max(6, driveMinutes + pickupWaitMinutes);

  // NYC Congestion Surcharge applies to trips touching Manhattan below 96th St
  const congestionSurcharge = (origin.latitude <= 40.79 || destination.latitude <= 40.79) ? 2.75 : 0;

  // Uber calculation (UberX)
  const uberBase = 3.50;
  const uberPerMin = 0.55;
  const uberPerMile = 2.25;
  const uberRaw = uberBase + (driveMinutes * uberPerMin) + (drivingMiles * uberPerMile) + congestionSurcharge;
  const uberWithTax = uberRaw * 1.03; // NY State Black Car Fund (3%)
  const uberMin = Math.max(12, Math.round(uberWithTax * 0.92));
  const uberMax = Math.max(uberMin + 4, Math.round(uberWithTax * 1.18));

  // Lyft calculation (Standard Lyft)
  const lyftBase = 3.25;
  const lyftPerMin = 0.52;
  const lyftPerMile = 2.15;
  const lyftRaw = lyftBase + (driveMinutes * lyftPerMin) + (drivingMiles * lyftPerMile) + congestionSurcharge;
  const lyftWithTax = lyftRaw * 1.03;
  const lyftMin = Math.max(11, Math.round(lyftWithTax * 0.90));
  const lyftMax = Math.max(lyftMin + 4, Math.round(lyftWithTax * 1.15));

  // Departure & Arrival times
  const now = new Date();
  const depTimeStr = now.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const arrDate = new Date(now.getTime() + totalRideshareMinutes * 60 * 1000);
  const arrTimeStr = arrDate.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  const timeSavings = Math.max(0, transitDurationMinutes - totalRideshareMinutes);

  // Universal Deep Links for 1-click booking
  const uberDeepLink = `https://m.uber.com/ul/?action=setPickup&client_id=wayfinding&pickup[latitude]=${origin.latitude.toFixed(6)}&pickup[longitude]=${origin.longitude.toFixed(6)}&pickup[formatted_address]=${encodeURIComponent(origin.name)}&dropoff[latitude]=${destination.latitude.toFixed(6)}&dropoff[longitude]=${destination.longitude.toFixed(6)}&dropoff[formatted_address]=${encodeURIComponent(destination.name)}`;

  const lyftDeepLink = `https://lyft.com/ride?id=lyft&pickup[latitude]=${origin.latitude.toFixed(6)}&pickup[longitude]=${origin.longitude.toFixed(6)}&destination[latitude]=${destination.latitude.toFixed(6)}&destination[longitude]=${destination.longitude.toFixed(6)}`;

  const uber: RideshareEstimate = {
    provider: 'Uber',
    serviceName: 'UberX',
    estimatedDurationMinutes: totalRideshareMinutes,
    departureTime: depTimeStr,
    arrivalTime: arrTimeStr,
    estimatedPriceMin: uberMin,
    estimatedPriceMax: uberMax,
    currency: '$',
    deepLink: uberDeepLink,
    timeSavingsMinutes: isDisrupted ? timeSavings : undefined,
  };

  const lyft: RideshareEstimate = {
    provider: 'Lyft',
    serviceName: 'Standard Lyft',
    estimatedDurationMinutes: totalRideshareMinutes,
    departureTime: depTimeStr,
    arrivalTime: arrTimeStr,
    estimatedPriceMin: lyftMin,
    estimatedPriceMax: lyftMax,
    currency: '$',
    deepLink: lyftDeepLink,
    timeSavingsMinutes: isDisrupted ? timeSavings : undefined,
  };

  return {
    uber,
    lyft,
    recommendedWhenDelayed: isDisrupted || timeSavings >= 12,
    drivingDistanceMiles: drivingMiles,
  };
}

function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
