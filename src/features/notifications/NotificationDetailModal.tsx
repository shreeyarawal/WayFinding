import React from 'react';
import { NotificationLog } from '@shared/types.js';
import { X, AlertTriangle, ArrowRight, CheckCircle2, Clock } from 'lucide-react';

interface NotificationDetailModalProps {
  notifications: NotificationLog[];
  isOpen: boolean;
  onClose: () => void;
  onMarkRead: (id: string) => void;
  onSelectAlternative?: (commuteId: string) => void;
}

export const NotificationDetailModal: React.FC<NotificationDetailModalProps> = ({
  notifications,
  isOpen,
  onClose,
  onMarkRead,
  onSelectAlternative,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-lg bg-surface rounded-card border border-slate-200 shadow-lifted overflow-hidden max-h-[85vh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-text-primary">Commute Alerts & Advisory</h2>
            <span className="text-xs px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold">
              {notifications.length}
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 smooth-transition"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 overflow-y-auto space-y-4">
          {notifications.length === 0 ? (
            <div className="text-center py-8">
              <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto mb-2 opacity-80" />
              <p className="text-sm font-semibold text-text-primary">All routes running normally</p>
              <p className="text-xs text-text-secondary mt-1">
                No active delays or disruptions affecting your saved commutes.
              </p>
            </div>
          ) : (
            notifications.map((notif) => {
              const isDisruption = notif.type === 'DISRUPTION_ALERT';
              return (
                <div
                  key={notif.id}
                  className={`p-4 rounded-subtle border smooth-transition ${
                    notif.read ? 'bg-white border-slate-200' : 'bg-red-50/40 border-red-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <span className={`p-1 rounded-full ${isDisruption ? 'bg-red-100 text-red-600' : 'bg-blue-100 text-blue-600'}`}>
                        <AlertTriangle className="w-4 h-4" />
                      </span>
                      <h3 className="text-sm font-bold text-text-primary">{notif.title}</h3>
                    </div>
                    <span className="text-[11px] text-text-secondary shrink-0">
                      {new Date(notif.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>

                  <p className="text-xs text-slate-700 leading-relaxed mb-3">{notif.body}</p>

                  {notif.disruptionReason && (
                    <div className="text-xs bg-slate-100 text-slate-700 px-3 py-1.5 rounded mb-3 flex items-center gap-1.5">
                      <span className="font-semibold text-slate-900">Confirmed Cause:</span>
                      <span>{notif.disruptionReason}</span>
                    </div>
                  )}

                  {/* Side-by-Side Route Comparison Table (Section 6) */}
                  {notif.alternativeRouteETA && (
                    <div className="mt-3 mb-3 bg-white rounded border border-slate-200 p-2.5">
                      <div className="text-[11px] font-bold text-text-secondary uppercase tracking-wider mb-2">
                        Live Route Comparison
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="p-2 rounded bg-red-50 border border-red-100">
                          <div className="text-[11px] font-semibold text-red-800">Regular Route</div>
                          <div className="text-base font-bold text-red-900 mt-0.5">{notif.currentRouteETA}</div>
                          <div className="text-[10px] text-red-700 font-medium">Disrupted / Delayed</div>
                        </div>

                        <div className="p-2 rounded bg-emerald-50 border border-emerald-100">
                          <div className="text-[11px] font-semibold text-emerald-800">Recommended Alternative</div>
                          <div className="text-base font-bold text-emerald-900 mt-0.5">{notif.alternativeRouteETA}</div>
                          <div className="text-[10px] text-emerald-700 font-medium">Viable / Earliest Arrival</div>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 mt-2">
                    <button
                      onClick={() => onMarkRead(notif.id)}
                      className="text-xs text-text-secondary hover:text-text-primary font-medium"
                    >
                      {notif.read ? 'Marked as read' : 'Dismiss alert'}
                    </button>

                    {onSelectAlternative && notif.alternativeRouteETA && (
                      <button
                        onClick={() => {
                          onSelectAlternative(notif.commuteId);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:text-accent-hover"
                      >
                        <span>View viable route</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-text-primary text-xs font-semibold rounded-subtle smooth-transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
