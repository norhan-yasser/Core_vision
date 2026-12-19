/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      keyframes: {
        glow: {
          '0%': { backgroundColor: 'color-mix(in srgb, var(--color-changed) 35%, transparent)', boxShadow: '0 0 0 1px color-mix(in srgb, var(--color-changed) 80%, transparent)' },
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
