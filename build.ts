import { build } from "bun"

const result = await build({
  entrypoints: ["./src/index.ts"],
  outdir: "./dist",
  format: "esm",
  target: "node",
  external: ["@opencode-ai/plugin", "@opencode-ai/sdk"],
})

if (!result.success) {
  console.error("Build failed:", result.logs)
  process.exit(1)
}
console.log("Build succeeded")
