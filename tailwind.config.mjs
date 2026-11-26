const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import("tailwindcss").Config} */
const config = {
  darkMode: "class",
  content: ["./src/app/**/*.{ts,tsx}", "./src/components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: token("paper"),
        surface: token("surface"),
        sunk: token("sunk"),
        line: token("line"),
        ink: token("ink"),
        muted: token("muted"),
        accent: token("accent"),
        ok: token("ok"),
        bad: token("bad"),
      },
      keyframes: {
        rise: { "0%": { transform: "translateY(4px)", opacity: "0" }, "100%": { transform: "none", opacity: "1" } },
      },
      animation: { rise: "rise .2s ease-out" },
    },
  },
  plugins: [],
};

export default config;
