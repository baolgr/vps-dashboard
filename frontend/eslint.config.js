import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

const only = (folder, forbidden, message) => ({
  files: [`src/${folder}/**`],
  rules: { "no-restricted-imports": ["error", { patterns: [{ regex: forbidden, message }] }] },
});

export default defineConfig([
  globalIgnores(["dist", "src/api/types.ts"]),
  js.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: { parserOptions: { projectService: true } },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      // Only the letters of the sign of the city are taken one by one.
      "@typescript-eslint/no-misused-spread": ["error", { allow: ["string"] }],
      // The other rules of this plugin are about the compiler of React, that Preact does not use.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  only("pages", "^\\./", "A page never imports another page."),
  only("model", "pages/|app/|\\.tsx$", "The logic does not know how it is shown."),
]);
