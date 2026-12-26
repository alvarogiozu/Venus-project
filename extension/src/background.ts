import { collectIntraluImport, type IntraluScope } from "./adapters/intralu.js"

declare const chrome: any

const allowedOrigins = new Set(["https://venus.leaduni.org", "http://localhost:3000"])
const imports = new Map<string, { tabId: number; port: any }>()
const popupImports = new Map<string, number>()
const cancelledPopupImports = new Set<string>()

function senderAllowed(sender: { url?: string }): boolean {
  if (!sender.url) return false
  try { return allowedOrigins.has(new URL(sender.url).origin) } catch { return false }
}

chrome.runtime.onMessageExternal.addListener((message: any, sender: any, sendResponse: (value: unknown) => void) => {
  if (!senderAllowed(sender)) { sendResponse({ ok: false, error: "Origen no autorizado." }); return false }
  if (message?.type === "PING") { sendResponse({ ok: true, version: "0.1.0", capabilities: ["CHECK_INTRALU_TAB", "START_IMPORT", "CANCEL_IMPORT"] }); return false }
  if (message?.type === "CHECK_INTRALU_TAB") { sendResponse({ ok: true, popupRequiredForPermission: true }); return false }
  if (message?.type === "START_IMPORT") { sendResponse({ ok: false, code: "USE_EXTERNAL_PORT", message: "Inicia la importación desde la interfaz de Venus para recibir progreso y poder cancelarla." }); return false }
  sendResponse({ ok: false, error: "Tipo de mensaje no reconocido." })
  return false
})

chrome.runtime.onConnectExternal.addListener((port: any) => {
  if (!senderAllowed(port.sender ?? {})) { port.disconnect(); return }
  let activeRequestId: string | undefined

  port.onMessage.addListener(async (message: any) => {
    if (message?.type === "CANCEL_IMPORT") {
      const active = activeRequestId ? imports.get(activeRequestId) : undefined
      if (active) {
        const requestId = activeRequestId
        await chrome.scripting.executeScript({
          target: { tabId: active.tabId },
          world: "ISOLATED",
          func: (id: string) => window.postMessage({ source: "VENUS_NOTAS", type: "CANCEL_IMPORT", requestId: id }, location.origin),
          args: [requestId],
        }).catch(() => undefined)
      }
      return
    }
    if (message?.type !== "START_IMPORT" || activeRequestId) return
    const scope: IntraluScope = message.scope === "current" ? "current" : "history"
    const permission = await chrome.permissions.contains({ origins: ["https://alumnos.uni.edu.pe/*"] })
    if (!permission) { port.postMessage({ type: "IMPORT_ERROR", code: "PERMISSION_REQUIRED", message: "Abre el popup de la extensión y concede el permiso opcional solo después de confirmar." }); return }
    const tabs = await chrome.tabs.query({ url: "https://alumnos.uni.edu.pe/informacion-academica/cursos*" })
    const tab = tabs.find((candidate: { id?: number; url?: string }) => typeof candidate.id === "number" && candidate.url?.startsWith("https://alumnos.uni.edu.pe/"))
    if (!tab?.id) { port.postMessage({ type: "IMPORT_ERROR", code: "INTRALU_TAB_REQUIRED", message: "Abre sesión manualmente en Intralú y vuelve a iniciar la importación." }); return }
    const requestId = crypto.randomUUID()
    activeRequestId = requestId
    imports.set(requestId, { tabId: tab.id, port })
    port.postMessage({ type: "IMPORT_STARTED", requestId })
    try {
      const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "ISOLATED", func: collectIntraluImport, args: [scope, requestId] })
      const payload = results?.[0]?.result
      if (!payload || payload.schemaVersion !== 1 || payload.origen !== "extension" || !Array.isArray(payload.periodos)) throw new Error("IMPORT_FAILED")
      port.postMessage({ type: "IMPORT_COMPLETE", requestId, payload })
    } catch (error) {
      const code = error instanceof Error && ["SESSION_EXPIRED", "CSRF_EXPIRED", "PERMISSION_REQUIRED", "INTRALU_TAB_REQUIRED", "HTML_UNRECOGNIZED", "IMPORT_CANCELLED"].includes(error.message) ? error.message : "IMPORT_FAILED"
      const messages: Record<string, string> = {
        SESSION_EXPIRED: "La sesión de Intralú expiró. Vuelve a iniciar sesión manualmente.",
        CSRF_EXPIRED: "La validación de Intralú expiró. Recarga la página e inténtalo de nuevo.",
        PERMISSION_REQUIRED: "Falta el permiso opcional para alumnos.uni.edu.pe.",
        INTRALU_TAB_REQUIRED: "Abre la página de cursos de Intralú en una pestaña.",
        HTML_UNRECOGNIZED: "La estructura de cursos de Intralú no coincide con el contrato esperado.",
        IMPORT_CANCELLED: "Importación cancelada. No se guardó nada en Venus.",
        IMPORT_FAILED: "No se pudo completar la importación. Puedes volver a intentarlo.",
      }
      port.postMessage({ type: "IMPORT_ERROR", requestId, code, message: messages[code] })
    } finally {
      imports.delete(requestId)
      activeRequestId = undefined
    }
  })

  port.onDisconnect.addListener(() => {
    if (!activeRequestId) return
    const active = imports.get(activeRequestId)
    if (!active) return
    void chrome.scripting.executeScript({
      target: { tabId: active.tabId },
      world: "ISOLATED",
      func: (id: string) => window.postMessage({ source: "VENUS_NOTAS", type: "CANCEL_IMPORT", requestId: id }, location.origin),
      args: [activeRequestId],
    }).catch(() => undefined)
  })
})

chrome.runtime.onConnect.addListener((port: any) => {
  if (port.name !== "POPUP_INTRALU") return
  let requestId: string | undefined
  let tabId: number | undefined
  let cancelled = false
  const cancelRead = () => {
    cancelled = true
    if (requestId && tabId !== undefined) {
      void chrome.scripting.executeScript({
        target: { tabId },
        world: "ISOLATED",
        func: (id: string) => window.postMessage({ source: "VENUS_NOTAS", type: "CANCEL_IMPORT", requestId: id }, location.origin),
        args: [requestId],
      }).catch(() => undefined)
    }
  }

  port.onMessage.addListener(async (message: any) => {
    if (message?.type === "CANCEL_POPUP_IMPORT") { cancelRead(); return }
    if (message?.type !== "DOWNLOAD_ACTIVE_INTRALU" || typeof message.requestId !== "string" || requestId) return
    requestId = message.requestId
    try {
      const permission = await chrome.permissions.contains({ origins: ["https://alumnos.uni.edu.pe/*"] })
      if (cancelled) return
      if (!permission) throw new Error("PERMISSION_REQUIRED")
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      if (cancelled) return
      const tab = tabs[0]
      if (!tab?.id || !tab.url?.startsWith("https://alumnos.uni.edu.pe/informacion-academica/cursos")) throw new Error("INTRALU_TAB_REQUIRED")
      tabId = tab.id
      const results = await chrome.scripting.executeScript({ target: { tabId }, world: "ISOLATED", func: collectIntraluImport, args: ["current", requestId] })
      if (cancelled) return
      const payload = results?.[0]?.result
      if (!payload || payload.schemaVersion !== 1 || payload.origen !== "extension" || !Array.isArray(payload.periodos)) throw new Error("IMPORT_FAILED")
      port.postMessage({ type: "POPUP_IMPORT_COMPLETE", requestId, ok: true, payload })
    } catch (error) {
      if (cancelled) return
      const code = error instanceof Error && ["PERMISSION_REQUIRED", "INTRALU_TAB_REQUIRED", "SESSION_EXPIRED", "CSRF_EXPIRED", "HTML_UNRECOGNIZED"].includes(error.message) ? error.message : "IMPORT_FAILED"
      const messages: Record<string, string> = {
        PERMISSION_REQUIRED: "Concede el permiso opcional desde el popup.",
        INTRALU_TAB_REQUIRED: "Abre la página de cursos de Intralú en esta pestaña.",
        SESSION_EXPIRED: "La sesión de Intralú expiró. Vuelve a iniciar sesión manualmente.",
        CSRF_EXPIRED: "La validación de Intralú expiró. Recarga la página e inténtalo de nuevo.",
        HTML_UNRECOGNIZED: "La estructura de cursos de Intralú no coincide con el contrato esperado.",
        IMPORT_FAILED: "No se pudo completar la lectura. Puedes volver a intentarlo.",
      }
      port.postMessage({ type: "POPUP_IMPORT_COMPLETE", requestId, ok: false, code, message: messages[code] })
    }
  })

  port.onDisconnect.addListener(cancelRead)
})

chrome.runtime.onMessage.addListener((message: any, _sender: any, sendResponse: (value: unknown) => void) => {
  if (message?.type === "LOCAL_IMPORT_PROGRESS" && typeof message.requestId === "string") {
    const active = imports.get(message.requestId)
    if (active) active.port.postMessage({ type: "IMPORT_PROGRESS", requestId: message.requestId, periodo: String(message.periodo ?? ""), cursoActual: String(message.cursoActual ?? ""), completados: Number(message.completados ?? 0), total: Number(message.total ?? 0) })
    return false
  }
  if (message?.type === "CANCEL_POPUP_IMPORT" && typeof message.requestId === "string") {
    const tabId = popupImports.get(message.requestId)
    if (tabId !== undefined) {
      void chrome.scripting.executeScript({
        target: { tabId },
        world: "ISOLATED",
        func: (id: string) => window.postMessage({ source: "VENUS_NOTAS", type: "CANCEL_IMPORT", requestId: id }, location.origin),
        args: [message.requestId],
      }).catch(() => undefined)
    } else cancelledPopupImports.add(message.requestId)
    sendResponse({ ok: true })
    return false
  }
  if (message?.type === "DOWNLOAD_ACTIVE_INTRALU" && typeof message.requestId === "string") {
    void (async () => {
      const permission = await chrome.permissions.contains({ origins: ["https://alumnos.uni.edu.pe/*"] })
      if (!permission) { sendResponse({ ok: false, code: "PERMISSION_REQUIRED", message: "Concede el permiso opcional desde el popup." }); return }
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      const tab = tabs[0]
      if (!tab?.id || !tab.url?.startsWith("https://alumnos.uni.edu.pe/informacion-academica/cursos")) {
        sendResponse({ ok: false, code: "INTRALU_TAB_REQUIRED", message: "Abre la página de cursos de Intralú en esta pestaña." })
        return
      }
      popupImports.set(message.requestId, tab.id)
      try {
        if (cancelledPopupImports.has(message.requestId)) throw new Error("IMPORT_CANCELLED")
        const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "ISOLATED", func: collectIntraluImport, args: ["current", message.requestId] })
        const payload = results?.[0]?.result
        if (!payload || payload.schemaVersion !== 1 || payload.origen !== "extension" || !Array.isArray(payload.periodos)) throw new Error("IMPORT_FAILED")
        sendResponse({ ok: true, payload })
      } catch (error) {
        const code = error instanceof Error && ["SESSION_EXPIRED", "CSRF_EXPIRED", "HTML_UNRECOGNIZED", "IMPORT_CANCELLED"].includes(error.message) ? error.message : "IMPORT_FAILED"
        sendResponse({ ok: false, code, message: code === "SESSION_EXPIRED" ? "La sesión de Intralú expiró. Vuelve a iniciar sesión manualmente." : code === "CSRF_EXPIRED" ? "La validación de Intralú expiró. Recarga la página e inténtalo de nuevo." : code === "IMPORT_CANCELLED" ? "Lectura cancelada." : "No se pudo leer la página de Intralú." })
      } finally {
        popupImports.delete(message.requestId)
        cancelledPopupImports.delete(message.requestId)
      }
    })().catch(() => sendResponse({ ok: false, code: "IMPORT_FAILED", message: "No se pudo comprobar la pestaña ni iniciar la lectura." }))
    return true
  }
  if (message?.type !== "READ_ACTIVE_INTRALU") return false
  void (async () => {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    const tab = tabs[0]
    if (!tab?.url?.startsWith("https://alumnos.uni.edu.pe/")) { sendResponse({ ok: false, message: "Abre la página de cursos de Intralú en esta pestaña." }); return }
    const granted = await chrome.permissions.contains({ origins: ["https://alumnos.uni.edu.pe/*"] })
    sendResponse({ ok: true, permissionGranted: granted, message: granted ? "Permiso opcional disponible. Regresa a Venus para iniciar la importación." : "La pestaña está abierta. Confirma el permiso opcional desde el popup." })
  })().catch(() => sendResponse({ ok: false, message: "No se pudo comprobar la pestaña activa." }))
  return true
})
