export interface PresetAvatar {
  id: string;
  src: string;
}

export const DEFAULT_PRESET_AVATAR_SRC = '/avatars/00_default.svg';

export const PRESET_AVATARS: readonly PresetAvatar[] = [
  { id: '00_default', src: '/avatars/00_default.svg' },
  { id: '19_variant', src: '/avatars/19_variant.svg' },
  { id: '20_variant', src: '/avatars/20_variant.svg' },
  { id: '18_variant', src: '/avatars/18_variant.svg' },
  { id: '04_asian_woman_bob', src: '/avatars/04_asian_woman_bob.svg' },
  { id: '13_teen_slavic_boy', src: '/avatars/13_teen_slavic_boy.svg' },
  { id: '15_teen_asian_boy', src: '/avatars/15_teen_asian_boy.svg' },
  { id: '16_teen_asian_girl', src: '/avatars/16_teen_asian_girl.svg' },
  { id: '01_slavic_man_beard', src: '/avatars/01_slavic_man_beard.svg' },
  { id: '03_asian_man_glasses', src: '/avatars/03_asian_man_glasses.svg' },
  { id: '02_slavic_woman_braid', src: '/avatars/02_slavic_woman_braid.svg' },
  { id: '05_slavic_man_moustache', src: '/avatars/05_slavic_man_moustache.svg' },
  { id: '14_teen_slavic_girl', src: '/avatars/14_teen_slavic_girl.svg' },
  { id: '07_asian_man_topknot', src: '/avatars/07_asian_man_topknot.svg' },
  { id: '06_slavic_woman_waves', src: '/avatars/06_slavic_woman_waves.svg' },
  { id: '08_asian_woman_buns', src: '/avatars/08_asian_woman_buns.svg' },
  { id: '11_child_asian_boy', src: '/avatars/11_child_asian_boy.svg' },
  { id: '12_child_asian_girl', src: '/avatars/12_child_asian_girl.svg' },
  { id: '09_child_slavic_boy', src: '/avatars/09_child_slavic_boy.svg' },
  { id: '10_child_slavic_girl', src: '/avatars/10_child_slavic_girl.svg' },
] as const;

const PRESET_AVATAR_SET = new Set<string>(PRESET_AVATARS.map((item) => item.src));

export function isPresetAvatarUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  return PRESET_AVATAR_SET.has(url.trim());
}
