export type PlaceCategory =
  | 'home'
  | 'work'
  | 'school'
  | 'gym'
  | 'airport'
  | 'hospital'
  | 'shopping'
  | 'other';

export interface PlaceCategoryMeta {
  value: PlaceCategory;
  label: string;
  shortLabel: string;
  badgeClass: string;
  iconBgClass: string;
}

export const PLACE_CATEGORIES: PlaceCategoryMeta[] = [
  {
    value: 'home',
    label: 'Home',
    shortLabel: 'Home',
    badgeClass: 'bg-blue-100 text-blue-800',
    iconBgClass: 'bg-blue-100 text-accent',
  },
  {
    value: 'work',
    label: 'Work',
    shortLabel: 'Work',
    badgeClass: 'bg-amber-100 text-amber-800',
    iconBgClass: 'bg-amber-100 text-amber-700',
  },
  {
    value: 'school',
    label: 'School / College',
    shortLabel: 'School / College',
    badgeClass: 'bg-indigo-100 text-indigo-800',
    iconBgClass: 'bg-indigo-100 text-indigo-700',
  },
  {
    value: 'gym',
    label: 'Gym / Fitness',
    shortLabel: 'Gym / Fitness',
    badgeClass: 'bg-emerald-100 text-emerald-800',
    iconBgClass: 'bg-emerald-100 text-emerald-700',
  },
  {
    value: 'airport',
    label: 'Airport',
    shortLabel: 'Airport',
    badgeClass: 'bg-sky-100 text-sky-800',
    iconBgClass: 'bg-sky-100 text-sky-700',
  },
  {
    value: 'hospital',
    label: 'Hospital / Clinic',
    shortLabel: 'Hospital / Clinic',
    badgeClass: 'bg-rose-100 text-rose-800',
    iconBgClass: 'bg-rose-100 text-rose-700',
  },
  {
    value: 'shopping',
    label: 'Shopping',
    shortLabel: 'Shopping',
    badgeClass: 'bg-purple-100 text-purple-800',
    iconBgClass: 'bg-purple-100 text-purple-700',
  },
  {
    value: 'other',
    label: 'Other / Custom',
    shortLabel: 'Other / Custom',
    badgeClass: 'bg-slate-100 text-slate-700',
    iconBgClass: 'bg-slate-100 text-slate-600',
  },
];

const CATEGORY_MAP = new Map<PlaceCategory, PlaceCategoryMeta>(
  PLACE_CATEGORIES.map(c => [c.value, c])
);

/**
 * Migrates legacy place types (e.g. 'custom', 'station', undefined) to canonical PlaceCategory.
 */
export function normalizePlaceType(rawType?: string, placeName?: string): PlaceCategory {
  if (rawType && CATEGORY_MAP.has(rawType as PlaceCategory)) {
    return rawType as PlaceCategory;
  }
  if (rawType === 'custom' && placeName) {
    const lower = placeName.toLowerCase();
    if (lower.includes('gym') || lower.includes('fitness') || lower.includes('equinox') || lower.includes('ymca')) return 'gym';
    if (lower.includes('college') || lower.includes('school') || lower.includes('university')) return 'school';
    if (lower.includes('airport') || lower.includes('jfk') || lower.includes('lga')) return 'airport';
    if (lower.includes('hospital') || lower.includes('clinic')) return 'hospital';
    if (lower.includes('shop') || lower.includes('mall') || lower.includes('target')) return 'shopping';
  }
  return 'other';
}

export function getPlaceCategoryMeta(type?: string, placeName?: string): PlaceCategoryMeta {
  const normalized = normalizePlaceType(type, placeName);
  return CATEGORY_MAP.get(normalized) || CATEGORY_MAP.get('other')!;
}
