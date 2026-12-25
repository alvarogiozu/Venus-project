import type { CourseFormula, ImportedCourse, RoundingRule } from "./contracts"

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

export function simulateCourse(course: ImportedCourse, formula: CourseFormula, hypothetical: Record<string, number> = {}, target = formula.notaMinimaAprobatoria): SimulationResult {
  const current = course.evaluaciones.some((item) => item.nota !== null) ? round(score(course, formula, {}, false), formula.reglaRedondeoFinal) : null
  const projectedRaw = score(course, formula, hypothetical, false)
  const substituteRaw = hypothetical.SUST !== undefined ? score(course, formula, hypothetical, false, hypothetical.SUST) : projectedRaw
  const finalRaw = hypothetical.SUST !== undefined && formula.sustitutorio.habilitado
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
  return { current, projected: round(projectedRaw, formula.reglaRedondeoFinal), maximum, withSubstitute: round(substituteRaw, formula.reglaRedondeoFinal), substituteUsed: hypothetical.SUST !== undefined && substituteRaw > projectedRaw, requiredCode: missing[0] ?? null, required: boundedRequired, achievable: maximum >= target, finalGrade, passed: finalGrade >= target }
}

export function editableTemplate(code: string): CourseFormula {
  return { codigoCurso: code, version: "editable-1", origen: "plantilla", sistema: "Libre", componentes: [{ codigo: "EP", nombre: "Evaluación parcial", tipo: "examen", peso: 30 }, { codigo: "PC", nombre: "Prácticas", tipo: "practica", peso: 30 }, { codigo: "EF", nombre: "Evaluación final", tipo: "examen", peso: 40 }], sustitutorio: { habilitado: false, reemplazaCodigos: [], soloSiMejora: true }, notaMinimaAprobatoria: 10.5, reglaRedondeoFinal: "nearest", escalaMax: 20 }
}
