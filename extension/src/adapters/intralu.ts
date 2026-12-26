export type IntraluScope = "current" | "history"
export type IntraluErrorCode = "SESSION_EXPIRED" | "CSRF_EXPIRED" | "PERMISSION_REQUIRED" | "INTRALU_TAB_REQUIRED" | "HTML_UNRECOGNIZED" | "IMPORT_CANCELLED" | "IMPORT_FAILED"

export interface IntraluProgress {
  type: "IMPORT_PROGRESS"
  requestId: string
  periodo: string
  cursoActual: string
  completados: number
  total: number
}

export interface IntraluImportResult {
  schemaVersion: 1
  origen: "extension"
  fechaCaptura: string
  periodoActual: string
  periodos: Array<Record<string, unknown>>
}

/** This function is serialized into Chrome's ISOLATED world after a user click. */
export async function collectIntraluImport(scope: IntraluScope, requestId: string): Promise<IntraluImportResult> {
  if (location.origin !== "https://alumnos.uni.edu.pe") throw new Error("INTRALU_TAB_REQUIRED")

  const controller = new AbortController()
  const abortListener = (event: MessageEvent) => {
    if (event.origin === location.origin && event.data?.source === "VENUS_NOTAS" && event.data?.type === "CANCEL_IMPORT" && event.data?.requestId === requestId) controller.abort()
  }
  window.addEventListener("message", abortListener)
  const runtime = (globalThis as typeof globalThis & { chrome?: { runtime?: { sendMessage: (message: unknown) => void } } }).chrome?.runtime
  const sendProgress = (progress: Omit<IntraluProgress, "type" | "requestId">) => runtime?.sendMessage({ type: "LOCAL_IMPORT_PROGRESS", requestId, ...progress })
  const pause = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
  let nextRequestAt = 0
  let sessionFailure: "SESSION_EXPIRED" | "CSRF_EXPIRED" | undefined

  const startRequestSlot = async () => {
    const now = Date.now()
    const scheduled = Math.max(now, nextRequestAt)
    nextRequestAt = scheduled + 180
    if (scheduled > now) await pause(scheduled - now)
    if (controller.signal.aborted) throw new Error("IMPORT_CANCELLED")
  }

  const fetchWithTimeout = async (url: string, init: RequestInit, timeoutCode: string) => {
    if (controller.signal.aborted) throw new Error("IMPORT_CANCELLED")
    const requestController = new AbortController()
    const abortParent = () => requestController.abort()
    controller.signal.addEventListener("abort", abortParent, { once: true })
    let timedOut = false
    const timeout = setTimeout(() => { timedOut = true; requestController.abort() }, 15_000)
    try {
      const response = await fetch(url, { ...init, signal: requestController.signal })
      return {
        response,
        timedOut: () => timedOut,
        finish: () => {
          clearTimeout(timeout)
          controller.signal.removeEventListener("abort", abortParent)
        },
      }
    } catch {
      clearTimeout(timeout)
      controller.signal.removeEventListener("abort", abortParent)
      if (controller.signal.aborted) throw new Error("IMPORT_CANCELLED")
      throw new Error(timeoutCode)
    }
  }

  const csrfHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    }
    let xsrf: string | undefined
    const cookie = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith("XSRF-TOKEN="))
    if (cookie) {
      try { xsrf = decodeURIComponent(cookie.slice("XSRF-TOKEN=".length)) } catch { xsrf = undefined }
    }
    if (xsrf) headers["X-XSRF-TOKEN"] = xsrf
    else {
      const csrf = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content
      if (csrf) headers["X-CSRF-TOKEN"] = csrf
    }
    return headers
  }

  const fetchHtml = async (url: string): Promise<string> => {
    const request = await fetchWithTimeout(url, { method: "GET", credentials: "same-origin", headers: { Accept: "text/html" } }, "HTML_UNRECOGNIZED")
    try {
      const { response } = request
      if (response.status === 401) throw new Error("SESSION_EXPIRED")
      if (response.status === 419) throw new Error("CSRF_EXPIRED")
      if (response.redirected || /\/login(?:\/|\?|$)/i.test(response.url)) throw new Error("SESSION_EXPIRED")
      if (!response.ok) throw new Error("HTML_UNRECOGNIZED")
      return await response.text()
    } catch (error) {
      if (controller.signal.aborted) throw new Error("IMPORT_CANCELLED")
      if (request.timedOut()) throw new Error("HTML_UNRECOGNIZED")
      throw error
    } finally { request.finish() }
  }

  const fetchJson = async (path: string, codper: string, course: { codcur: string; seccion: string }): Promise<Record<string, unknown>> => {
    await startRequestSlot()
    const body = new URLSearchParams({ codper, codcur: course.codcur, seccion: course.seccion })
    const request = await fetchWithTimeout(`${location.origin}/informacion-academica/cursos/${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: csrfHeaders(),
      body,
    }, "DETAIL_UNAVAILABLE")
    try {
      const { response } = request
      if (response.status === 401) throw new Error("SESSION_EXPIRED")
      if (response.status === 419) throw new Error("CSRF_EXPIRED")
      if (response.redirected || /\/login(?:\/|\?|$)/i.test(response.url)) throw new Error("SESSION_EXPIRED")
      if (!response.ok) throw new Error("DETAIL_UNAVAILABLE")
      const value: unknown = await response.json()
      if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("invalid-json")
      return value as Record<string, unknown>
    } catch (error) {
      if (controller.signal.aborted) throw new Error("IMPORT_CANCELLED")
      if (request.timedOut()) throw new Error("DETAIL_UNAVAILABLE")
      if (error instanceof Error && ["SESSION_EXPIRED", "CSRF_EXPIRED", "DETAIL_UNAVAILABLE"].includes(error.message)) throw error
      throw new Error("SESSION_EXPIRED")
    } finally { request.finish() }
  }

  const numberValue = (value: unknown): number | null => {
    if (typeof value === "number") return Number.isFinite(value) ? value : null
    if (typeof value !== "string") return null
    const normalized = value.trim().replace(",", ".")
    if (!normalized || normalized === "--" || normalized === "-") return null
    const match = normalized.match(/-?\d+(?:\.\d+)?/)
    if (!match) return null
    const number = Number(match[0])
    return Number.isFinite(number) ? number : null
  }

  const normalized = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toUpperCase()
  const parseKpis = (documentNode: Document) => {
    const output: Record<string, unknown> = {}
    for (const card of documentNode.querySelectorAll("div.row > div.col-lg-2.col-sm-2.mb-4")) {
      const text = (card.textContent ?? "").replace(/\s+/g, " ").trim()
      const label = normalized(text)
      const leafTexts = [...card.querySelectorAll("*")].filter((element) => element.children.length === 0).map((element) => (element.textContent ?? "").replace(/\s+/g, " ").trim()).filter(Boolean)
      const value = leafTexts.find((part) => !/MERITO X ESPEC|PROMEDIO|CREDITOS LLEVADOS|CREDITOS ACUMULADOS|CREDITOS EGRESO/.test(normalized(part))) ?? text
      if (label.includes("MERITO X ESPEC")) output.meritoEspecialidad = value
      else if (label.includes("PROMEDIO")) output.promedioPeriodo = numberValue(value)
      else if (label.includes("CREDITOS LLEVADOS")) output.creditosLlevados = numberValue(value)
      else if (label.includes("CREDITOS ACUMULADOS")) output.creditosAcumulados = numberValue(value)
      else if (label.includes("CREDITOS EGRESO")) output.creditosEgreso = numberValue(value)
    }
    return output
  }

  const parseSchedule = (documentNode: Document) => {
    const table = documentNode.querySelector("div.table-responsive table.table.table-bordered.table-hover") ?? documentNode.querySelector("table.table-bordered.table-hover")
    if (!table) return { blocks: [] as Array<Record<string, string>>, status: "table-not-found" }
    const rows = [...table.querySelectorAll("tr")]
    const matrix: Array<Array<HTMLTableCellElement | undefined>> = []
    const starts: Array<{ cell: HTMLTableCellElement; row: number; column: number; rowSpan: number; colSpan: number }> = []
    rows.forEach((row, rowIndex) => {
      matrix[rowIndex] ??= []
      let column = 0
      for (const cell of [...row.children].filter((item): item is HTMLTableCellElement => item instanceof HTMLTableCellElement)) {
        while (matrix[rowIndex][column]) column += 1
        const rowSpan = Math.max(1, cell.rowSpan || 1)
        const colSpan = Math.max(1, cell.colSpan || 1)
        starts.push({ cell, row: rowIndex, column, rowSpan, colSpan })
        for (let r = rowIndex; r < Math.min(rows.length, rowIndex + rowSpan); r += 1) {
          matrix[r] ??= []
          for (let c = column; c < column + colSpan; c += 1) matrix[r][c] = cell
        }
        column += colSpan
      }
    })
    const dayNames = ["LUNES", "MARTES", "MIÉRCOLES", "JUEVES", "VIERNES", "SÁBADO", "DOMINGO"]
    const blocks: Array<Record<string, string>> = []
    for (const start of starts) {
      if (!start.cell.matches("td.text-center.td-clase")) continue
      const content = (start.cell.querySelector("div")?.textContent ?? start.cell.textContent ?? "").replace(/\s+/g, " ").trim()
      const match = content.match(/^([A-Z0-9]+)-([A-Z0-9]+)\s+([A-Z0-9]+)\s*(?:\((.*)\))?$/i)
      if (!match) continue
      const startText = (matrix[start.row]?.[0]?.textContent ?? "").replace(/\s+/g, " ").trim()
      const endRow = Math.min(rows.length - 1, start.row + start.rowSpan - 1)
      const endText = (matrix[endRow]?.[0]?.textContent ?? startText).replace(/\s+/g, " ").trim()
      const startTime = startText.match(/\b\d{1,2}:\d{2}\b/)?.[0]
      const endTimeMatches = [...endText.matchAll(/\b\d{1,2}:\d{2}\b/g)]
      const endTime = endTimeMatches.at(-1)?.[0] ?? startTime
      for (let dayColumn = Math.max(1, start.column); dayColumn < Math.min(8, start.column + start.colSpan); dayColumn += 1) {
        const day = dayNames[dayColumn - 1]
        blocks.push({ codigoCurso: match[1].toUpperCase(), seccion: match[2].toUpperCase(), tipoSesion: match[3].toUpperCase(), aula: (match[4] ?? "").trim(), dia: day, ...(startTime ? { horaInicio: startTime } : {}), ...(endTime ? { horaFin: endTime } : {}) })
      }
    }
    return { blocks, status: blocks.length ? "ready" : "no-recognized-blocks" }
  }

  const parseCourseRows = (documentNode: Document, codper: string) => {
    const table = documentNode.querySelector("div.table-responsive.text-nowrap table.table")
    if (!table) throw new Error("HTML_UNRECOGNIZED")
    const headerCells = [...table.querySelectorAll("thead th")]
    const headers = headerCells.map((cell) => normalized(cell.textContent ?? ""))
    const index = (name: string, fallback: number) => {
      const found = headers.findIndex((header) => header === name || header.includes(name))
      return found >= 0 ? found : fallback
    }
    const rows: Array<{ codper: string; codcur: string; seccion: string; nombre: string; creditos: number; tipo: string; condicion: string; nota: number | null }> = []
    for (const row of [...table.querySelectorAll<HTMLTableRowElement>("tbody tr")]) {
      const button = row.querySelector<HTMLButtonElement>("button.btn-ver-curso")
      const codcur = button?.dataset.codcur?.trim()
      const seccion = button?.dataset.seccion?.trim()
      const rowPeriod = button?.dataset.codper?.trim() || codper
      const cells = [...row.cells]
      if (!codcur || !seccion || !/^\d{5}$/.test(rowPeriod)) continue
      const textAt = (header: string, fallback: number) => (cells[index(header, fallback)]?.textContent ?? "").replace(/\s+/g, " ").trim()
      const nombre = textAt("NOMBRE", 1).replace(/\s*-\s*$/, "").trim()
      if (!nombre) continue
      rows.push({ codper: rowPeriod, codcur: codcur.toUpperCase(), seccion: seccion.toUpperCase(), nombre, creditos: numberValue(textAt("CREDITOS", 2)) ?? 0, tipo: textAt("TIPO", 3), condicion: textAt("CONDICION", 4), nota: normalized(textAt("NOTA", 5)) === "EN CURSO" ? null : numberValue(textAt("NOTA", 5)) })
    }
    return rows
  }

  const mapEvaluation = (raw: Record<string, unknown>) => {
    const description = typeof raw.descripcion === "string" ? raw.descripcion.trim() : ""
    const desc = normalized(description)
    const camnot = typeof raw.camnot === "number" ? raw.camnot : Number(raw.camnot)
    let code: string | undefined
    let label = description
    let type = "evaluacion"
    if (/EXAMEN\s+PARCIAL|\bEP\b/.test(desc) || camnot === 13) { code = "EP"; label = "Examen parcial"; type = "examen" }
    else if (/EXAMEN\s+FINAL|\bEF\b/.test(desc) || camnot === 14) { code = "EF"; label = "Examen final"; type = "examen" }
    else if (/EXAMEN\s+SUSTITUTORIO|SUSTI|\bES\b/.test(desc) || camnot === 15) { code = "ES"; label = "Examen sustitutorio"; type = "sustitutorio" }
    else if (/MONOGRAFIA\s*(\d{1,2})/.test(desc)) {
      const number = Number(desc.match(/MONOGRAFIA\s*(\d{1,2})/)?.[1])
      code = `M${number}`; label = `Monografía ${number}`; type = "monografia"
    }
    else {
      const ordinal = desc.match(/(?:PRACTICA|LABORATORIO|LAB|N)\s*(\d{1,2})/)
      const number = ordinal ? Number(ordinal[1]) : Number.isInteger(camnot) && camnot >= 1 && camnot <= 12 ? camnot : undefined
      if (number !== undefined) {
        code = `N${number}`
        label = /LAB/.test(desc) ? `Laboratorio ${number}` : `Práctica ${number}`
        type = /LAB/.test(desc) ? "laboratorio" : "practica"
      }
    }
    if (!code) return undefined
    const gradeText = typeof raw.nota === "string" || typeof raw.nota === "number" ? String(raw.nota).trim() : ""
    const gradeToken = normalized(gradeText)
    const parsedGrade = gradeToken === "NSP" || gradeToken === "SD" || gradeToken === "" ? null : numberValue(gradeText)
    const grade = parsedGrade === 0 ? null : parsedGrade
    const claim = typeof raw.reclamo === "string" || typeof raw.reclamo === "number" ? numberValue(raw.reclamo) : null
    const flag = typeof raw.flgnot === "boolean" ? raw.flgnot : typeof raw.flgnot === "string" ? raw.flgnot.toLowerCase() === "true" : undefined
    return {
      codigo: code,
      tipo: type,
      etiquetaLegible: label,
      ...(Number.isInteger(camnot) && camnot >= 1 && camnot <= 20 ? { camnot } : {}),
      nota: grade,
      estado: gradeToken === "NSP" || gradeToken === "SD" ? gradeToken : grade === null ? "pendiente" : "registrada",
      ...(typeof raw.fecha_registro_acta === "string" ? { fechaRegistroActa: raw.fecha_registro_acta } : {}),
      ...(claim !== null ? { reclamo: claim } : {}),
      ...(flag !== undefined ? { flgnot: flag } : {}),
    }
  }

  const postOptionalSchedule = async (codper: string, course: { codcur: string; seccion: string }) => {
    // Endpoint response shape is not mapped. Keep this helper inactive until reviewed.
    return fetchJson("horarios", codper, course)
  }
  void postOptionalSchedule

  try {
    const landingHtml = await fetchHtml(`${location.origin}/informacion-academica/cursos`)
    const landing = new DOMParser().parseFromString(landingHtml, "text/html")
    const periodSelect = landing.querySelector<HTMLSelectElement>("select.select2.form-select.form-select-lg")
    const options = periodSelect ? [...periodSelect.options].filter((option) => /^\d{5}$/.test(option.value)) : []
    const selected = periodSelect?.value && /^\d{5}$/.test(periodSelect.value) ? periodSelect.value : options[0]?.value
    if (!selected) throw new Error("HTML_UNRECOGNIZED")
    const periodCodes = scope === "current" ? [selected] : [...new Set([selected, ...options.map((option) => option.value)])]
    const periods: Array<Record<string, unknown>> = []
    let courseTotal = 0
    let completed = 0
    const periodWork: Array<{ codper: string; documentNode: Document; courses: ReturnType<typeof parseCourseRows>; schedule: ReturnType<typeof parseSchedule> }> = []
    for (const codper of periodCodes) {
      if (controller.signal.aborted) throw new Error("IMPORT_CANCELLED")
      const periodHtml = codper === selected ? landingHtml : await fetchHtml(`${location.origin}/informacion-academica/cursos/${encodeURIComponent(codper)}`)
      const periodDocument = new DOMParser().parseFromString(periodHtml, "text/html")
      const courseRows = parseCourseRows(periodDocument, codper)
      const weeklySchedule = parseSchedule(periodDocument)
      periodWork.push({ codper, documentNode: periodDocument, courses: courseRows, schedule: weeklySchedule })
      courseTotal += courseRows.length
    }

    for (const { codper, documentNode: periodDocument, courses: courseRows, schedule: weeklySchedule } of periodWork) {
      if (controller.signal.aborted) throw new Error("IMPORT_CANCELLED")
      let periodWarnings = 0
      const mappedCourses: Array<Record<string, unknown>> = courseRows.map((course) => {
        const matchingSchedule = weeklySchedule.blocks.filter((block) => block.codigoCurso === course.codcur && block.seccion === course.seccion).map((block) => ({ dia: block.dia, horaInicio: block.horaInicio, horaFin: block.horaFin, aula: block.aula }))
        const condition = normalized(course.condicion)
        const status = /RETIR|ABANDON/.test(condition) ? "retirado" : course.nota === null ? "cursando" : course.nota >= 11 ? "aprobado" : "desaprobado"
        return {
          codigoCurso: course.codcur,
          nombre: course.nombre,
          seccion: course.seccion,
          creditos: course.creditos,
          estado: status,
          tipo: course.tipo,
          condicion: course.condicion,
          horario: matchingSchedule,
          evaluaciones: [],
          ...(course.nota !== null ? { notaFinal: course.nota, notaDecimalPeriodo: course.nota } : {}),
        }
      })

      let nextCourseIndex = 0
      await Promise.all(Array.from({ length: Math.min(2, courseRows.length) }, async () => {
        while (true) {
          const index = nextCourseIndex
          nextCourseIndex += 1
          if (index >= mappedCourses.length) return
          const course = courseRows[index]
          try {
            if (controller.signal.aborted) throw new Error("IMPORT_CANCELLED")
            const notes = await fetchJson("notas", codper, course)
            const attendance = await fetchJson("estadisticas-asistencias", codper, course)
            const rawRows = Array.isArray(notes.data) ? notes.data.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null && !Array.isArray(row)) : []
            const evaluations = rawRows.map(mapEvaluation).filter((item): item is NonNullable<typeof item> => Boolean(item))
            const values = new Map<string, unknown>()
            for (const evaluation of evaluations) values.set(evaluation.codigo, evaluation)
            mappedCourses[index].evaluaciones = [...values.values()]
            const averages = typeof notes.promedios === "object" && notes.promedios !== null && !Array.isArray(notes.promedios) ? notes.promedios as Record<string, unknown> : {}
            const finalAverage = numberValue(averages.promedio_final)
            if (finalAverage !== null) {
              mappedCourses[index].notaDecimalPeriodo = finalAverage
              mappedCourses[index].notaFinal = finalAverage
            }
            const rawFormula = typeof notes.formulas === "object" && notes.formulas !== null && !Array.isArray(notes.formulas) ? notes.formulas as Record<string, unknown> : {}
            mappedCourses[index].rawFormulas = {
              ...(typeof rawFormula.practicas === "string" ? { practicas: rawFormula.practicas } : {}),
              ...(typeof rawFormula.teoria === "string" ? { teoria: rawFormula.teoria } : {}),
              ...(typeof rawFormula.laboratorio === "string" ? { laboratorio: rawFormula.laboratorio } : {}),
            }
            const stats = typeof attendance.estadisticas === "object" && attendance.estadisticas !== null && !Array.isArray(attendance.estadisticas) ? attendance.estadisticas as Record<string, unknown> : {}
            const classes = numberValue(stats.cantidad_clases) ?? 0
            const registered = numberValue(stats.cantidad_clases_registradas) ?? 0
            const attended = numberValue(stats.cantidad_asistencias) ?? 0
            mappedCourses[index].asistencia = { cantidadClases: classes, cantidadClasesRegistradas: registered, cantidadAsistencias: attended }
          } catch (error) {
            const code = error instanceof Error ? error.message : "IMPORT_FAILED"
            if (code === "SESSION_EXPIRED" || code === "CSRF_EXPIRED") { sessionFailure = code; controller.abort(); throw error }
            if (code === "IMPORT_CANCELLED") throw error
            periodWarnings += 1
          } finally {
            completed += 1
            sendProgress({ periodo: codper, cursoActual: courseRows[index].codcur, completados: completed, total: courseTotal })
          }
        }
      }))
      const kpis = parseKpis(periodDocument)
      const schedule = weeklySchedule.blocks.map((block) => ({ codigoCurso: block.codigoCurso, seccion: block.seccion, tipoSesion: block.tipoSesion, aula: block.aula, dia: block.dia, horaInicio: block.horaInicio, horaFin: block.horaFin }))
      periods.push({ periodo: codper, cursos: mappedCourses, kpis, horarioSemanal: schedule, horarioEstado: weeklySchedule.status, warningCount: periodWarnings })
    }

    return { schemaVersion: 1, origen: "extension", fechaCaptura: new Date().toISOString(), periodoActual: selected, periodos: periods }
  } catch (error) {
    const message = error instanceof Error ? error.message : "IMPORT_FAILED"
    if (sessionFailure) throw new Error(sessionFailure)
    if (controller.signal.aborted && message !== "SESSION_EXPIRED" && message !== "CSRF_EXPIRED") throw new Error("IMPORT_CANCELLED")
    throw error
  } finally {
    window.removeEventListener("message", abortListener)
  }
}
