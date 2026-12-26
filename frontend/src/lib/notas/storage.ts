import type { CourseSimulation, ImportPayload, LocalMeta, LocalState } from "./contracts"

const DB_NAME = "venus-notas-local"
const DB_VERSION = 1
const STORES = { importState: "importState", simulations: "simulations", meta: "meta" } as const

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB no está disponible en este navegador."))
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORES.importState)) db.createObjectStore(STORES.importState)
      if (!db.objectStoreNames.contains(STORES.simulations)) db.createObjectStore(STORES.simulations, { keyPath: "codigoCurso" })
      if (!db.objectStoreNames.contains(STORES.meta)) db.createObjectStore(STORES.meta)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("No se pudo abrir el almacenamiento local."))
  })
}

export async function readLocalState(): Promise<LocalState> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(Object.values(STORES), "readonly")
    const importRequest = tx.objectStore(STORES.importState).get("current")
    const simulationsRequest = tx.objectStore(STORES.simulations).getAll()
    const metaRequest = tx.objectStore(STORES.meta).get("current")
    tx.oncomplete = () => { db.close(); resolve({ importState: (importRequest.result as ImportPayload | undefined) ?? null, simulations: (simulationsRequest.result as CourseSimulation[]) ?? [], meta: (metaRequest.result as LocalMeta | undefined) ?? null }) }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error("No se pudo leer el almacenamiento local.")) }
  })
}

export async function saveImportState(payload: ImportPayload, meta: LocalMeta): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORES.importState, STORES.meta], "readwrite")
    tx.objectStore(STORES.importState).put(payload, "current")
    tx.objectStore(STORES.meta).put(meta, "current")
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error("No se pudo guardar el respaldo local.")) }
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Se canceló el guardado local.")) }
  })
}

export async function saveSimulation(simulation: CourseSimulation): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.simulations, "readwrite")
    tx.objectStore(STORES.simulations).put(simulation)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error("No se pudo guardar la simulación.")) }
  })
}

export async function deleteSimulation(code: string): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.simulations, "readwrite")
    tx.objectStore(STORES.simulations).delete(code)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error("No se pudo restaurar la simulación.")) }
  })
}

export async function clearLocalState(): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(Object.values(STORES), "readwrite")
    Object.values(STORES).forEach((store) => tx.objectStore(store).clear())
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error("No se pudo borrar el almacenamiento local.")) }
  })
}
