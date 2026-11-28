/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: {
          DEFAULT: '#FFFFFF',
          surface: '#FFFFFF',
          recessed: '#F7F7F8',
        },
        ink: {
          DEFAULT: '#0A0A0B',
          secondary: '#52525B',
          muted: '#71717A',
        },
        line: {
          DEFAULT: '#E4E4E7',
          strong: '#D4D4D8',
        },
        accent: {
          DEFAULT: '#0A0A0B',
          hover: '#27272A',
          soft: '#F4F4F5',
          border: '#E4E4E7',
        },
        cobalt: {
          DEFAULT: '#0A0A0B',
          hover: '#27272A',
          soft: '#F4F4F5',
          border: '#E4E4E7',
        },
        wonder: {
          peach: '#FFB36A',
          rose: '#FF4EC7',
          violet: '#6A4CFF',
          cyan: '#54E1FF',
        },
        live: {
          DEFAULT: '#0F766E',
          soft: '#F0FDFA',
          border: '#CCFBF1',
        },
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'system-ui', '-apple-system', 'sans-serif'],
        sans: ['"Space Grotesk"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        pill: '0 8px 30px rgba(10, 10, 11, 0.06), 0 1px 2px rgba(10, 10, 11, 0.04)',
        studio: '0 1px 2px rgba(10, 10, 11, 0.04), 0 8px 24px -10px rgba(10, 10, 11, 0.06)',
        'studio-lg': '0 2px 6px rgba(10, 10, 11, 0.04), 0 20px 44px -18px rgba(10, 10, 11, 0.09)',
      },
    },
  },
  plugins: [],
};
