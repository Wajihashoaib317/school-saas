import type { Config } from 'tailwindcss';
const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;
export default {
  darkMode: 'class',
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: v('bg'), surface: v('surface'), muted: v('muted'), border: v('border'),
        fg: v('fg'), 'fg-muted': v('fg-muted'),
        brand: { DEFAULT: v('brand'), fg: v('brand-fg'), soft: v('brand-soft') },
        ok: v('ok'), warn: v('warn'), danger: v('danger'),
      },
      fontFamily: { sans: ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Noto Sans', 'Helvetica Neue', 'Arial', 'sans-serif'] },
      boxShadow: { card: '0 1px 2px rgb(15 23 42 / 0.04), 0 1px 3px rgb(15 23 42 / 0.06)' },
    },
  },
  plugins: [],
} satisfies Config;
