import tailwindcssAnimate from 'tailwindcss-animate'

const config = {
  // Dark mode is opt-in and class-driven: the `dark` class is put on <html>
  // while a member-app (/app) surface is mounted, so the bright theme stays the
  // default everywhere else (admin workspace, auth and legal pages). Appending
  // the class by hand keeps the user's choice authoritative instead of letting
  // the OS preference flip the app under them.
  darkMode: ['class'],
  // Every source file has to be scanned. Tailwind tree-shakes the custom
  // classes declared in `@layer components` (src/index.css) against these
  // globs, so a directory missing here silently deletes real CSS in
  // production — e.g. `.chat-shell` (used only by src/layouts/ChatLayout.jsx)
  // and `.keyboard-open` (toggled from src/hooks/useViewportInsets.js) were
  // dropped, which let the chat column grow without a height limit and pushed
  // the message composer off-screen after a few messages.
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'Noto Sans', 'sans-serif', 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol', 'Noto Color Emoji'],
        mono: ['Consolas', 'Monaco', 'Courier New', 'monospace'],
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      colors: {
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        badge: {
          blue: "hsl(var(--badge-blue))",
          gold: "hsl(var(--badge-gold))",
        },
        // The vibrant accent ramp of the bright design system. Decorative
        // surfaces, glows and background washes draw from these; text still
        // resolves to the AA-safe `foreground` / `*-text` tokens above.
        bright: {
          orange: "hsl(var(--bright-orange))",
          yellow: "hsl(var(--bright-yellow))",
          red: "hsl(var(--bright-red))",
          blue: "hsl(var(--bright-blue))",
          green: "hsl(var(--bright-green))",
          violet: "hsl(var(--bright-violet))",
          purple: "hsl(var(--bright-purple))",
        },
      },
      textColor: {
        'font-primary': 'var(--font-color-primary, #1f2937)',
        'font-secondary': 'var(--font-color-secondary, #4b5563)',
        'font-accent': 'var(--font-color-accent, #3b82f6)',
        'font-muted': 'var(--font-color-muted, #9ca3af)',
        // `--primary` / `--destructive` are *surfaces* (buttons, chat bubbles,
        // nav pills) whose foreground is white — as text they are far too dark
        // to read, most severely in the dark theme (2.0:1 and 1.8:1). Mapping
        // only DEFAULT here keeps `text-primary-foreground` and every `/opacity`
        // modifier intact while making all existing `text-primary` /
        // `text-destructive` call sites inherit the readable variant declared
        // in src/index.css.
        primary: { DEFAULT: 'hsl(var(--primary-text))' },
        destructive: { DEFAULT: 'hsl(var(--destructive-text))' },
      },
    },
  },
  plugins: [tailwindcssAnimate],
}

export default config
