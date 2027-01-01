/** @type {import('tailwindcss').Config} */
// Los colores son variables CSS definidas en src/styles/input.css, con un
// valor para tema claro y otro para oscuro: una clase como `bg-surface` sirve
// en ambos y no hace falta escribir variantes `dark:`. Ver DESIGN.md.
const token = (nombre) => `rgb(var(--${nombre}) / <alpha-value>)`

module.exports = {
  darkMode: 'class',
  content: [
    './src/**/*.html',
    './src/**/*.js',
    '!./src/vendor/**',
    '!./src/app-suite.html',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Archivo', 'system-ui', 'Segoe UI', 'sans-serif'],
      },
      fontSize: {
        xs: ['0.75rem', '1rem'],
        sm: ['0.8125rem', '1.125rem'],
        base: ['0.875rem', '1.25rem'],
        lg: ['1rem', '1.375rem'],
        xl: ['1.25rem', '1.625rem'],
        '2xl': ['1.625rem', '2rem'],
        '3xl': ['2.125rem', '2.5rem'],
      },
      colors: {
        canvas: token('canvas'),
        surface: token('surface'),
        raised: token('raised'),
        sunken: token('sunken'),
        line: { DEFAULT: token('line'), strong: token('line-strong') },
        ink: { DEFAULT: token('ink'), 2: token('ink-2'), 3: token('ink-3') },
        brand: { DEFAULT: token('brand'), hover: token('brand-hover'), soft: token('brand-soft'), ink: token('brand-ink') },
        ok: { DEFAULT: token('ok'), soft: token('ok-soft') },
        warn: { DEFAULT: token('warn'), soft: token('warn-soft') },
        danger: { DEFAULT: token('danger'), soft: token('danger-soft') },
        info: { DEFAULT: token('info'), soft: token('info-soft') },
        rail: { DEFAULT: token('rail'), ink: token('rail-ink'), active: token('rail-active') },
        // El botón de pago activo usa `bg-emerald-600` como marca de estado.
        emerald: { 600: token('brand') },
      },
      borderRadius: { DEFAULT: '5px', md: '5px', lg: '8px', xl: '10px' },
      boxShadow: {
        pop: '0 1px 2px rgb(16 28 20 / .06), 0 8px 24px -6px rgb(16 28 20 / .18)',
        modal: '0 2px 6px rgb(10 20 14 / .10), 0 24px 56px -12px rgb(10 20 14 / .36)',
      },
      keyframes: {
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%, 60%': { transform: 'translateX(-6px)' },
          '40%, 80%': { transform: 'translateX(6px)' },
        },
      },
      animation: { shake: 'shake 0.35s ease-in-out' },
    },
  },
  plugins: [],
}
