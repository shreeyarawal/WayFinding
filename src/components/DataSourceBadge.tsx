import React from 'react';
import { DataSourceType } from '@shared/types.js';
import { Radio, Clock, Calculator, AlertCircle, Sparkles } from 'lucide-react';

interface DataSourceBadgeProps {
  source: DataSourceType;
  lastUpdated?: string;
  className?: string;
}

export const DataSourceBadge: React.FC<DataSourceBadgeProps> = ({ source, lastUpdated, className = '' }) => {
  const getBadgeConfig = () => {
    switch (source) {
      case 'OFFICIAL_LIVE':
        return {
          icon: Radio,
          label: 'Official Live MTA',
          classes: 'bg-blue-50 text-blue-700 border-blue-200',
        };
      case 'SCHEDULED':
        return {
          icon: Clock,
          label: 'MTA Timetable',
          classes: 'bg-slate-100 text-slate-700 border-slate-200',
        };
      case 'CALCULATED_ESTIMATE':
        return {
          icon: Calculator,
          label: 'Calculated Estimate',
          classes: 'bg-indigo-50 text-indigo-700 border-indigo-200',
        };
      case 'STALE_UNAVAILABLE':
        return {
          icon: AlertCircle,
          label: 'Feed Stale / Offline',
          classes: 'bg-amber-50 text-amber-800 border-amber-200',
        };
      case 'UNVERIFIED_RIDER_REPORT':
        return {
          icon: Sparkles,
          label: 'Unverified Report',
          classes: 'bg-purple-50 text-purple-700 border-purple-200',
        };
      default:
        return {
          icon: Clock,
          label: 'Scheduled',
          classes: 'bg-slate-100 text-slate-700 border-slate-200',
        };
    }
  };

  const config = getBadgeConfig();
  const Icon = config.icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium border ${config.classes} ${className}`}
      title={lastUpdated ? `Source: ${config.label}. Last updated: ${new Date(lastUpdated).toLocaleTimeString()}` : `Source: ${config.label}`}
    >
      <Icon className="w-3 h-3 shrink-0" />
      <span>{config.label}</span>
    </span>
  );
};
