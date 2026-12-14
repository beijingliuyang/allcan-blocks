import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://allcan.dev",
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
});
