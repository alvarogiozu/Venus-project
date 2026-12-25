declare const chrome: any

const statusNode = document.querySelector<HTMLElement>("#status")!
document.querySelector<HTMLButtonElement>("#read")!.addEventListener("click", () => {
  statusNode.textContent = "Comprobando la pestaña activa…"
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs: Array<{ url?: string }>) => {
    if (!tabs[0]?.url?.startsWith("https://alumnos.uni.edu.pe/")) {
      statusNode.textContent = "Abre la página de cursos de Intralú en esta pestaña."
      return
    }
    chrome.permissions.request({ origins: ["https://alumnos.uni.edu.pe/*"] }, (granted: boolean) => {
      if (!granted) { statusNode.textContent = "No se concedió permiso para esta acción."; return }
      chrome.runtime.sendMessage({ type: "READ_ACTIVE_INTRALU" }, (result: { message?: string; status?: string } | undefined) => {
        statusNode.textContent = result?.message ?? (result?.status === "pending-real-mapping" ? "Adaptador pendiente de mapeo real." : "No se pudo comprobar la pestaña.")
      })
    })
  })
})

document.querySelector<HTMLButtonElement>("#demo")!.addEventListener("click", () => {
  const sample = {
    schemaVersion: 1,
    origen: "demo",
    fechaCaptura: new Date().toISOString(),
    periodos: [{ periodo: "2026-I · demostración", cursos: [{ codigoCurso: "DEMO101", nombre: "Curso de demostración", creditos: 3, estado: "cursando", evaluaciones: [{ codigo: "EP", nota: 12, estado: "registrada" }, { codigo: "EF", nota: null, estado: "pendiente" }] }] }],
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(sample, null, 2)], { type: "application/json" }))
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = "venus-notas-demo.json"
  anchor.click()
  URL.revokeObjectURL(url)
  statusNode.textContent = "Se descargó un archivo sintético de demostración. No contiene datos de Intralú."
})
