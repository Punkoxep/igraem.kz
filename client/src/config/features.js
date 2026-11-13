export const FEATURES = {
  EVENTS_TOURNAMENTS: {
    key: 'events_tournaments',
    name: 'Организация мероприятий и турниры',
    description: 'Модуль турнирной сетки, соревнований и открытых мероприятий',
    status: 'testers', // 'testers' | 'public' | 'disabled'
  },
};

export function isFeatureEnabled(featureKey, user) {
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

export default FEATURES;
