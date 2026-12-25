import { readIntraluPage } from "./adapters/intralu.js"

declare const chrome: any

const allowedOrigins = new Set(["https://venus.leaduni.org", "http://localhost:3000"])

chrome.runtime.onMessageExternal.addListener((message: any, sender: any, sendResponse: (value: unknown) => void) => {
  const senderUrl = sender.url ? new URL(sender.url) : null
  if (!senderUrl || !allowedOrigins.has(senderUrl.origin)) { sendResponse({ ok: false, error: "Origen no autorizado." }); return false }
  if (message?.type === "PING") { sendResponse({ ok: true, version: "0.1.0", capabilities: ["CHECK_INTRALU_TAB", "START_IMPORT"] }); return false }
  if (message?.type === "CHECK_INTRALU_TAB") { sendResponse({ ok: false, status: "popup-required", message: "Abre el popup para comprobar la pestaña activa mediante una acción explícita." }); return false }
  if (message?.type === "START_IMPORT") {
    sendResponse({ ok: false, status: "pending-real-mapping", message: "Abre el popup de la extensión y continúa desde allí. El adaptador de producción aún no está mapeado." })
    return false
  }
  sendResponse({ ok: false, error: "Tipo de mensaje no reconocido." })
  return false
})

chrome.runtime.onMessage.addListener((message: any, _sender: any, sendResponse: (value: unknown) => void) => {
  if (message?.type !== "READ_ACTIVE_INTRALU") return false
  void (async () => {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    const tab = tabs[0]
    if (!tab?.id || !tab.url?.startsWith("https://alumnos.uni.edu.pe/")) { sendResponse({ ok: false, message: "Abre la página de cursos de Intralú en esta pestaña." }); return }
    const granted = await chrome.permissions.contains({ origins: ["https://alumnos.uni.edu.pe/*"] })
    if (!granted) { sendResponse({ ok: false, message: "No se concedió permiso para esta acción." }); return }
    sendResponse(readIntraluPage(tab.url))
  })().catch(() => sendResponse({ ok: false, message: "No se pudo comprobar la pestaña activa." }))
  return true
})
