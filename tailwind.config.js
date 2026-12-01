/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './src/frontend/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        wa: {
          green: '#25D366',
          dark: '#128C7E',
          light: '#DCF8C6',
          teal: '#075E54',
        },
        sidebar: '#0f1923',
      },
      animation: {
        'spin-slow': 'spin 2s linear infinite',
      },
    },
  },
  plugins: [],
}
