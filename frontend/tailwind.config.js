/**
 * Design tokens — defined ONCE here and used everywhere (loaded by src/index.css via @config).
 *
 * Surfaces come from the project palette (dark → light):
 *   #0B132B  #1C2541  #2B3B56  #3A506B  #5BC0DE  #F4D6B0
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
        night: '#0B132B', // app background
        deep: '#1C2541', // panels / cards
        pine: '#2B3B56', // raised surfaces, inputs, hover
        moss: '#3A506B', // borders, dividers, strong fills
        sage: '#5BC0DE', // accent, secondary text
        mint: '#F4D6B0', // primary text
        fog: '#8496B0', // muted text (4.5:1 on deep)

        // ── semantic (fixed meaning) ──
        accent: '#5BC0DE', // buttons, active nav, filled selections
        highlight: '#F4D6B0', // current cycle / selection outline
        correct: '#4ADE80', // correct prediction
        wrong: '#F87171', // mispredict / flush / error
        stall: '#FBBF24', // stall / bubble inserted by a hazard
        fwd: '#A78BFA', // forwarding (dashed lines in SVG)
        taken: '#D97706', // branch Taken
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
        'nav-pop': {
          '0%': { transform: 'scale(0.8)' },
          '60%': { transform: 'scale(1.15)' },
          '100%': { transform: 'scale(1)' },
        },
      },
      animation: {
        glow: 'glow 800ms ease-out',
        'fade-in': 'fade-in 200ms ease-out',
        'slide-in': 'slide-in 250ms ease-out',
        dash: 'dash 600ms linear infinite',
        'nav-pop': 'nav-pop 300ms ease-out',
      },
    },
  },
}
