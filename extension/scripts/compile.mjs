import { access } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const candidates = [
  resolve(root, "node_modules/typescript/bin/tsc"),
  resolve(root, "../frontend/node_modules/typescript/bin/tsc"),
]
let compiler
for (const candidate of candidates) {
  try { await access(candidate); compiler = candidate; break } catch { /* check next workspace location */ }
}
if (!compiler) throw new Error("TypeScript no está instalado. Ejecuta npm ci en extension/.")
const result = spawnSync(process.execPath, [compiler, "-p", resolve(root, "tsconfig.json")], { stdio: "inherit" })
process.exitCode = result.status ?? 1
