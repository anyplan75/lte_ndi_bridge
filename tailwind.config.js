/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/**/*.{html,js,ts}'],
  theme: {
    extend: {
      colors: {
        canvas: '#121212',
        card: '#1E1E1E',
        ink: '#E8EAED',
        mute: '#9AA0A6',
        live: '#00D26A',
        danger: '#FF4D4F',
        active: '#3B82F6',
        warn: '#F5A623',
        line: '#2A2A2A',
      },
      fontFamily: {
        display: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
      height: {
        header: '56px',
      },
    },
  },
  plugins: [],
};
