import type { Config } from "tailwindcss";

/**
 * VoxPrep AI design tokens. Every colour resolves to a CSS variable defined for both themes in
 * src/app/theme.css (light on :root, dark on :root.dark), so components never need `dark:` variants.
 */
const v = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`;

const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "Inter", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
        hand: ["var(--font-hand)", "Caveat", "Segoe Print", "Bradley Hand", "cursive"],
      },
      colors: {
        primary: {
          DEFAULT: v("primary"),
          secondary: v("primary-2"),
          strong: v("primary-strong"),
          hover: v("primary-hover"),
          fg: v("primary-fg"),
          ink: v("primary-ink"),
          soft: v("primary-soft"),
          tint: v("primary-tint"),
        },
        success: { DEFAULT: v("success"), ink: v("success-ink"), soft: v("success-soft"), line: v("success-line") },
        warning: { DEFAULT: v("warning"), ink: v("warning-ink"), soft: v("warning-soft"), line: v("warning-line") },
        danger: {
          DEFAULT: v("danger"),
          hover: v("danger-hover"),
          fg: v("danger-fg"),
          ink: v("danger-ink"),
          soft: v("danger-soft"),
          line: v("danger-line"),
        },
        accent: {
          DEFAULT: v("accent"),
          strong: v("accent-strong"),
          ink: v("accent-ink"),
          soft: v("accent-soft"),
          tint: v("accent-tint"),
        },
        note: v("note"),
        overlay: v("overlay"),
        surface: {
          canvas: v("canvas"),
          card: v("card"),
          elevated: v("elevated"),
          inset: v("inset"),
        },
        borderc: {
          DEFAULT: v("border"),
          strong: v("border-strong"),
          control: v("control"),
        },
        content: {
          primary: v("text"),
          secondary: v("text-2"),
          muted: v("text-muted"),
          faint: v("text-faint"),
        },
      },
      borderRadius: {
        card: "16px",
        control: "11px",
        input: "10px",
        modal: "18px",
      },
      boxShadow: {
        card: "0 1px 2px rgb(21 24 39 / 0.05), 0 1px 1px rgb(21 24 39 / 0.03)",
        "card-hover": "0 14px 32px -16px rgb(49 85 184 / 0.28), 0 4px 10px -6px rgb(109 69 217 / 0.18)",
        pop: "0 24px 56px -20px rgb(0 0 0 / 0.38), 0 2px 8px rgb(0 0 0 / 0.08)",
        glow: "var(--glow-brand)",
      },
      backgroundImage: {
        brand: "var(--grad-brand)",
        "brand-strong": "var(--grad-brand-strong)",
        "brand-soft": "var(--grad-brand-soft)",
      },
      transitionTimingFunction: {
        spring: "cubic-bezier(0.34, 1.56, 0.64, 1)",
      },
    },
  },
  plugins: [],
};

export default config;
