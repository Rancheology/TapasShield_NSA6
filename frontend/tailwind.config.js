import colors from 'tailwindcss/colors';

// Light theme for a projector. The components name shades as if on a dark page
// (bg-gray-900, text-emerald-400), so the palette is mirrored here instead of in every file:
// "900" is a pale tint, "300"/"400" are dark ink, "white" is ink and "black" is paper.
const mirror = (c, shades) => Object.fromEntries(Object.entries(shades).map(([as, use]) => [as, c[use]]));
const accent = { 50: 950, 100: 900, 200: 900, 300: 800, 400: 700, 500: 600, 600: 700, 700: 300, 800: 200, 900: 100, 950: 50 };
const neutral = { 50: 950, 100: 900, 200: 800, 300: 800, 400: 700, 500: 600, 600: 400, 700: 300, 750: 200, 800: 200, 900: 100, 950: 50 };

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        white: '#0f172a',
        black: '#ffffff',
        gray: mirror(colors.slate, neutral),
        slate: mirror(colors.slate, neutral),
        ...Object.fromEntries(['red', 'orange', 'amber', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'purple', 'rose', 'green', 'indigo', 'yellow', 'violet', 'pink']
          .map(name => [name, mirror(colors[name], accent)])),
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', 'Menlo', 'Consolas', 'Courier New', 'monospace'],
      }
    },
  },
  plugins: [],
}

