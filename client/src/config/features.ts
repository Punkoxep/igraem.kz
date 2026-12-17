import React from 'react';

export interface FeatureDefinition {
  key: string;
  name: string;
  description?: string;
  status: 'testers' | 'public' | 'disabled';
}

const FEATURE_DEFINITIONS: FeatureDefinition[] = [
  {
    key: 'events_tournaments',
    name: 'Events & Tournaments',
    description: 'Tournaments, brackets, and public events module',
    status: 'testers', // 'testers' | 'public' | 'disabled'
  },
];

export const FEATURES = {
  USER_RATING_ENABLED: true,
  GROUND_RATING_ENABLED: false,
  CUSTOM_AVATAR_UPLOAD_ENABLED: false,
  EVENTS_TOURNAMENTS: FEATURE_DEFINITIONS[0],
} as const;

export function isFeatureEnabled(
  featureKey: string,
  user?: { roles?: string[]; role?: string } | null
): boolean {
  const feature = FEATURE_DEFINITIONS.find((f) => f.key === featureKey);
  if (!feature || feature.status === 'disabled') return false;
  if (feature.status === 'public') return true;
  if (feature.status === 'testers') {
    if (!user) return false;
    const roles = Array.isArray(user.roles)
      ? user.roles.map((r) => r.toLowerCase())
      : (user.role ? [user.role.toLowerCase()] : ['user']);

    return roles.includes('tester') || roles.includes('admin') || roles.includes('superadmin');
  }
  return false;
}

export function useFeature(
  featureKey: string,
  user?: { roles?: string[]; role?: string } | null
): boolean {
  return React.useMemo(() => isFeatureEnabled(featureKey, user), [featureKey, user]);
}
