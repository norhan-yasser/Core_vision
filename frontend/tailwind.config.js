/**
 * Design tokens — defined ONCE here and used everywhere (loaded by src/index.css via @config).
 *
 * Surfaces come from the project palette (dark → light):
 *   #051F20  #0B2B26  #163832  #235347  #8EB69B  #DAF1DE
 *
 * Semantic colors have a fixed meaning across every page — never reuse them for anything else.
 */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // ── palette surfaces & text ──
        night: '#051F20', // app background
        deep: '#0B2B26', // panels / cards
        pine: '#163832', // raised surfaces, inputs, hover
        moss: '#235347', // borders, dividers, strong fills
        sage: '#8EB69B', // accent, secondary text
        mint: '#DAF1DE', // primary text
        fog: '#6E9884', // muted text (4.5:1 on deep)

        // ── semantic (fixed meaning) ──
        accent: '#8EB69B', // buttons, active nav, filled selections
        highlight: '#DAF1DE', // current cycle / selection outline
        correct: '#4ADE80', // correct prediction
        wrong: '#F87171', // mispredict / flush / error
        stall: '#FBBF24', // stall / bubble inserted by a hazard
        fwd: '#A78BFA', // forwarding (dashed lines in SVG)
        taken: '#FB923C', // branch Taken
        nottaken: '#60A5FA', // branch Not taken
        changed: '#22D3EE', // value changed this cycle (short glow)
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      keyframes: {
        glow: {
          '0%': { backgroundColor: 'rgb(34 211 238 / 0.35)', boxShadow: '0 0 0 1px rgb(34 211 238 / 0.8)' },
          '100%': { backgroundColor: 'transparent', boxShadow: '0 0 0 1px transparent' },
        },
        'fade-in': {
          '0%': { opacity: '0', transform: 'translateY(2px)' },
          '100%': { opacity: '1', transform: 'none' },
        },
        'slide-in': {
          '0%': { transform: 'translateX(100%)' },
          '100%': { transform: 'none' },
        },
        dash: {
          to: { strokeDashoffset: '-16' },
        },
      },
      animation: {
        glow: 'glow 800ms ease-out',
        'fade-in': 'fade-in 200ms ease-out',
        'slide-in': 'slide-in 250ms ease-out',
        dash: 'dash 600ms linear infinite',
      },
    },
  },
}
