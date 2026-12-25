import React, { useState, useEffect } from 'react';
import { 
  SavedCommute, 
  RouteOption, 
  ServiceAlert, 
  TransitLine, 
  FeedStatus, 
  NotificationLog, 
  Station,
  SavedPlace,
  BusLine,
  TripPlanDetailedResponse,
  WeatherAlertsResponse
} from '@shared/types.js';
import { api } from './lib/api.js';
import { Navigation, NavTab } from './components/Navigation.js';
import { DashboardView } from './features/dashboard/DashboardView.js';
import { TripPlannerView, ReplanParams } from './features/trip-planner/TripPlannerView.js';
import { LiveTransitView } from './features/live-transit/LiveTransitView.js';
import { CommutesView } from './features/saved-commutes/CommutesView.js';
import { SettingsView } from './features/settings/SettingsView.js';
import { NotificationDetailModal } from './features/notifications/NotificationDetailModal.js';

export function App() {
  const [currentTab, setCurrentTab] = useState<NavTab>('home');
  const [isLoading, setIsLoading] = useState(true);

  // Core Data
  const [nextCommute, setNextCommute] = useState<SavedCommute | null>(null);
  const [savedCommutes, setSavedCommutes] = useState<SavedCommute[]>([]);
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [transitLines, setTransitLines] = useState<TransitLine[]>([]);
  const [busLines, setBusLines] = useState<BusLine[]>([]);
  const [alerts, setAlerts] = useState<ServiceAlert[]>([]);
  const [feedStatuses, setFeedStatuses] = useState<FeedStatus[]>([]);
  const [notifications, setNotifications] = useState<NotificationLog[]>([]);
  const [settings, setSettings] = useState<any>(null);
  const [weatherAlerts, setWeatherAlerts] = useState<WeatherAlertsResponse | null>(null);

  // Active Trip Planner State (when viewing routes or planning new trip)
  const [activeTripDetails, setActiveTripDetails] = useState<TripPlanDetailedResponse | null>(null);
  const [activeTripRequest, setActiveTripRequest] = useState<ReplanParams | null>(null);
  const [tripError, setTripError] = useState<string | null>(null);

  // Notification Modal State
  const [isNotificationModalOpen, setIsNotificationModalOpen] = useState(false);

  // Load initial data + visibility-aware 45s live transit & weather polling
  useEffect(() => {
    loadAllData();

    const pollIntervalMs = 45_000;
    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        loadAllData({ silent: true });
      }
    }, pollIntervalMs);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        loadAllData({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const loadAllData = async (options?: { silent?: boolean }) => {
    if (!options?.silent) {
      setIsLoading(true);
    }
    try {
      const [
        next,
        allCommutes,
        allStations,
        lines,
        activeAlerts,
        feeds,
        notifs,
        userSettings,
        places,
        buses,
        weather,
      ] = await Promise.all([
        api.getNextCommute(),
        api.getCommutes(),
        api.getAllStations(),
        api.getTransitLines(),
        api.getAlerts(),
        api.getFeedStatus(),
        api.getNotifications(),
        api.getSettings(),
        api.getSavedPlaces(),
        api.getBusLines(),
        api.getWeatherAlerts().catch(() => null),
      ]);

      setNextCommute(next);
      setSavedCommutes(allCommutes);
      setStations(allStations);
      setTransitLines(lines);
      setAlerts(activeAlerts);
      setFeedStatuses(feeds);
      setNotifications(notifs);
      setSettings(userSettings);
      setSavedPlaces(places);
      setBusLines(buses);
      setWeatherAlerts(weather);
    } catch (err) {
      console.error('Failed to load initial data:', err);
    } finally {
      if (!options?.silent) {
        setIsLoading(false);
      }
    }
  };

  // Plan a trip handler (supports initial plan + interactive station/mode re-planning)
  const handlePlanTrip = async (payload: ReplanParams) => {
    setIsLoading(true);
    setTripError(null);
    try {
      const detailed = await api.planTripDetailed(payload);
      setActiveTripDetails(detailed);
      setActiveTripRequest(payload);
    } catch (err: any) {
      setTripError(err.message || 'Could not calculate routes for this query.');
    } finally {
      setIsLoading(false);
    }
  };

  // View route details for a commute
  const handleViewCommuteRoute = async (commute: SavedCommute) => {
    const req: ReplanParams = {
      originStationId: commute.origin.stationId,
      originName: commute.origin.name,
      originCoordinates:
        commute.origin.latitude && commute.origin.longitude
          ? { latitude: commute.origin.latitude, longitude: commute.origin.longitude }
          : undefined,
      destinationStationId: commute.destination.stationId,
      destinationName: commute.destination.name,
      destinationCoordinates:
        commute.destination.latitude && commute.destination.longitude
          ? { latitude: commute.destination.latitude, longitude: commute.destination.longitude }
          : undefined,
      targetArrivalTime: commute.schedule.targetArrivalTime,
      safetyBufferMinutes: commute.schedule.safetyBufferMinutes,
      mode: 'arrive_by',
      preferredModes: commute.preferredModes,
    };
    await handlePlanTrip(req);
  };

  // Commute actions
  const handleSaveCommute = async (commutePayload: Partial<SavedCommute>) => {
    if (commutePayload.id) {
      await api.updateCommute(commutePayload.id, commutePayload);
    } else {
      await api.createCommute(commutePayload);
    }
    await loadAllData();
  };

  const handleDeleteCommute = async (id: string) => {
    await api.deleteCommute(id);
    await loadAllData();
  };

  const handleToggleCommute = async (id: string) => {
    await api.toggleCommute(id);
    await loadAllData();
  };

  // Place actions (Home, Work, School, Gym, Airport, Hospital, Shopping, Other)
  const handleSavePlace = async (placePayload: Partial<SavedPlace>) => {
    if (placePayload.id) {
      await api.updateSavedPlace(placePayload.id, placePayload);
    } else {
      await api.createSavedPlace(placePayload);
    }
    await loadAllData();
  };

  const handleDeletePlace = async (id: string) => {
    await api.deleteSavedPlace(id);
    await loadAllData();
  };

  // Simulation handlers
  const handleTriggerDisruptionTest = async () => {
    await api.simulateDisruption({
      lineId: '1',
      reason: 'Track maintenance inspection at 96 St',
      delayMinutes: 18,
    });
    await loadAllData();
    setIsNotificationModalOpen(true);
  };

  const handleResolveDisruptions = async () => {
    await api.simulateResolve();
    await loadAllData();
  };

  const handleTriggerWeatherSimulation = async () => {
    const res = await api.simulateSnowAdvisory();
    setWeatherAlerts(res.weather);
    await loadAllData();
  };

  const handleMarkNotificationRead = async (id: string) => {
    await api.markNotificationRead(id);
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
  };

  const unreadCount = notifications.filter(n => !n.read).length;

  return (
    <div className="min-h-screen bg-background text-text-primary flex flex-col font-sans">
      <Navigation
        currentTab={currentTab}
        onTabChange={(tab) => {
          setActiveTripDetails(null);
          setActiveTripRequest(null);
          setTripError(null);
          setCurrentTab(tab);
        }}
        unreadNotificationsCount={unreadCount}
        onOpenNotifications={() => setIsNotificationModalOpen(true)}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        {tripError && (
          <div className="mb-4 p-3 rounded-card bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between gap-2">
            <span>{tripError}</span>
            <button
              type="button"
              onClick={() => setTripError(null)}
              className="font-bold text-red-700 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* If user is viewing Trip Results, show TripPlannerView */}
        {activeTripDetails && activeTripRequest ? (
          <TripPlannerView
            tripDetails={activeTripDetails}
            savedPlaces={savedPlaces}
            initialRequest={activeTripRequest}
            isLoading={isLoading}
            onReplan={handlePlanTrip}
            onBack={() => {
              setActiveTripDetails(null);
              setActiveTripRequest(null);
            }}
            onSaveAsCommute={(_route) => {
              setCurrentTab('commutes');
              setActiveTripDetails(null);
              setActiveTripRequest(null);
            }}
          />
        ) : (
          <>
            {currentTab === 'home' && (
              <DashboardView
                nextCommute={nextCommute}
                savedCommutes={savedCommutes}
                savedPlaces={savedPlaces}
                activeAlerts={alerts}
                weatherAlerts={weatherAlerts}
                demoModeEnabled={Boolean(settings?.demoMode)}
                isLoading={isLoading}
                onPlanTrip={handlePlanTrip}
                onViewRoute={handleViewCommuteRoute}
                onEditCommute={handleViewCommuteRoute}
                onToggleCommute={handleToggleCommute}
                onNewCommuteClick={() => setCurrentTab('commutes')}
                onRefresh={loadAllData}
              />
            )}

            {currentTab === 'map' && (
              <LiveTransitView
                stations={stations}
                transitLines={transitLines}
                busLines={busLines}
                alerts={alerts}
                feedStatuses={feedStatuses}
                onRefresh={loadAllData}
              />
            )}

            {currentTab === 'commutes' && (
              <CommutesView
                commutes={savedCommutes}
                savedPlaces={savedPlaces}
                onSaveCommute={handleSaveCommute}
                onDeleteCommute={handleDeleteCommute}
                onToggleCommute={handleToggleCommute}
              />
            )}

            {currentTab === 'settings' && (
              <SettingsView
                settings={settings}
                savedPlaces={savedPlaces}
                onSavePlace={handleSavePlace}
                onDeletePlace={handleDeletePlace}
                onUpdateSettings={async (updates) => {
                  const updated = await api.updateSettings(updates);
                  setSettings(updated);
                  if (updates.demoMode === false) {
                    const refreshedWeather = await api.getWeatherAlerts().catch(() => null);
                    setWeatherAlerts(refreshedWeather);
                  }
                  await loadAllData();
                }}
                onTriggerDisruptionTest={handleTriggerDisruptionTest}
                onTriggerWeatherSimulation={handleTriggerWeatherSimulation}
                onResolveDisruptions={handleResolveDisruptions}
              />
            )}
          </>
        )}
      </main>

      {/* Notification & Disruption Modal */}
      <NotificationDetailModal
        notifications={notifications}
        isOpen={isNotificationModalOpen}
        onClose={() => setIsNotificationModalOpen(false)}
        onMarkRead={handleMarkNotificationRead}
        onSelectAlternative={(commuteId) => {
          const commute = savedCommutes.find(c => c.id === commuteId);
          if (commute) {
            handleViewCommuteRoute(commute);
          }
        }}
      />
    </div>
  );
}
