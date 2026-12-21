// The twelve dockn themes. Keep in step with scripts/gen_themes.py (themes.css) and backend/src/themes.rs.

export const THEME_KEYS = [
  'lyngen', 'baikal', 'brofjorden', 'trossachs', 'gurudongmar', 'herbert',
  'dusk', 'dawn', 'golden', 'bluehour', 'ember', 'fog',
] as const

export type ThemeKey = (typeof THEME_KEYS)[number]
export type Mode = 'light' | 'dark' | 'system'

export interface ThemeCredit {
  author: string
  license: string
  url: string
}

export interface ThemeDef {
  key: ThemeKey
  label: string
  sub: string
  kind: 'place' | 'sky'
  tier: 'free' | 'pro'
  /** Full place name, shown as the cover caption. */
  place: string
  credit?: ThemeCredit
}

const commons = (file: string) => `https://commons.wikimedia.org/wiki/File:${file}`

export const THEMES: ThemeDef[] = [
  { key: 'lyngen', label: 'Lyngen', sub: 'Norway', kind: 'place', tier: 'free', place: 'Lyngen Alps, Norway',
    credit: { author: 'Ximonic (Simo Räsänen)', license: 'CC BY-SA 3.0', url: commons('Aurora_borealis_above_Storfjorden_and_the_Lyngen_Alps_in_moonlight,_2012_March.jpg') } },
  { key: 'baikal', label: 'Baikal', sub: 'Russia', kind: 'place', tier: 'pro', place: 'Lake Baikal, Russia',
    credit: { author: 'Sergey Pesterev', license: 'CC BY-SA 4.0', url: commons('Lake_Baikal_in_winter.jpg') } },
  { key: 'brofjorden', label: 'Brofjorden', sub: 'Sweden', kind: 'place', tier: 'pro', place: 'Brofjorden, Sweden',
    credit: { author: 'W.carter', license: 'CC BY-SA 4.0', url: commons('Sunset_over_the_ice_of_Brofjorden_1.jpg') } },
  { key: 'trossachs', label: 'Trossachs', sub: 'Scotland', kind: 'place', tier: 'pro', place: 'The Trossachs, Scotland',
    credit: { author: 'Michal Klajban', license: 'CC BY-SA 4.0', url: commons('Sunset_in_The_Trossachs,_Scotland.jpg') } },
  { key: 'gurudongmar', label: 'Gurudongmar', sub: 'Sikkim', kind: 'place', tier: 'pro', place: 'Gurudongmar Lake, Sikkim',
    credit: { author: 'Yoghya, edited by UnpetitproleX', license: 'CC BY-SA 4.0', url: commons('Gurudongmar_Lake_Sikkim,_India_(edit).jpg') } },
  { key: 'herbert', label: 'Herbert Lake', sub: 'Canada', kind: 'place', tier: 'pro', place: 'Herbert Lake, Canada',
    credit: { author: 'Florian Fuchs', license: 'CC BY 3.0', url: commons('Herbert_Lake_beim_Icefields_Parkway.jpg') } },
  { key: 'dusk', label: 'Dusk', sub: 'Navy into ember', kind: 'sky', tier: 'free', place: 'Dusk' },
  { key: 'dawn', label: 'Dawn', sub: 'Steel blue into peach', kind: 'sky', tier: 'pro', place: 'Dawn' },
  { key: 'golden', label: 'Golden hour', sub: 'Amber into clay', kind: 'sky', tier: 'pro', place: 'Golden hour' },
  { key: 'bluehour', label: 'Blue hour', sub: 'Cobalt, a warm line', kind: 'sky', tier: 'pro', place: 'Blue hour' },
  { key: 'ember', label: 'Ember', sub: 'Coal and a glow', kind: 'sky', tier: 'pro', place: 'Ember' },
  { key: 'fog', label: 'Fog', sub: 'Sage and mist', kind: 'sky', tier: 'pro', place: 'Fog' },
]

/** Sample photo used on the landing page and in the hero window; not a theme. */
export const SAMPLE_PHOTO_CREDITS: ThemeCredit[] = [
  { author: 'Michal Klajban', license: 'CC BY-SA 4.0', url: commons('Lake_Clearwater,_Canterbury,_New_Zealand_02.jpg') },
]

export const DEFAULT_THEME: ThemeKey = 'lyngen'

export function isThemeKey(value: string | null | undefined): value is ThemeKey {
  return !!value && (THEME_KEYS as readonly string[]).includes(value)
}

export function getTheme(key: string | null | undefined): ThemeDef {
  return THEMES.find((t) => t.key === key) ?? THEMES[0]
}
