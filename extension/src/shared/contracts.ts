export const IMPORT_SCHEMA_VERSION = 1 as const
export const BACKUP_SCHEMA_VERSION = 1 as const

export type ImportOrigin = "extension" | "paste" | "file" | "demo"
export type CourseStatus = "cursando" | "aprobado" | "desaprobado" | "retirado"
export type EvaluationState = "registrada" | "NSP" | "SD" | "pendiente"
export type FormulaOrigin = "oficial" | "plantilla" | "personalizada" | "intralu"
export type RoundingRule = "none" | "nearest" | "floor" | "ceil"

export interface ImportedEvaluation {
  codigo: string
  tipo?: string
  etiquetaLegible?: string
  camnot?: number
  nota: number | null
  estado: EvaluationState
  fechaRegistroActa?: string
  reclamo?: number | null
  flgnot?: boolean
}

export interface ImportedSchedule {
  dia?: string
  horaInicio?: string
  horaFin?: string
  aula?: string
}

export interface ImportedCourse {
  cursoId?: number
  codigoCurso: string
  nombre: string
  seccion?: string
  creditos: number
  docente?: string
  estado: CourseStatus
  tipo?: string
  condicion?: string
  horario?: ImportedSchedule[]
  evaluaciones: ImportedEvaluation[]
  notaFinal?: number | null
  notaDecimalPeriodo?: number | null
  notaSustitutorio?: number | null
  asistencia?: { cantidadClases: number; cantidadClasesRegistradas: number; cantidadAsistencias: number }
  rawFormulas?: { practicas?: string; teoria?: string; laboratorio?: string }
}

export interface PeriodKpis {
  meritoEspecialidad?: string
  promedioPeriodo?: number | null
  creditosLlevados?: number | null
  creditosAcumulados?: number | null
  creditosEgreso?: number | null
}

export interface WeeklyScheduleBlock extends ImportedSchedule {
  codigoCurso: string
  seccion?: string
  tipoSesion?: string
}

export interface ImportedPeriod {
  periodo: string
  cursos: ImportedCourse[]
  creditos?: number
  promedioPeriodo?: number | null
  promedioAcumulado?: number | null
  kpis?: PeriodKpis
  horarioSemanal?: WeeklyScheduleBlock[]
  horarioEstado?: "ready" | "table-not-found" | "no-recognized-blocks"
  warningCount?: number
}

export type ScheduleStatus = NonNullable<ImportedPeriod["horarioEstado"]>

export function isScheduleStatus(value: unknown): value is ScheduleStatus {
  return value === "ready" || value === "table-not-found" || value === "no-recognized-blocks"
}

export interface ImportPayload {
  schemaVersion: typeof IMPORT_SCHEMA_VERSION
  origen: ImportOrigin
  fechaCaptura: string
  periodoActual?: string
  facultad?: string
  especialidad?: string
  plan?: string
  periodos: ImportedPeriod[]
}

export interface FormulaAssessment {
  codigo: string
  nombre: string
  peso?: number
}

export interface FormulaComponent {
  codigo: string
  nombre: string
  tipo: string
  peso: number
  subEvaluaciones?: FormulaAssessment[]
  cantidadTotal?: number
  cantidadEliminadas?: number
  reglaRedondeoParcial?: RoundingRule
}

export interface CourseFormula {
  cursoId?: number
  codigoCurso: string
  version: string
  origen: FormulaOrigin
  sistema: string
  componentes: FormulaComponent[]
  rawFormulas?: { practicas?: string; teoria?: string; laboratorio?: string }
  interpretationError?: string
  sustitutorio: {
    habilitado: boolean
    reemplazaCodigos: string[]
    soloSiMejora: boolean
  }
  notaMinimaAprobatoria: number
  reglaRedondeoFinal: RoundingRule
  escalaMax: number
  fuenteSilabo?: string
  verificado?: boolean
}

export interface CourseSimulation {
  codigoCurso: string
  periodo: string
  formula: CourseFormula
  notasHipoteticas: Record<string, number>
  meta: number
  updatedAt: string
}

export interface LocalMeta {
  ultimaActualizacion: string
  origen: ImportOrigin
}

export interface LocalState {
  importState: ImportPayload | null
  simulations: CourseSimulation[]
  meta: LocalMeta | null
}

export interface ImportDiff {
  nuevosCursos: number
  notasActualizadas: number
  cursosSinCambios: number
  periodosActualizados: number
}

export interface ValidationResult<T> {
  ok: boolean
  value?: T
  errors: string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

export function normalizeCourseCode(value: string): string {
  return value.normalize("NFKC").trim().replace(/[\s-]+/g, "").toUpperCase()
}

function parseEvaluation(value: unknown): ImportedEvaluation | undefined {
  if (!isRecord(value)) return undefined
  const codigo = text(value.codigo)
  const nota = value.nota === null ? null : finiteNumber(value.nota)
  const estado = text(value.estado)
  if (!codigo || nota === undefined) return undefined
  if (nota !== null && (nota < 0 || nota > 20)) return undefined
  const normalizedState: EvaluationState =
    estado === "NSP" || estado === "SD" || estado === "pendiente" ? estado : "registrada"
  const camnot = finiteNumber(value.camnot)
  if (camnot !== undefined && (!Number.isInteger(camnot) || camnot < 1 || camnot > 20)) return undefined
  const reclamo = value.reclamo === null ? null : finiteNumber(value.reclamo)
  if (reclamo !== undefined && reclamo !== null && (reclamo < 0 || reclamo > 20)) return undefined
  return {
    codigo: normalizeCourseCode(codigo), nota, estado: normalizedState, tipo: text(value.tipo),
    etiquetaLegible: text(value.etiquetaLegible),
    ...(camnot !== undefined ? { camnot } : {}),
    ...(typeof value.fechaRegistroActa === "string" ? { fechaRegistroActa: value.fechaRegistroActa } : {}),
    ...(reclamo !== undefined ? { reclamo } : {}),
    ...(typeof value.flgnot === "boolean" ? { flgnot: value.flgnot } : {}),
  }
}

function parseCourse(value: unknown): ImportedCourse | undefined {
  if (!isRecord(value)) return undefined
  const codigoCurso = text(value.codigoCurso)
  const nombre = text(value.nombre)
  const creditos = finiteNumber(value.creditos)
  const estado = value.estado
  if (
    !codigoCurso || !nombre || creditos === undefined || creditos < 0 ||
    !["cursando", "aprobado", "desaprobado", "retirado"].includes(String(estado))
  ) return undefined

  const evaluations = Array.isArray(value.evaluaciones)
    ? value.evaluaciones.map(parseEvaluation).filter((item): item is ImportedEvaluation => Boolean(item))
    : []
  const schedule = Array.isArray(value.horario)
    ? value.horario.flatMap((item) => {
        if (!isRecord(item)) return []
        const row: ImportedSchedule = {
          dia: text(item.dia),
          horaInicio: text(item.horaInicio),
          horaFin: text(item.horaFin),
          aula: text(item.aula),
        }
        return [row]
      })
    : undefined
  const cursoId = finiteNumber(value.cursoId)
  const notaFinal = value.notaFinal === null ? null : finiteNumber(value.notaFinal)
  const notaDecimalPeriodo = value.notaDecimalPeriodo === null ? null : finiteNumber(value.notaDecimalPeriodo)
  const notaSustitutorio = value.notaSustitutorio === null ? null : finiteNumber(value.notaSustitutorio)
  const attendance = isRecord(value.asistencia) && [value.asistencia.cantidadClases, value.asistencia.cantidadClasesRegistradas, value.asistencia.cantidadAsistencias].every((item) => Number.isInteger(item) && Number(item) >= 0)
    ? { cantidadClases: Number(value.asistencia.cantidadClases), cantidadClasesRegistradas: Number(value.asistencia.cantidadClasesRegistradas), cantidadAsistencias: Number(value.asistencia.cantidadAsistencias) }
    : undefined
  const rawFormulas = isRecord(value.rawFormulas) ? {
    ...(typeof value.rawFormulas.practicas === "string" && value.rawFormulas.practicas.length <= 2000 ? { practicas: value.rawFormulas.practicas } : {}),
    ...(typeof value.rawFormulas.teoria === "string" && value.rawFormulas.teoria.length <= 2000 ? { teoria: value.rawFormulas.teoria } : {}),
    ...(typeof value.rawFormulas.laboratorio === "string" && value.rawFormulas.laboratorio.length <= 2000 ? { laboratorio: value.rawFormulas.laboratorio } : {}),
  } : undefined
  if (
    (cursoId !== undefined && (!Number.isInteger(cursoId) || cursoId <= 0)) ||
    (notaFinal !== undefined && notaFinal !== null && (notaFinal < 0 || notaFinal > 20)) ||
    (notaDecimalPeriodo !== undefined && notaDecimalPeriodo !== null && (notaDecimalPeriodo < 0 || notaDecimalPeriodo > 20)) ||
    (notaSustitutorio !== undefined && notaSustitutorio !== null && (notaSustitutorio < 0 || notaSustitutorio > 20))
  ) return undefined

  return {
    ...(cursoId !== undefined ? { cursoId } : {}),
    codigoCurso: normalizeCourseCode(codigoCurso),
    nombre,
    seccion: text(value.seccion),
    creditos,
    docente: text(value.docente),
    estado: estado as CourseStatus,
    tipo: text(value.tipo),
    condicion: text(value.condicion),
    ...(schedule ? { horario: schedule } : {}),
    evaluaciones: evaluations,
    ...(notaFinal !== undefined ? { notaFinal } : {}),
    ...(notaDecimalPeriodo !== undefined ? { notaDecimalPeriodo } : {}),
    ...(notaSustitutorio !== undefined ? { notaSustitutorio } : {}),
    ...(attendance ? { asistencia: attendance } : {}),
    ...(Object.keys(rawFormulas ?? {}).length ? { rawFormulas } : {}),
  }
}

export function validateImportPayload(input: unknown): ValidationResult<ImportPayload> {
  if (!isRecord(input)) return { ok: false, errors: ["El archivo debe contener un objeto JSON."] }
  if (input.schemaVersion !== IMPORT_SCHEMA_VERSION) {
    return { ok: false, errors: ["La versión del respaldo no es compatible."] }
  }
  const origen = input.origen
  if (!["extension", "paste", "file", "demo"].includes(String(origen))) {
    return { ok: false, errors: ["El origen del import no es válido."] }
  }
  const fechaCaptura = text(input.fechaCaptura)
  if (!fechaCaptura || Number.isNaN(Date.parse(fechaCaptura))) {
    return { ok: false, errors: ["Falta una fecha de captura válida."] }
  }
  if (!Array.isArray(input.periodos)) {
    return { ok: false, errors: ["El respaldo no contiene periodos."] }
  }

  const errors: string[] = []
  const requestedCurrentPeriod = text(input.periodoActual)
  const periodos = input.periodos.flatMap((rawPeriod, periodIndex) => {
    if (!isRecord(rawPeriod) || !text(rawPeriod.periodo) || !Array.isArray(rawPeriod.cursos)) {
      errors.push(`El periodo ${periodIndex + 1} no tiene el formato esperado.`)
      return []
    }
    const cursos = rawPeriod.cursos.flatMap((rawCourse, courseIndex) => {
      const course = parseCourse(rawCourse)
      if (!course) errors.push(`El curso ${courseIndex + 1} del periodo ${periodIndex + 1} no es válido.`)
      return course ? [course] : []
    })
    const creditos = finiteNumber(rawPeriod.creditos)
    const promedioPeriodo = rawPeriod.promedioPeriodo === null ? null : finiteNumber(rawPeriod.promedioPeriodo)
    const promedioAcumulado = rawPeriod.promedioAcumulado === null ? null : finiteNumber(rawPeriod.promedioAcumulado)
    const rawKpis = isRecord(rawPeriod.kpis) ? rawPeriod.kpis : undefined
    const kpis = rawKpis ? {
      meritoEspecialidad: text(rawKpis.meritoEspecialidad),
      promedioPeriodo: rawKpis.promedioPeriodo === null ? null : finiteNumber(rawKpis.promedioPeriodo),
      creditosLlevados: rawKpis.creditosLlevados === null ? null : finiteNumber(rawKpis.creditosLlevados),
      creditosAcumulados: rawKpis.creditosAcumulados === null ? null : finiteNumber(rawKpis.creditosAcumulados),
      creditosEgreso: rawKpis.creditosEgreso === null ? null : finiteNumber(rawKpis.creditosEgreso),
    } : undefined
    const horarioSemanal = Array.isArray(rawPeriod.horarioSemanal) ? rawPeriod.horarioSemanal.flatMap((rawBlock) => {
      if (!isRecord(rawBlock) || !text(rawBlock.codigoCurso)) return []
      return [{ codigoCurso: normalizeCourseCode(text(rawBlock.codigoCurso)!), seccion: text(rawBlock.seccion), dia: text(rawBlock.dia), horaInicio: text(rawBlock.horaInicio), horaFin: text(rawBlock.horaFin), aula: text(rawBlock.aula), tipoSesion: text(rawBlock.tipoSesion) }]
    }) : undefined
    return [{
      periodo: text(rawPeriod.periodo)!,
      cursos,
      ...(creditos !== undefined ? { creditos } : {}),
      ...(promedioPeriodo !== undefined ? { promedioPeriodo } : {}),
      ...(promedioAcumulado !== undefined ? { promedioAcumulado } : {}),
      ...(kpis ? { kpis } : {}),
      ...(horarioSemanal ? { horarioSemanal } : {}),
      ...(isScheduleStatus(rawPeriod.horarioEstado) ? { horarioEstado: rawPeriod.horarioEstado } : {}),
      ...(Number.isInteger(rawPeriod.warningCount) && Number(rawPeriod.warningCount) >= 0 ? { warningCount: Number(rawPeriod.warningCount) } : {}),
    }]
  })
  if (errors.length) return { ok: false, errors }
  if (requestedCurrentPeriod && !periodos.some((period) => period.periodo === requestedCurrentPeriod)) {
    return { ok: false, errors: ["El periodo actual no está presente en los datos importados."] }
  }

  return {
    ok: true,
    errors: [],
    value: {
      schemaVersion: IMPORT_SCHEMA_VERSION,
      origen: origen as ImportOrigin,
      fechaCaptura,
      ...(requestedCurrentPeriod ? { periodoActual: requestedCurrentPeriod } : {}),
      facultad: text(input.facultad),
      especialidad: text(input.especialidad),
      plan: text(input.plan),
      periodos,
    },
  }
}

export function validateFormula(input: unknown): CourseFormula | undefined {
  if (!isRecord(input)) return undefined
  if (!text(input.codigoCurso) || !text(input.version) || !text(input.sistema) || !Array.isArray(input.componentes)) return undefined
  if (!["oficial", "plantilla", "personalizada", "intralu"].includes(String(input.origen))) return undefined
  const escalaMax = finiteNumber(input.escalaMax)
  const notaMinimaAprobatoria = finiteNumber(input.notaMinimaAprobatoria)
  if (!escalaMax || escalaMax <= 0 || notaMinimaAprobatoria === undefined || notaMinimaAprobatoria < 0 || notaMinimaAprobatoria > escalaMax || input.componentes.length === 0) return undefined
  const componentes: FormulaComponent[] = []
  for (const raw of input.componentes) {
    if (!isRecord(raw)) return undefined
    const codigo = text(raw.codigo)
    const nombre = text(raw.nombre)
    const tipo = text(raw.tipo)
    const peso = finiteNumber(raw.peso)
    if (!codigo || !nombre || !tipo || peso === undefined || peso < 0 || peso > 100) return undefined
    const subEvaluaciones = Array.isArray(raw.subEvaluaciones)
      ? raw.subEvaluaciones.flatMap((item) => {
          if (!isRecord(item) || !text(item.codigo) || !text(item.nombre)) return []
          const itemPeso = finiteNumber(item.peso)
          return [{ codigo: normalizeCourseCode(text(item.codigo)!), nombre: text(item.nombre)!, ...(itemPeso !== undefined ? { peso: itemPeso } : {}) }]
        })
      : undefined
    const cantidadTotal = finiteNumber(raw.cantidadTotal)
    const cantidadEliminadas = finiteNumber(raw.cantidadEliminadas)
    if (cantidadTotal !== undefined && (!Number.isInteger(cantidadTotal) || cantidadTotal < 0)) return undefined
    if (cantidadEliminadas !== undefined && (!Number.isInteger(cantidadEliminadas) || cantidadEliminadas < 0 || (cantidadEliminadas > 0 && cantidadTotal === undefined) || cantidadEliminadas >= (cantidadTotal ?? 1))) return undefined
    componentes.push({
      codigo: normalizeCourseCode(codigo), nombre, tipo, peso,
      ...(subEvaluaciones ? { subEvaluaciones } : {}),
      ...(cantidadTotal !== undefined ? { cantidadTotal } : {}),
      ...(cantidadEliminadas !== undefined ? { cantidadEliminadas } : {}),
      ...(typeof raw.reglaRedondeoParcial === "string" && ["none", "nearest", "floor", "ceil"].includes(raw.reglaRedondeoParcial)
        ? { reglaRedondeoParcial: raw.reglaRedondeoParcial as RoundingRule }
        : {}),
    })
  }
  const totalWeight = componentes.reduce((sum, component) => sum + component.peso, 0)
  if (totalWeight <= 0) return undefined
  if (!isRecord(input.sustitutorio) || typeof input.sustitutorio.habilitado !== "boolean" || typeof input.sustitutorio.soloSiMejora !== "boolean" || !Array.isArray(input.sustitutorio.reemplazaCodigos)) return undefined
  const reemplazaCodigos = input.sustitutorio.reemplazaCodigos.filter((item): item is string => typeof item === "string").map(normalizeCourseCode)
  const origen = input.origen as FormulaOrigin
  const formula: CourseFormula = {
    ...(finiteNumber(input.cursoId) !== undefined ? { cursoId: finiteNumber(input.cursoId) } : {}),
    codigoCurso: normalizeCourseCode(text(input.codigoCurso)!),
    version: text(input.version)!, origen, sistema: text(input.sistema)!, componentes,
    ...(isRecord(input.rawFormulas) ? {
      rawFormulas: {
        ...(typeof input.rawFormulas.practicas === "string" ? { practicas: input.rawFormulas.practicas } : {}),
        ...(typeof input.rawFormulas.teoria === "string" ? { teoria: input.rawFormulas.teoria } : {}),
        ...(typeof input.rawFormulas.laboratorio === "string" ? { laboratorio: input.rawFormulas.laboratorio } : {}),
      },
    } : {}),
    sustitutorio: { habilitado: input.sustitutorio.habilitado, reemplazaCodigos, soloSiMejora: input.sustitutorio.soloSiMejora },
    notaMinimaAprobatoria,
    reglaRedondeoFinal: typeof input.reglaRedondeoFinal === "string" && ["none", "nearest", "floor", "ceil"].includes(input.reglaRedondeoFinal)
      ? input.reglaRedondeoFinal as RoundingRule : "nearest",
    escalaMax,
    fuenteSilabo: text(input.fuenteSilabo),
    verificado: input.verificado === true,
  }
  return formula
}
