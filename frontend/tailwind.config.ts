/** @type {import('tailwindcss').Config} */
const v = (name: string) => `var(--${name})`

export default {
  // Modes are tokens: the same classes work in light and dark, so `dark:` variants only
  // apply where a page needs a mode-specific tweak.
  darkMode: ['selector', '[data-mode="dark"] &'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Funnel Display"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['"Onest Variable"', 'Onest', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        paper: { DEFAULT: v('color-paper'), 2: v('color-paper-2'), 3: v('color-paper-3') },
        ink: { DEFAULT: v('color-ink'), 2: v('color-ink-2') },
        muted: v('color-muted'),
        rule: v('color-rule'),
        accent: { DEFAULT: v('color-accent'), ink: v('color-accent-ink'), text: v('color-accent-text') },
        focus: v('color-focus'),
        error: { DEFAULT: v('color-error'), wash: v('color-error-wash') },
        success: v('color-success'),
        'on-photo': { DEFAULT: v('color-on-photo'), 2: v('color-on-photo-2') },
        scrim: v('color-scrim'),
        tag: { blue: v('tag-blue'), amber: v('tag-amber'), rose: v('tag-rose'), green: v('tag-green'), violet: v('tag-violet'), slate: v('tag-slate') },
        // Legacy scales mapped onto tokens so existing pages follow the theme and mode.
        gray: {
          50: v('color-paper-2'), 100: v('color-paper-3'), 200: v('color-rule'), 300: v('color-rule'),
          400: v('color-muted'), 500: v('color-muted'), 600: v('color-ink-2'), 700: v('color-ink-2'),
          800: v('color-ink'), 900: v('color-ink'), 950: v('color-ink'),
        },
        brand: {
          50: v('color-paper-2'), 100: v('color-paper-3'), 200: v('color-accent'), 300: v('color-accent'),
          400: v('color-accent'), 500: v('color-accent'), 600: v('color-accent'), 700: v('color-accent-text'),
          800: v('color-accent-text'), 900: v('color-accent-text'), 950: v('color-accent-text'),
        },
      },
      // Rich text follows the theme and mode; the plugin's default greys are unreadable in dark.
      typography: {
        DEFAULT: {
          css: {
            '--tw-prose-body': v('color-ink'),
            '--tw-prose-headings': v('color-ink'),
            '--tw-prose-lead': v('color-ink-2'),
            '--tw-prose-links': v('color-accent-text'),
            '--tw-prose-bold': v('color-ink'),
            '--tw-prose-counters': v('color-muted'),
            '--tw-prose-bullets': v('color-muted'),
            '--tw-prose-hr': v('color-rule'),
            '--tw-prose-quotes': v('color-ink-2'),
            '--tw-prose-quote-borders': v('color-accent'),
            '--tw-prose-captions': v('color-muted'),
            '--tw-prose-kbd': v('color-ink'),
            '--tw-prose-code': v('color-ink'),
            '--tw-prose-pre-code': v('color-ink'),
            '--tw-prose-pre-bg': v('color-paper-3'),
            '--tw-prose-th-borders': v('color-rule'),
            '--tw-prose-td-borders': v('color-rule'),
          },
        },
      },
      borderRadius: { card: v('radius-card'), window: v('radius-window'), input: v('radius-input') },
      boxShadow: { float: v('shadow-float'), card: v('shadow-card') },
      animation: {
        'fade-in': 'fadeIn 0.15s ease-out',
        'slide-up': 'slideUp 0.2s ease-out',
        'slide-left': 'slideLeft 0.2s ease-out',
        'slide-in': 'slideIn 0.22s cubic-bezier(0.16, 1, 0.3, 1)',
      },
      keyframes: {
        slideIn: { '0%': { transform: 'translateX(-100%)' }, '100%': { transform: 'translateX(0)' } },
        fadeIn: { '0%': { opacity: '0' }, '100%': { opacity: '1' } },
        slideLeft: { from: { transform: 'translateX(24px)', opacity: '0' }, to: { transform: 'none', opacity: '1' } },
        slideUp: { '0%': { opacity: '0', transform: 'translateY(8px)' }, '100%': { opacity: '1', transform: 'translateY(0)' } },
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
}
