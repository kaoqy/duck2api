'use strict';

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        bg: '#f5f7fa',
        surface: '#ffffff',
        'surface-2': '#f8fafc',
        'surface-3': '#f1f5f9',
        overlay: 'rgba(15, 23, 42, 0.45)',
        line: '#e5e7eb',
        'line-strong': '#cbd5e1',
        fg: '#0f172a',
        muted: '#64748b',
        faint: '#94a3b8',
        accent: {
          DEFAULT: '#2563eb',
          50: '#eff6ff',
          100: '#dbeafe',
          200: '#bfdbfe',
          300: '#93c5fd',
          fg: '#ffffff',
        },
        success: { DEFAULT: '#16a34a', soft: '#ecfdf5' },
        danger: { DEFAULT: '#dc2626', soft: '#fef2f2' },
        warn: { DEFAULT: '#d97706', soft: '#fffbeb' },
        info: { DEFAULT: '#0284c7', soft: '#f0f9ff' },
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
        xl: '12px',
        '2xl': '16px',
      },
      fontWeight: {
        normal: '400',
        medium: '500',
        semibold: '600',
        bold: '700',
      },
      boxShadow: {
        card: '0 1px 2px 0 rgba(16, 24, 40, 0.04)',
        pop: '0 16px 40px -12px rgba(16, 24, 40, 0.25)',
        focus: '0 0 0 3px rgba(37, 99, 235, 0.18)',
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
