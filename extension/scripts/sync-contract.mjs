import { copyFile, mkdir } from "node:fs/promises"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "../..")
const target = resolve(root, "extension/src/shared")
await mkdir(target, { recursive: true })
await copyFile(resolve(root, "frontend/src/lib/notas/contracts.ts"), resolve(target, "contracts.ts"))
