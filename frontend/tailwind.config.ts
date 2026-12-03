import type { Config } from "tailwindcss";

/**
 * VoxPrep AI design tokens: light theme only.
 * Brand blue (#4F83E8) is used for fills/accents; darker "strong"/"ink" shades exist so white-on-blue
 * button text and blue link text meet WCAG AA (≥ 4.5:1).
 */
const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "Inter", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      colors: {
        primary: {
          DEFAULT: "#4F83E8", // brand: icons, progress, focus rings, charts
          strong: "#3B70DA", // solid buttons (white text 4.65:1)
          hover: "#3468D4",
          ink: "#2F62CC", // blue text / links (≥ 4.9:1 on white & soft)
          secondary: "#78A7F5",
          soft: "#EAF2FF", // light blue surface (active nav, selected rows)
          tint: "#DCE9FF", // soft accent (badges, chart fills)
        },
        success: { DEFAULT: "#16A34A", ink: "#15803D", soft: "#F0FDF4" },
        warning: { DEFAULT: "#D97706", ink: "#B45309", soft: "#FFFBEB" },
        danger: { DEFAULT: "#DC2626", hover: "#B91C1C", soft: "#FEF2F2" },
        surface: {
          canvas: "var(--bg-canvas)",
          card: "var(--bg-card)",
          elevated: "var(--bg-elevated)",
          inset: "var(--bg-inset)",
        },
        borderc: {
          DEFAULT: "var(--border-color)",
          strong: "var(--border-strong)",
        },
        content: {
          primary: "var(--text-primary)",
          secondary: "var(--text-secondary)",
          muted: "var(--text-muted)",
          faint: "var(--text-faint)",
        },
      },
      borderRadius: {
        card: "14px",
        control: "10px",
      },
      boxShadow: {
        card: "0 1px 2px rgba(15, 23, 42, 0.04), 0 1px 1px rgba(15, 23, 42, 0.02)",
        pop: "0 12px 32px -12px rgba(15, 23, 42, 0.18), 0 2px 6px rgba(15, 23, 42, 0.06)",
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem" }],
      },
    },
  },
  plugins: [],
};

export default config;
