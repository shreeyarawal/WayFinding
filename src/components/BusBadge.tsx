import React from 'react';
import { Bus } from 'lucide-react';

interface BusBadgeProps {
  line: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const BusBadge: React.FC<BusBadgeProps> = ({ line, size = 'md', className = '' }) => {
  const isSBS = line.toUpperCase().includes('SBS');
  const isExpress = line.toUpperCase().startsWith('SIM') || line.toUpperCase().startsWith('QM') || line.toUpperCase().startsWith('BM');

  const bgColor = isSBS ? 'bg-[#00A3E0]' : isExpress ? 'bg-[#00843D]' : 'bg-[#00539B]';

  const sizeClasses = {
    sm: 'text-[11px] px-1.5 py-0.5 gap-1',
    md: 'text-xs px-2 py-0.5 gap-1.5',
    lg: 'text-sm px-2.5 py-1 gap-1.5 font-bold',
  }[size];

  return (
    <span
      className={`inline-flex items-center rounded font-bold text-white select-none shrink-0 shadow-sm ${bgColor} ${sizeClasses} ${className}`}
      title={`${line} Bus`}
      aria-label={`${line} Bus`}
    >
      <Bus className="w-3 h-3 shrink-0 stroke-[2.2]" />
      <span>{line}</span>
    </span>
  );
};
