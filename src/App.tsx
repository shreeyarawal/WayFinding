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
  BusLine
} from '@shared/types.js';
import { api } from './lib/api.js';
import { Navigation, NavTab } from './components/Navigation.js';
import { DashboardView } from './features/dashboard/DashboardView.js';
import { TripPlannerView } from './features/trip-planner/TripPlannerView.js';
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

  // Active Trip Planner State (when viewing routes or planning new trip)
  const [activeTripRoutes, setActiveTripRoutes] = useState<RouteOption[] | null>(null);
  const [activeTripOrigin, setActiveTripOrigin] = useState('');
  const [activeTripDestination, setActiveTripDestination] = useState('');
  const [activeTripTargetTime, setActiveTripTargetTime] = useState<string | undefined>();

  // Notification Modal State
  const [isNotificationModalOpen, setIsNotificationModalOpen] = useState(false);

  // Load initial data
  useEffect(() => {
    loadAllData();
  }, []);

  const loadAllData = async () => {
    setIsLoading(true);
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
    } catch (err) {
      console.error('Failed to load initial data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  // Plan a trip handler
  const handlePlanTrip = async (payload: {
    originName: string;
    originStationId?: string;
    originCoordinates?: { latitude: number; longitude: number };
    destinationName: string;
    destinationStationId?: string;
    destinationCoordinates?: { latitude: number; longitude: number };
    targetArrivalTime: string;
    mode: 'arrive_by' | 'leave_now';
    safetyBufferMinutes: number;
    preferredModes?: ('subway' | 'bus' | 'walk')[];
  }) => {
    setIsLoading(true);
    try {
      const routes = await api.planTrip(payload);
      setActiveTripRoutes(routes);
      setActiveTripOrigin(payload.originName);
      setActiveTripDestination(payload.destinationName);
      setActiveTripTargetTime(payload.targetArrivalTime);
    } catch (err: any) {
      alert(`Routing error: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  // View route details for a commute
  const handleViewCommuteRoute = async (commute: SavedCommute) => {
    setIsLoading(true);
    try {
      const routes = await api.planTrip({
        originStationId: commute.origin.stationId,
        originName: commute.origin.name,
        originCoordinates: commute.origin.latitude && commute.origin.longitude ? { latitude: commute.origin.latitude, longitude: commute.origin.longitude } : undefined,
        destinationStationId: commute.destination.stationId,
        destinationName: commute.destination.name,
        destinationCoordinates: commute.destination.latitude && commute.destination.longitude ? { latitude: commute.destination.latitude, longitude: commute.destination.longitude } : undefined,
        targetArrivalTime: commute.schedule.targetArrivalTime,
        safetyBufferMinutes: commute.schedule.safetyBufferMinutes,
        mode: 'arrive_by',
        preferredModes: commute.preferredModes,
      });
      setActiveTripRoutes(routes);
      setActiveTripOrigin(commute.origin.name);
      setActiveTripDestination(commute.destination.name);
      setActiveTripTargetTime(commute.schedule.targetArrivalTime);
    } catch (err: any) {
      alert(`Error loading route: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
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

  // Place actions (Home, Work, Custom)
  const handleSavePlace = async (placePayload: Partial<SavedPlace>) => {
    if (placePayload.id) {
      await api.updateSavedPlace(placePayload.id, placePayload);
    } else {
      await api.createSavedPlace(placePayload);
    }
    const places = await api.getSavedPlaces();
    setSavedPlaces(places);
  };

  const handleDeletePlace = async (id: string) => {
    await api.deleteSavedPlace(id);
    const places = await api.getSavedPlaces();
    setSavedPlaces(places);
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
          setActiveTripRoutes(null); // Reset trip planner view when switching tabs
          setCurrentTab(tab);
        }}
        unreadNotificationsCount={unreadCount}
        onOpenNotifications={() => setIsNotificationModalOpen(true)}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        {/* If user is viewing Trip Results, show TripPlannerView */}
        {activeTripRoutes ? (
          <TripPlannerView
            routes={activeTripRoutes}
            originName={activeTripOrigin}
            destinationName={activeTripDestination}
            targetArrivalTime={activeTripTargetTime}
            onBack={() => setActiveTripRoutes(null)}
            onSaveAsCommute={(route) => {
              setCurrentTab('commutes');
              setActiveTripRoutes(null);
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
                }}
                onTriggerDisruptionTest={handleTriggerDisruptionTest}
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
