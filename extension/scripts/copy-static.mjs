import { copyFile, mkdir } from "node:fs/promises"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const dist = resolve(root, "dist")
await mkdir(dist, { recursive: true })
await copyFile(resolve(root, "manifest.json"), resolve(dist, "manifest.json"))
await copyFile(resolve(root, "popup.html"), resolve(dist, "popup.html"))
await copyFile(resolve(root, "popup.css"), resolve(dist, "popup.css"))
