/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        background: '#F8FAFC',
        surface: '#FFFFFF',
        'text-primary': '#111827',
        'text-secondary': '#64748B',
        accent: {
          DEFAULT: '#2563EB',
          hover: '#1D4ED8',
          light: '#EFF6FF',
        },
        status: {
          green: '#15803D',
          'green-bg': '#DCFCE7',
          amber: '#B45309',
          'amber-bg': '#FEF3C7',
          red: '#DC2626',
          'red-bg': '#FEE2E2',
        },
        subway: {
          red: '#EE352E',       // 1, 2, 3
          green: '#00933C',     // 4, 5, 6
          purple: '#B933AD',    // 7
          blue: '#0039A6',      // A, C, E
          orange: '#FF6319',    // B, D, F, M
          lime: '#6CBE45',      // G
          brown: '#996633',     // J, Z
          gray: '#A7A9AC',      // L
          yellow: '#FCCC0A',    // N, Q, R, W
          shuttle: '#808183',   // S
        }
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      borderRadius: {
        'card': '14px',
        'subtle': '10px',
      },
      boxShadow: {
        'subtle': '0 1px 3px 0 rgba(0, 0, 0, 0.05), 0 1px 2px -1px rgba(0, 0, 0, 0.05)',
        'card': '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)',
        'lifted': '0 10px 15px -3px rgba(0, 0, 0, 0.08), 0 4px 6px -4px rgba(0, 0, 0, 0.05)',
      }
    },
  },
  plugins: [],
}
