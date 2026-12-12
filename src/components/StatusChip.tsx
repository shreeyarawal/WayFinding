import React from 'react';
import { CommuteStatus } from '@shared/types.js';
import { CheckCircle2, AlertTriangle, AlertOctagon, HelpCircle } from 'lucide-react';

interface StatusChipProps {
  status?: CommuteStatus;
  label?: string;
  className?: string;
}

export const StatusChip: React.FC<StatusChipProps> = ({ status = 'NO_DATA', label, className = '' }) => {
  switch (status) {
    case 'ON_TRACK':
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-[#15803D] border border-emerald-200/80 ${className}`}
          role="status"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D]" />
          <span>{label || 'On Track'}</span>
        </span>
      );
    case 'DELAY_RISK':
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-[#B45309] border border-amber-200/80 ${className}`}
          role="status"
        >
          <AlertTriangle className="w-3.5 h-3.5 text-[#B45309]" />
          <span>{label || 'Delay Risk'}</span>
        </span>
      );
    case 'DISRUPTED':
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-red-50 text-[#DC2626] border border-red-200/80 ${className}`}
          role="status"
        >
          <AlertOctagon className="w-3.5 h-3.5 text-[#DC2626]" />
          <span>{label || 'Disrupted'}</span>
        </span>
      );
    default:
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200 ${className}`}
          role="status"
        >
          <HelpCircle className="w-3.5 h-3.5 text-slate-500" />
          <span>{label || 'No Data'}</span>
        </span>
      );
  }
};
