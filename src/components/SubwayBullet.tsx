import React from 'react';
import { NYC_TRANSIT_LINES } from '../../server/transit/stations.js';

interface SubwayBulletProps {
  line: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const SubwayBullet: React.FC<SubwayBulletProps> = ({ line, size = 'md', className = '' }) => {
  const lineInfo = NYC_TRANSIT_LINES[line] || {
    name: line,
    color: '#3B82F6',
    textColor: '#FFFFFF',
  };

  const sizeClasses = {
    sm: 'w-5 h-5 text-xs',
    md: 'w-7 h-7 text-sm',
    lg: 'w-9 h-9 text-base font-bold',
  }[size];

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full font-bold select-none shrink-0 shadow-sm ${sizeClasses} ${className}`}
      style={{
        backgroundColor: lineInfo.color,
        color: lineInfo.textColor,
      }}
      title={lineInfo.name}
      aria-label={`${line} Train`}
    >
      {line}
    </span>
  );
};
