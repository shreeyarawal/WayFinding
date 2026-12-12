import React from 'react';
import {
  Briefcase,
  Dumbbell,
  GraduationCap,
  HeartPulse,
  Home,
  MapPin,
  Plane,
  ShoppingBag,
} from 'lucide-react';
import { normalizePlaceType, PlaceCategory } from '@shared/placeCategories.js';

interface PlaceCategoryIconProps {
  type?: string;
  placeName?: string;
  className?: string;
}

export const PlaceCategoryIcon: React.FC<PlaceCategoryIconProps> = ({
  type,
  placeName,
  className = 'w-4 h-4',
}) => {
  const category: PlaceCategory = normalizePlaceType(type, placeName);

  switch (category) {
    case 'home':
      return <Home className={className} />;
    case 'work':
      return <Briefcase className={className} />;
    case 'school':
      return <GraduationCap className={className} />;
    case 'gym':
      return <Dumbbell className={className} />;
    case 'airport':
      return <Plane className={className} />;
    case 'hospital':
      return <HeartPulse className={className} />;
    case 'shopping':
      return <ShoppingBag className={className} />;
    default:
      return <MapPin className={className} />;
  }
};
