/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/**/*.{html,js,ts}'],
  theme: {
    extend: {
      colors: {
        panel: '#12141a',
        ink: '#e8eaef',
        mute: '#8b93a7',
        accent: '#3dd6c6',
        warn: '#f0b429',
        danger: '#f07178',
        ledIdle: '#4a5160',
        ledOk: '#3ddc97',
        ledReconnect: '#f0b429',
      },
      fontFamily: {
        display: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
