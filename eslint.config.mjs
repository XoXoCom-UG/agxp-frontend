import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Claude Code worktrees: other checkouts of this repo, each with its own
    // .next build output. Linting them reported thousands of errors in
    // generated code that is not part of this tree.
    ".claude/**",
    // The native app shell (Capacitor): its own package, and android/ holds
    // generated Gradle and web-runtime files.
    "mobile/**",
  ]),
]);

export default eslintConfig;
