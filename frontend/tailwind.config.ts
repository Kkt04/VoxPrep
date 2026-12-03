import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Geist", "Inter", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "Roboto", "sans-serif"],
        serif: ["Playfair Display", "Georgia", "Cambria", "serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      colors: {
        brand: {
          DEFAULT: "#286FEC",
          hover: "#1D5FD4",
          navy: "#0D1B3E",
          ice: "#DCE8F8",
        },
        surface: {
          canvas: "var(--bg-canvas)",
          card: "var(--bg-card)",
          elevated: "var(--bg-elevated)",
          inset: "var(--bg-inset)",
          navy: "var(--bg-navy)",
          ice: "var(--bg-ice)",
        },
        borderc: {
          DEFAULT: "var(--border-color)",
          strong: "var(--border-strong)",
        },
        content: {
          primary: "var(--text-primary)",
          secondary: "var(--text-secondary)",
          muted: "var(--text-muted)",
        },
      },
    },
  },
  plugins: [],
};

export default config;
