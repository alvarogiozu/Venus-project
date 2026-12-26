// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { collectIntraluImport } from "../src/adapters/intralu"

const syntheticHtml = readFileSync(resolve(process.cwd(), "tests/fixtures/intralu-courses.html"), "utf8")

const jsonResponse = (value: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  redirected: false,
  url: "https://alumnos.uni.edu.pe/informacion-academica/cursos/notas",
  json: async () => value,
})

function installEnvironment(fetcher: typeof fetch) {
  vi.stubGlobal("location", { origin: "https://alumnos.uni.edu.pe" })
  vi.stubGlobal("fetch", fetcher)
}

afterEach(() => {
  Reflect.deleteProperty(document, "cookie")
  vi.unstubAllGlobals()
})

describe("adaptador real de Intralú", () => {
  it("mapea HTML sintético, KPI y horario con rowspan sin desplazar el día", async () => {
    let notesRequest: RequestInit | undefined
    Object.defineProperty(document, "cookie", { configurable: true, value: "XSRF-TOKEN=SYNTHETIC_CSRF_SENTINEL" })
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith("/informacion-academica/cursos")) return { ...jsonResponse({}), text: async () => syntheticHtml } as Response
      if (url.endsWith("/notas")) notesRequest = init
      if (url.endsWith("/notas")) return jsonResponse({
        data: [{ camnot: 1, descripcion: "PRACTICA 1", nota: "14", reclamo: "15", fecha_registro_acta: "26/04/2026", flgnot: false, nrodoc: "SYNTHETIC_PRIVATE_SENTINEL", anonimo: "DISCARD", examen: "DISCARD" }],
        formulas: { practicas: "(N1 + N2 + N3 + N4 - MIN(N1, N2, N3, N4))/3", teoria: "( PP + EP + 2.EF )/ 4" },
        promedios: { promedio_final: "14.2" },
      }) as Response
      return jsonResponse({ estadisticas: { cantidad_clases: 42, cantidad_clases_registradas: 33, cantidad_asistencias: 32 } }) as Response
    })
    installEnvironment(fetcher as typeof fetch)

    const payload = await collectIntraluImport("current", "synthetic-request")
    const course = payload.periodos[0].cursos[0] as { nombre: string; rawFormulas: { teoria: string }; evaluaciones: Array<{ codigo: string; reclamo?: number }>; asistencia: { cantidadAsistencias: number } }
    expect(payload.periodoActual).toBe("20262")
    expect(payload.periodos[0].kpis).toMatchObject({ promedioPeriodo: 12.883, creditosLlevados: 18 })
    expect(payload.periodos[0].horarioEstado).toBe("ready")
    expect(course.nombre).toBe("ECONOMÍA GENERAL")
    expect(course.rawFormulas.teoria).toContain("2.EF")
    expect(course.evaluaciones[0]).toMatchObject({ codigo: "N1", reclamo: 15 })
    expect(course.asistencia.cantidadAsistencias).toBe(32)
    expect(payload.periodos[0].horarioSemanal).toContainEqual(expect.objectContaining({ dia: "MIÉRCOLES", horaInicio: "07:00", horaFin: "09:00" }))
    expect(notesRequest?.credentials).toBe("same-origin")
    expect((notesRequest?.headers as Record<string, string>)?.["X-XSRF-TOKEN"]).toBe("SYNTHETIC_CSRF_SENTINEL")
    expect(JSON.stringify(payload)).not.toContain("SYNTHETIC_PRIVATE_SENTINEL")
    expect(JSON.stringify(payload)).not.toMatch(/anonimo|nrodoc|examen|XSRF-TOKEN|SYNTHETIC_CSRF_SENTINEL/i)
  })

  it("maps MONOGRAFIA 1 to M1 without forwarding non-academic fields", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith("/informacion-academica/cursos")) return { ...jsonResponse({}), text: async () => syntheticHtml } as Response
      if (url.endsWith("/notas")) return jsonResponse({ data: [{ camnot: 5, descripcion: "MONOGRAFIA 1", nota: "15", nrodoc: "SYNTHETIC_DISCARD", anonimo: "SYNTHETIC_DISCARD", examen: "SYNTHETIC_DISCARD" }] }) as Response
      return jsonResponse({ estadisticas: { cantidad_clases: 1, cantidad_clases_registradas: 1, cantidad_asistencias: 1 } }) as Response
    })
    installEnvironment(fetcher as typeof fetch)
    const payload = await collectIntraluImport("current", "synthetic-monograph")
    const evaluations = (payload.periodos[0].cursos[0] as { evaluaciones: Array<{ codigo: string }> }).evaluaciones
    expect(evaluations).toContainEqual(expect.objectContaining({ codigo: "M1" }))
    expect(JSON.stringify(payload)).not.toMatch(/nrodoc|anonimo|examen|SYNTHETIC_DISCARD/i)
  })

  it("marks zero-valued unrendered evaluations as pending", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith("/informacion-academica/cursos")) return { ...jsonResponse({}), text: async () => syntheticHtml } as Response
      if (url.endsWith("/notas")) return jsonResponse({ data: [{ camnot: 2, descripcion: "PRACTICA 2", nota: "0" }, { camnot: 15, descripcion: "EXAMEN SUSTITUTORIO", nota: "0" }] }) as Response
      return jsonResponse({ estadisticas: { cantidad_clases: 1, cantidad_clases_registradas: 1, cantidad_asistencias: 1 } }) as Response
    })
    installEnvironment(fetcher as typeof fetch)
    const payload = await collectIntraluImport("current", "synthetic-pending")
    const evaluations = (payload.periodos[0].cursos[0] as { evaluaciones: Array<{ codigo: string; nota: number | null; estado: string }> }).evaluaciones
    expect(evaluations).toEqual(expect.arrayContaining([
      expect.objectContaining({ codigo: "N2", nota: null, estado: "pendiente" }),
      expect.objectContaining({ codigo: "ES", nota: null, estado: "pendiente" }),
    ]))
  })

  it("conserva el curso del listado y añade warning cuando falla el detalle", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith("/informacion-academica/cursos")
      ? { ...jsonResponse({}), text: async () => syntheticHtml } as Response
      : String(input).endsWith("/notas") ? jsonResponse({}, 500) as Response : jsonResponse({}) as Response)
    installEnvironment(fetcher as typeof fetch)
    const payload = await collectIntraluImport("current", "partial-detail")
    expect(payload.periodos[0].cursos).toHaveLength(1)
    expect(payload.periodos[0].warningCount).toBe(1)
  })

  it("acepta cero clases registradas sin producir valores inválidos", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith("/informacion-academica/cursos")
      ? { ...jsonResponse({}), text: async () => syntheticHtml } as Response
      : String(input).endsWith("/notas") ? jsonResponse({ data: [] }) as Response : jsonResponse({ estadisticas: { cantidad_clases: 0, cantidad_clases_registradas: 0, cantidad_asistencias: 0 } }) as Response)
    installEnvironment(fetcher as typeof fetch)
    const payload = await collectIntraluImport("current", "zero-attendance")
    expect((payload.periodos[0].cursos[0] as { asistencia: unknown }).asistencia).toEqual({ cantidadClases: 0, cantidadClasesRegistradas: 0, cantidadAsistencias: 0 })
  })

  it("clasifica respuestas 401 y 419 como expiración de sesión o CSRF", async () => {
    for (const [status, expected] of [[401, "SESSION_EXPIRED"], [419, "CSRF_EXPIRED"]] as const) {
      const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith("/cursos")
        ? { ...jsonResponse({}), text: async () => syntheticHtml } as Response
        : jsonResponse({}, status) as Response)
      installEnvironment(fetcher as typeof fetch)
      await expect(collectIntraluImport("current", `status-${status}`)).rejects.toThrow(expected)
    }
  })

  it("cancela la petición activa mediante AbortController", async () => {
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true })
    }))
    installEnvironment(fetcher as typeof fetch)
    const pending = collectIntraluImport("current", "cancel-me")
    await new Promise((resolve) => setTimeout(resolve, 0))
    window.dispatchEvent(new MessageEvent("message", { origin: "https://alumnos.uni.edu.pe", data: { source: "VENUS_NOTAS", type: "CANCEL_IMPORT", requestId: "cancel-me" } }))
    await expect(pending).rejects.toThrow("IMPORT_CANCELLED")
  })
})
