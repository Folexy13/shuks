/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        shuks: {
          gold: '#F5C518',
          goldDark: '#D9A700',
          obsidian: '#111217',
          slate: '#1A1C24',
          parchment: '#F7F6F2',
          surface: '#FFFFFF',
          border: '#E6E3DC',
        },
      },
      animation: {
        'pulse-ring': 'pulseRing 2.2s cubic-bezier(0.215, 0.61, 0.355, 1) infinite',
      },
      keyframes: {
        pulseRing: {
          '0%': { transform: 'scale(0.65)', opacity: '0.85' },
          '80%, 100%': { transform: 'scale(2.4)', opacity: '0' },
        },
      },
    },
  },
  plugins: [],
};
