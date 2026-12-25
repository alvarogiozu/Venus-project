export interface AdapterResult {
  ok: boolean
  status: "pending-real-mapping" | "unsupported-page"
  message: string
}

/**
 * Adapter deliberately does not inspect production DOM until an anonymized
 * real-page sample has been reviewed and mapped. It must only run after a
 * student gesture and must never read credentials or browser session data.
 */
export function readIntraluPage(url: string): AdapterResult {
  if (new URL(url).origin !== "https://alumnos.uni.edu.pe") {
    return { ok: false, status: "unsupported-page", message: "La pestaña activa no pertenece a alumnos.uni.edu.pe." }
  }
  return { ok: false, status: "pending-real-mapping", message: "El adaptador real está pendiente del mapeo del HTML anonimizado de Intralú." }
}
