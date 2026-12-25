import { BACKUP_SCHEMA_VERSION, normalizeCourseCode, validateFormula, validateImportPayload, type CourseSimulation, type ImportPayload, type LocalMeta } from "./contracts"

interface BackupPayload { schemaVersion: number; importState: ImportPayload | null; simulations: CourseSimulation[]; meta: LocalMeta | null }
interface EncryptedEnvelope { format: "venus-notas-encrypted"; version: 1; iterations: number; salt: string; iv: string; ciphertext: string }

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const toBase64 = (bytes: Uint8Array) => {
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(binary)
}
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

export function createBackupPayload(importState: ImportPayload | null, simulations: CourseSimulation[], meta: LocalMeta | null): BackupPayload {
  return { schemaVersion: BACKUP_SCHEMA_VERSION, importState, simulations, meta }
}

export async function exportBackup(payload: BackupPayload, passphrase?: string): Promise<string> {
  const plain = encoder.encode(JSON.stringify(payload))
  if (!passphrase) return JSON.stringify(payload, null, 2)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const iterations = 210_000
  const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"])
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt"])
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain)
  return JSON.stringify({ format: "venus-notas-encrypted", version: 1, iterations, salt: toBase64(salt), iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) } satisfies EncryptedEnvelope, null, 2)
}

export async function importBackup(text: string, passphrase?: string): Promise<BackupPayload> {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error("El archivo no contiene JSON válido.") }
  if (!isRecord(parsed)) throw new Error("El respaldo no tiene el formato esperado.")
  if (parsed.format === "venus-notas-encrypted") {
    const envelope = parsed as unknown as EncryptedEnvelope
    if (!passphrase) throw new Error("Ingresa la frase de paso del respaldo cifrado.")
    if (envelope.version !== 1 || !Number.isInteger(envelope.iterations) || envelope.iterations < 100_000 || envelope.iterations > 1_000_000) throw new Error("Los parámetros de cifrado no son válidos.")
    const salt = fromBase64(envelope.salt)
    const iv = fromBase64(envelope.iv)
    if (salt.byteLength !== 16 || iv.byteLength !== 12 || !envelope.ciphertext) throw new Error("El respaldo cifrado está incompleto.")
    const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"])
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: envelope.iterations, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, ["decrypt"])
    try {
      const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, fromBase64(envelope.ciphertext))
      parsed = JSON.parse(decoder.decode(decrypted))
    } catch {
      throw new Error("No se pudo descifrar el respaldo. Revisa la frase de paso.")
    }
  }
  if (!isRecord(parsed) || parsed.schemaVersion !== BACKUP_SCHEMA_VERSION || !Array.isArray(parsed.simulations)) throw new Error("La versión del respaldo no es compatible.")
  const payload = parsed as Record<string, unknown>
  const rawSimulations = payload.simulations as unknown[]
  let importState: ImportPayload | null = null
  if (payload.importState !== null) {
    const validation = validateImportPayload(payload.importState)
    if (!validation.ok || !validation.value) throw new Error(validation.errors.join(" "))
    importState = validation.value
  }
  const simulations: CourseSimulation[] = rawSimulations.flatMap((raw): CourseSimulation[] => {
    if (!isRecord(raw) || typeof raw.codigoCurso !== "string" || typeof raw.periodo !== "string" || typeof raw.updatedAt !== "string" || Number.isNaN(Date.parse(raw.updatedAt))) return []
    const formula = validateFormula(raw.formula)
    if (!formula || formula.codigoCurso !== normalizeCourseCode(raw.codigoCurso) || typeof raw.meta !== "number" || !Number.isFinite(raw.meta) || raw.meta < 0 || raw.meta > formula.escalaMax || !isRecord(raw.notasHipoteticas)) return []
    const notasHipoteticas = Object.fromEntries(Object.entries(raw.notasHipoteticas).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] >= 0 && entry[1] <= formula.escalaMax))
    return [{ codigoCurso: normalizeCourseCode(raw.codigoCurso), periodo: raw.periodo, formula, notasHipoteticas, meta: raw.meta, updatedAt: raw.updatedAt }]
  })
  const meta = isRecord(payload.meta) && typeof payload.meta.ultimaActualizacion === "string" && ["extension", "paste", "file", "demo"].includes(String(payload.meta.origen))
    ? { ultimaActualizacion: payload.meta.ultimaActualizacion, origen: payload.meta.origen as LocalMeta["origen"] }
    : null
  return { schemaVersion: BACKUP_SCHEMA_VERSION, importState, simulations, meta }
}
