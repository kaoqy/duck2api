'use strict';

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        bg: '#f5f7f8',
        surface: '#ffffff',
        'surface-2': '#f8fafb',
        'surface-3': '#edf2f4',
        overlay: 'rgba(11, 27, 36, 0.5)',
        line: '#e2e9ed',
        'line-strong': '#c7d5dc',
        fg: '#172b36',
        muted: '#5f7480',
        faint: '#7b8e99',
        ink: '#112832',
        accent: {
          DEFAULT: '#087f75',
          50: '#edf9f5',
          100: '#d5f2e9',
          200: '#a9e6d6',
          300: '#72d5bd',
          fg: '#ffffff',
        },
        success: { DEFAULT: '#14815c', soft: '#edf9f1' },
        danger: { DEFAULT: '#c63f46', soft: '#fff2f2' },
        warn: { DEFAULT: '#a96812', soft: '#fff8e9' },
        info: { DEFAULT: '#26749a', soft: '#eef7fc' },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          'system-ui',
          'sans-serif',
        ],
        mono: [
          '"SF Mono"',
          'SFMono-Regular',
          'ui-monospace',
          'Menlo',
          'Consolas',
          '"Liberation Mono"',
          'monospace',
        ],
      },
      borderRadius: {
        xl: '14px',
        '2xl': '20px',
      },
      fontWeight: {
        normal: '400',
        medium: '500',
        semibold: '600',
        bold: '700',
      },
      boxShadow: {
        card: '0 2px 6px -3px rgba(17, 40, 50, 0.08), 0 0 0 1px rgba(255, 255, 255, 0.4) inset',
        pop: '0 24px 64px -16px rgba(11, 27, 36, 0.28)',
        focus: '0 0 0 3px rgba(8, 127, 117, 0.16)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'slide-in-right': {
          from: { transform: 'translateX(16px)', opacity: '0' },
          to: { transform: 'translateX(0)', opacity: '1' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 140ms ease-out',
        'fade-up': 'fade-up 160ms ease-out',
        'slide-in-right': 'slide-in-right 180ms ease-out',
        shimmer: 'shimmer 1.6s infinite',
      },
    },
  },
  plugins: [],
};
