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
        card: "14px",
        control: "10px",
      },
      boxShadow: {
        card: "0 1px 2px rgb(15 23 42 / 0.05)",
        pop: "0 16px 40px -16px rgb(0 0 0 / 0.35), 0 2px 6px rgb(0 0 0 / 0.08)",
      },
    },
  },
  plugins: [],
};

export default config;
