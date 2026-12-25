import { normalizeCourseCode, validateImportPayload, type ImportPayload, type ImportedCourse } from "./contracts"

function numberOrNull(value: string): number | null {
  const normalized = value.trim().replace(",", ".")
  if (!normalized || ["-", "NSP", "SD"].includes(normalized.toUpperCase())) return null
  const parsed = Number(normalized)
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 20 ? parsed : null
}

export function parseImportedGrades(input: string): { ok: true; payload: ImportPayload } | { ok: false; errors: string[] } {
  const trimmed = input.trim()
  if (!trimmed) return { ok: false, errors: ["Pega una tabla o un respaldo JSON."] }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      const validation = validateImportPayload(parsed)
      return validation.ok && validation.value ? { ok: true, payload: validation.value } : { ok: false, errors: validation.errors }
    } catch {
      return { ok: false, errors: ["El JSON no se puede leer."] }
    }
  }
  const lines = trimmed.split(/\r?\n/).map((line) => line.split("\t").map((cell) => cell.trim())).filter((row) => row.length >= 3)
  if (lines.length < 2) return { ok: false, errors: ["Se requiere una fila de encabezados y al menos un curso."] }
  const headers = lines[0].map((value) => value.toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, ""))
  const find = (...names: string[]) => headers.findIndex((header) => names.includes(header))
  const codeIndex = find("codigo", "codigo curso", "curso")
  const nameIndex = find("nombre", "nombre curso")
  const creditIndex = find("creditos", "credito")
  const periodIndex = find("periodo", "ciclo", "semestre")
  const statusIndex = find("estado", "situacion", "situación")
  const sectionIndex = find("seccion", "sección")
  const teacherIndex = find("docente", "profesor")
  if (codeIndex < 0 || nameIndex < 0) return { ok: false, errors: ["La tabla debe incluir columnas Código y Nombre."] }
  const grouped = new Map<string, ImportedCourse[]>()
  lines.slice(1).forEach((row) => {
    const code = row[codeIndex] ? normalizeCourseCode(row[codeIndex]) : ""
    const name = row[nameIndex]
    if (!code || !name) return
    const creditRaw = creditIndex >= 0 ? Number(row[creditIndex].replace(",", ".")) : 0
    const excluded = new Set([codeIndex, nameIndex, creditIndex, periodIndex, statusIndex, sectionIndex, teacherIndex])
    const evaluationIndexes = headers.map((header, index) => ({ header, index })).filter(({ header, index }) => !excluded.has(index) && /^(ep|ef|pc\d*|lab\d*|pr\d*)$/.test(header))
    const evaluaciones = evaluationIndexes.map(({ header, index }) => {
      const raw = (row[index] ?? "").trim()
      const token = raw.toUpperCase()
      const nota = numberOrNull(raw)
      return { codigo: header.toUpperCase(), nota, estado: (token === "NSP" ? "NSP" : token === "SD" ? "SD" : nota === null ? "pendiente" : "registrada") as "NSP" | "SD" | "registrada" | "pendiente" }
    })
    const statusRaw = statusIndex >= 0 ? row[statusIndex]?.toLocaleLowerCase("es") : undefined
    const estado: ImportedCourse["estado"] = statusRaw === "aprobado" || statusRaw === "desaprobado" || statusRaw === "retirado" ? statusRaw : "cursando"
    const periodo = periodIndex >= 0 && row[periodIndex] ? row[periodIndex] : "Periodo importado"
    const bucket = grouped.get(periodo) ?? []
    bucket.push({ codigoCurso: code, nombre: name, creditos: Number.isFinite(creditRaw) ? creditRaw : 0, estado, ...(sectionIndex >= 0 && row[sectionIndex] ? { seccion: row[sectionIndex] } : {}), ...(teacherIndex >= 0 && row[teacherIndex] ? { docente: row[teacherIndex] } : {}), evaluaciones })
    grouped.set(periodo, bucket)
  })
  const courses = [...grouped.values()].flat()
  if (!courses.length) return { ok: false, errors: ["No se encontraron cursos válidos en la tabla."] }
  return { ok: true, payload: { schemaVersion: 1, origen: "paste", fechaCaptura: new Date().toISOString(), periodos: [...grouped].map(([periodo, cursos]) => ({ periodo, cursos })) } }
}
