// @ts-check
import react from "@astrojs/react"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "astro/config"

export default defineConfig({
  site: "https://motif.yosofbadr.com",
  server: { port: 4717 },
  devToolbar: { enabled: false },
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    // Astro's own copies go into the build. Otherwise Node finds older ones in ../node_modules, and the build fails.
    environments: {
      prerender: { resolve: { noExternal: ["cookie", "picomatch"] } },
    },
  },
})
