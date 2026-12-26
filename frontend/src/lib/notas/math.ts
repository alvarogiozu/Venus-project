import type { CourseFormula, CourseSimulation, ImportedCourse, RoundingRule } from "./contracts"
import { evaluateExpression, expressionVariables } from "./expression"

export interface SimulationResult {
  current: number | null
  projected: number
  maximum: number
  withSubstitute: number
  substituteUsed: boolean
  requiredCode: string | null
  required: number | null
  achievable: boolean
  finalGrade: number
  passed: boolean
}

const round = (value: number, rule: RoundingRule) => {
  if (rule === "floor") return Math.floor(value)
  if (rule === "ceil") return Math.ceil(value)
  if (rule === "nearest") return Math.floor(value + 0.5)
  return Number(value.toFixed(2))
}

function componentScore(course: ImportedCourse, formula: CourseFormula, componentCode: string, hypothetical: Record<string, number>, maximum: boolean): number {
  const component = formula.componentes.find((item) => item.codigo === componentCode)
  if (!component) return 0
  const assessments = component.subEvaluaciones?.length
    ? component.subEvaluaciones.map((item) => ({ codigo: item.codigo, peso: item.peso ?? 1 }))
    : [{ codigo: component.codigo, peso: 1 }]
  const candidates = assessments.map((assessment) => {
    const existing = course.evaluaciones.find((item) => item.codigo === assessment.codigo)
    const score = maximum ? formula.escalaMax : hypothetical[assessment.codigo] ?? existing?.nota
    return { ...assessment, score, ratio: assessment.peso }
  })
  const eligible = candidates.filter((item) => item.score !== undefined && item.score !== null)
  if (!eligible.length) return maximum ? formula.escalaMax : 0
  const drop = Math.min(component.cantidadEliminadas ?? 0, Math.max(0, eligible.length - 1))
  const dropped = new Set([...eligible].sort((a, b) => (a.score as number) - (b.score as number)).slice(0, drop).map((item) => item.codigo))
  const retained = eligible.filter((item) => !dropped.has(item.codigo))
  const denominator = retained.reduce((sum, item) => sum + item.ratio, 0) || retained.length
  const numerator = retained.reduce((sum, item) => sum + (item.score as number) * item.ratio, 0)
  return round(denominator ? numerator / denominator : 0, component.reglaRedondeoParcial ?? "none")
}

function score(course: ImportedCourse, formula: CourseFormula, hypothetical: Record<string, number>, maximum: boolean, substitute?: number): number {
  let total = formula.componentes.reduce((sum, component) => sum + componentScore(course, formula, component.codigo, hypothetical, maximum) * component.peso / 100, 0)
  if (substitute !== undefined && formula.sustitutorio.habilitado && formula.sustitutorio.reemplazaCodigos.length) {
    const replaced = formula.componentes.filter((item) => formula.sustitutorio.reemplazaCodigos.includes(item.codigo))
    if (replaced.length) {
      const delta = replaced.reduce((sum, item) => sum + (substitute - componentScore(course, formula, item.codigo, hypothetical, maximum)) * item.peso / 100, 0)
      if (!formula.sustitutorio.soloSiMejora || delta > 0) total += delta
    }
  }
  return Math.max(0, Math.min(formula.escalaMax, total))
}

function intraluScore(course: ImportedCourse, formula: CourseFormula, hypothetical: Record<string, number>, maximum: boolean, substitute?: number): number {
  const raw = formula.rawFormulas
  if (!raw?.teoria && !raw?.laboratorio && !raw?.practicas) return 0
  const values: Record<string, number> = {}
  for (const evaluation of course.evaluaciones) {
    const score = hypothetical[evaluation.codigo] ?? evaluation.nota
    if (score !== null && score !== undefined) values[evaluation.codigo] = score
  }
  if (hypothetical.SUST !== undefined) { values.ES = hypothetical.SUST; values.SUST = hypothetical.SUST }
  if (hypothetical.ES !== undefined) { values.ES = hypothetical.ES; values.SUST = hypothetical.ES }
  if (maximum) {
    const refs = [...new Set([...(raw.practicas ? expressionVariables(raw.practicas) : []), ...(raw.teoria ? expressionVariables(raw.teoria) : []), ...(raw.laboratorio ? expressionVariables(raw.laboratorio) : [])])]
    for (const code of refs) if (values[code] === undefined && code !== "PP" && code !== "PL" && code !== "PT") values[code] = formula.escalaMax
  }
  const fillMissing = (source: string | undefined) => {
    if (!source) return undefined
    for (const code of expressionVariables(source)) if (values[code] === undefined && code !== "PP" && code !== "PL" && code !== "PT") values[code] = 0
    return evaluateExpression(source, values)
  }
  try {
    const truncate = (value: number, places: number) => Math.trunc((value + Number.EPSILON) * 10 ** places) / 10 ** places
    if (raw.practicas) values.PP = truncate(fillMissing(raw.practicas) ?? 0, 3)
    if (raw.laboratorio) values.PL = truncate(fillMissing(raw.laboratorio) ?? 0, 3)
    const evaluateFinal = () => fillMissing(raw.teoria) ?? values.PP ?? values.PL ?? 0
    const ordinary = evaluateFinal()
    if (substitute !== undefined && formula.sustitutorio.habilitado && formula.sustitutorio.reemplazaCodigos.length) {
      const saved = values.EF
      values.EF = substitute
      const replaced = evaluateFinal()
      values.EF = saved
      return truncate(Math.max(0, Math.min(formula.escalaMax, formula.sustitutorio.soloSiMejora ? Math.max(ordinary, replaced) : replaced)), 1)
    }
    return truncate(Math.max(0, Math.min(formula.escalaMax, ordinary)), 1)
  } catch {
    return 0
  }
}

export function createIntraluFormula(code: string, rawFormulas: NonNullable<ImportedCourse["rawFormulas"]>, hasSubstitute: boolean): CourseFormula {
  let references: string[] = []
  let interpretationError: string | undefined
  try {
    references = [...new Set([...(rawFormulas.practicas ? expressionVariables(rawFormulas.practicas) : []), ...(rawFormulas.teoria ? expressionVariables(rawFormulas.teoria) : []), ...(rawFormulas.laboratorio ? expressionVariables(rawFormulas.laboratorio) : [])])].filter((item) => !["PP", "PL", "PT"].includes(item))
  } catch (error) {
    interpretationError = error instanceof Error ? error.message : "No se pudo interpretar la fórmula importada."
  }
  const components = references.length
    ? references.map((item, index) => ({ codigo: item, nombre: item, tipo: item.startsWith("N") ? "practica" : "examen", peso: index === 0 ? 100 : 0 }))
    : [{ codigo: "INTRALU", nombre: "Fórmula importada", tipo: "evaluacion", peso: 100 }]
  return {
    codigoCurso: code,
    version: "intralu-response-v1",
    origen: "intralu",
    sistema: "Intralú",
    componentes: components,
    rawFormulas,
    ...(interpretationError ? { interpretationError } : {}),
    sustitutorio: { habilitado: hasSubstitute, reemplazaCodigos: hasSubstitute ? ["EF"] : [], soloSiMejora: true },
    notaMinimaAprobatoria: 10.5,
    reglaRedondeoFinal: "nearest",
    escalaMax: 20,
  }
}

export function resolveCourseFormula(course: ImportedCourse, formulas: CourseFormula[], saved?: CourseSimulation): CourseFormula | undefined {
  if (saved?.formula.origen === "personalizada") return saved.formula
  if (course.rawFormulas) return createIntraluFormula(course.codigoCurso, course.rawFormulas, course.evaluaciones.some((item) => item.codigo === "ES"))
  return formulas.find((item) => item.codigoCurso === course.codigoCurso) ?? saved?.formula
}

export function simulateCourse(course: ImportedCourse, formula: CourseFormula, hypothetical: Record<string, number> = {}, target = formula.notaMinimaAprobatoria): SimulationResult {
  if (formula.interpretationError) {
    const official = course.notaDecimalPeriodo ?? course.notaFinal ?? null
    const finalGrade = official ?? 0
    return { current: official, projected: finalGrade, maximum: finalGrade, withSubstitute: finalGrade, substituteUsed: false, requiredCode: null, required: null, achievable: official !== null && official >= target, finalGrade, passed: official !== null && official >= target }
  }
  if (formula.rawFormulas) {
    return simulateIntraluCourse(course, formula, hypothetical, target)
  }
  const substitute = hypothetical.ES ?? hypothetical.SUST ?? course.evaluaciones.find((item) => item.codigo === "ES")?.nota ?? course.notaSustitutorio ?? undefined
  const current = course.evaluaciones.some((item) => item.nota !== null) ? round(score(course, formula, {}, false, substitute), formula.reglaRedondeoFinal) : null
  const projectedRaw = score(course, formula, hypothetical, false)
  const substituteRaw = substitute !== undefined ? score(course, formula, hypothetical, false, substitute) : projectedRaw
  const finalRaw = substitute !== undefined && formula.sustitutorio.habilitado
    ? formula.sustitutorio.soloSiMejora ? Math.max(projectedRaw, substituteRaw) : substituteRaw
    : projectedRaw
  const finalGrade = round(finalRaw, formula.reglaRedondeoFinal)
  const maximum = round(score(course, formula, {}, true, formula.sustitutorio.habilitado ? formula.escalaMax : undefined), formula.reglaRedondeoFinal)
  const missing = formula.componentes.flatMap((component) => component.subEvaluaciones?.length
    ? component.subEvaluaciones.filter((item) => !course.evaluaciones.some((grade) => grade.codigo === item.codigo && grade.nota !== null)).map((item) => item.codigo)
    : (!course.evaluaciones.some((grade) => grade.codigo === component.codigo && grade.nota !== null) ? [component.codigo] : []))
  const required = missing.length ? (() => {
    let low = 0
    let high = formula.escalaMax
    const otherPending = Object.fromEntries(missing.slice(1).map((code) => [code, 0]))
    for (let index = 0; index < 20; index += 1) {
      const middle = (low + high) / 2
      const trial = { ...otherPending, [missing[0]]: middle }
      if (round(score(course, formula, trial, false), formula.reglaRedondeoFinal) >= target) high = middle
      else low = middle
    }
    return round(score(course, formula, { ...otherPending, [missing[0]]: formula.escalaMax }, false), formula.reglaRedondeoFinal) >= target
      ? Math.ceil(high * 100) / 100
      : null
  })() : null
  const boundedRequired = required
  return { current, projected: round(projectedRaw, formula.reglaRedondeoFinal), maximum, withSubstitute: round(substituteRaw, formula.reglaRedondeoFinal), substituteUsed: substitute !== undefined && substituteRaw > projectedRaw, requiredCode: missing[0] ?? null, required: boundedRequired, achievable: maximum >= target, finalGrade, passed: finalGrade >= target }
}

function simulateIntraluCourse(course: ImportedCourse, formula: CourseFormula, hypothetical: Record<string, number>, target: number): SimulationResult {
  const raw = formula.rawFormulas!
  const actual = course.notaDecimalPeriodo ?? course.notaFinal
  const ordinary = intraluScore(course, formula, hypothetical, false)
  const officialSubstitute = course.evaluaciones.find((item) => item.codigo === "ES")?.nota
  const substitute = hypothetical.ES ?? hypothetical.SUST ?? (officialSubstitute && officialSubstitute > 0 ? officialSubstitute : undefined) ?? course.notaSustitutorio ?? undefined
  const withSubstitute = substitute === undefined ? ordinary : intraluScore(course, formula, hypothetical, false, substitute)
  const final = substitute === undefined ? ordinary : formula.sustitutorio.soloSiMejora ? Math.max(ordinary, withSubstitute) : withSubstitute
  const references = [...new Set([...(raw.practicas ? expressionVariables(raw.practicas) : []), ...(raw.teoria ? expressionVariables(raw.teoria) : []), ...(raw.laboratorio ? expressionVariables(raw.laboratorio) : [])])].filter((item) => !["PP", "PL", "PT"].includes(item))
  const missing = references.filter((code) => !course.evaluaciones.some((item) => item.codigo === code && item.nota !== null) && hypothetical[code] === undefined)
  if (formula.sustitutorio.habilitado && !course.evaluaciones.some((item) => item.codigo === "ES" && item.nota !== null) && hypothetical.ES === undefined && !missing.includes("ES")) missing.push("ES")
  const maximum = intraluScore(course, formula, {}, true, formula.sustitutorio.habilitado ? formula.escalaMax : undefined)
  const required = missing.length ? (() => {
    let low = 0
    let high = formula.escalaMax
    const baseline = Object.fromEntries(missing.slice(1).map((code) => [code, 0]))
    for (let iteration = 0; iteration < 20; iteration += 1) {
      const middle = (low + high) / 2
      const trial = { ...baseline, [missing[0]]: middle }
      if (intraluScore(course, formula, trial, false, trial.ES ?? trial.SUST) >= target) high = middle
      else low = middle
    }
    const maximumTrial = { ...baseline, [missing[0]]: formula.escalaMax }
    return intraluScore(course, formula, maximumTrial, false, maximumTrial.ES ?? maximumTrial.SUST) >= target ? Math.ceil(high * 100) / 100 : null
  })() : null
  return {
    current: actual ?? (course.evaluaciones.some((item) => item.nota !== null) ? intraluScore(course, formula, {}, false) : null),
    projected: Math.trunc((ordinary + Number.EPSILON) * 10) / 10,
    maximum,
    withSubstitute,
    substituteUsed: substitute !== undefined && (formula.sustitutorio.soloSiMejora ? withSubstitute > ordinary : true),
    requiredCode: missing[0] ?? null,
    required,
    achievable: maximum >= target,
    finalGrade: Math.trunc((final + Number.EPSILON) * 10) / 10,
    passed: round(Math.trunc((final + Number.EPSILON) * 10) / 10, formula.reglaRedondeoFinal) >= target,
  }
}

export function editableTemplate(code: string): CourseFormula {
  return { codigoCurso: code, version: "editable-1", origen: "plantilla", sistema: "Libre", componentes: [{ codigo: "EP", nombre: "Evaluación parcial", tipo: "examen", peso: 30 }, { codigo: "PC", nombre: "Prácticas", tipo: "practica", peso: 30 }, { codigo: "EF", nombre: "Evaluación final", tipo: "examen", peso: 40 }], sustitutorio: { habilitado: false, reemplazaCodigos: [], soloSiMejora: true }, notaMinimaAprobatoria: 10.5, reglaRedondeoFinal: "nearest", escalaMax: 20 }
}
