declare const chrome: any

const statusNode = document.querySelector<HTMLElement>("#status")!
const readButton = document.querySelector<HTMLButtonElement>("#read")!
const cancelButton = document.querySelector<HTMLButtonElement>("#cancel")!
let activeRequestId: string | null = null
let activePort: any = null

function downloadPayload(payload: unknown) {
  const serialized = JSON.stringify(payload, null, 2) ?? "null"
  const url = URL.createObjectURL(new Blob([serialized], { type: "application/json" }))
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = "venus-notas-intralu.json"
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

readButton.addEventListener("click", () => {
  readButton.disabled = true
  statusNode.textContent = "Comprobando Intralú y permiso opcional…"
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs: Array<{ url?: string }>) => {
    if (!tabs[0]?.url?.startsWith("https://alumnos.uni.edu.pe/informacion-academica/cursos")) {
      statusNode.textContent = "Abre la página de cursos de Intralú en esta pestaña."
      readButton.disabled = false
      return
    }
    chrome.permissions.request({ origins: ["https://alumnos.uni.edu.pe/*"] }, (granted: boolean) => {
      if (!granted) {
        statusNode.textContent = "No se concedió el permiso opcional para alumnos.uni.edu.pe."
        readButton.disabled = false
        return
      }
      activeRequestId = crypto.randomUUID()
      cancelButton.hidden = false
      statusNode.textContent = "Leyendo el periodo actual en la pestaña de Intralú…"
      const requestId = activeRequestId
      activePort = chrome.runtime.connect({ name: "POPUP_INTRALU" })
      activePort.onMessage.addListener((result: { type?: string; requestId?: string; ok?: boolean; payload?: unknown; message?: string }) => {
        if (result.requestId !== requestId || result.type !== "POPUP_IMPORT_COMPLETE") return
        if (result?.ok && result.payload) {
          downloadPayload(result.payload)
          statusNode.textContent = "Se descargó el JSON local del periodo actual."
        } else statusNode.textContent = result?.message ?? "No se pudo completar la lectura."
        activeRequestId = null
        activePort = null
        cancelButton.hidden = true
        readButton.disabled = false
      })
      activePort.onDisconnect.addListener(() => {
        if (activeRequestId !== requestId) return
        activeRequestId = null
        activePort = null
        cancelButton.hidden = true
        readButton.disabled = false
        statusNode.textContent = "La lectura se canceló al cerrar el popup. No se guardó nada en Venus."
      })
      activePort.postMessage({ type: "DOWNLOAD_ACTIVE_INTRALU", requestId })
    })
  })
})

cancelButton.addEventListener("click", () => {
  if (!activeRequestId) return
  statusNode.textContent = "Cancelando lectura…"
  activePort?.postMessage({ type: "CANCEL_POPUP_IMPORT", requestId: activeRequestId })
})

document.querySelector<HTMLButtonElement>("#demo")!.addEventListener("click", () => {
  const sample = {
    schemaVersion: 1,
    origen: "demo",
    fechaCaptura: new Date().toISOString(),
    periodos: [{ periodo: "2026-I · demostración", cursos: [{ codigoCurso: "DEMO101", nombre: "Curso de demostración", creditos: 3, estado: "cursando", evaluaciones: [{ codigo: "EP", nota: 12, estado: "registrada" }, { codigo: "EF", nota: null, estado: "pendiente" }] }] }],
  }
  downloadPayload(sample)
  statusNode.textContent = "Se descargó un archivo sintético de demostración. No contiene datos de Intralú."
})
