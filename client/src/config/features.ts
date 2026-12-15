import React from 'react';

export interface FeatureDefinition {
  key: string;
  name: string;
  description?: string;
  status: 'testers' | 'public' | 'disabled';
}

export const FEATURES: Record<string, FeatureDefinition> = {
  EVENTS_TOURNAMENTS: {
    key: 'events_tournaments',
    name: 'Events & Tournaments',
    description: 'Tournaments, brackets, and public events module',
    status: 'testers', // 'testers' | 'public' | 'disabled'
  },
};

export function isFeatureEnabled(
  featureKey: string,
  user?: { roles?: string[]; role?: string } | null
): boolean {
  const feature = Object.values(FEATURES).find((f) => f.key === featureKey);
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
