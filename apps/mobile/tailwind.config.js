/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{ts,tsx}', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        shuks: {
          gold: '#F5C518',
          obsidian: '#111217',
          parchment: '#F7F6F2',
          border: '#E6E3DC',
        },
      },
    },
  },
  plugins: [],
};
