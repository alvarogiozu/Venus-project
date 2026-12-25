import type { CourseSimulation, ImportDiff, ImportPayload, ImportedCourse } from "./contracts"

const key = (periodo: string, code: string) => `${periodo}::${code}`

export function mergeImportWithLocalState(previous: ImportPayload | null, incoming: ImportPayload): { payload: ImportPayload; diff: ImportDiff } {
  if (!previous) {
    const count = incoming.periodos.reduce((sum, period) => sum + period.cursos.length, 0)
    return { payload: incoming, diff: { nuevosCursos: count, notasActualizadas: 0, cursosSinCambios: 0, periodosActualizados: incoming.periodos.length } }
  }
  const periods = new Map(previous.periodos.map((period) => [period.periodo, { ...period, cursos: [...period.cursos] }]))
  const diff: ImportDiff = { nuevosCursos: 0, notasActualizadas: 0, cursosSinCambios: 0, periodosActualizados: 0 }
  for (const nextPeriod of incoming.periodos) {
    const current = periods.get(nextPeriod.periodo)
    if (!current) {
      periods.set(nextPeriod.periodo, { ...nextPeriod, cursos: [...nextPeriod.cursos] })
      diff.nuevosCursos += nextPeriod.cursos.length
      diff.periodosActualizados += 1
      continue
    }
    let changed = false
    const courses = new Map(current.cursos.map((course) => [course.codigoCurso, course]))
    for (const nextCourse of nextPeriod.cursos) {
      const old = courses.get(nextCourse.codigoCurso)
      if (!old) {
        courses.set(nextCourse.codigoCurso, nextCourse)
        diff.nuevosCursos += 1
        changed = true
      } else {
        const updated = mergeCourse(old, nextCourse)
        if (JSON.stringify(updated) !== JSON.stringify(old)) {
          courses.set(nextCourse.codigoCurso, updated)
          diff.notasActualizadas += 1
          changed = true
        } else diff.cursosSinCambios += 1
      }
    }
    if (changed) diff.periodosActualizados += 1
    periods.set(nextPeriod.periodo, { ...current, ...nextPeriod, cursos: [...courses.values()] })
  }
  return { payload: { ...incoming, periodos: [...periods.values()] }, diff }
}

export function mergeSimulationsWithLocalState(existing: CourseSimulation[], imported: CourseSimulation[] = []): CourseSimulation[] {
  const simulations = new Map(existing.map((simulation) => [simulation.codigoCurso, simulation]))
  for (const simulation of imported) simulations.set(simulation.codigoCurso, simulation)
  return [...simulations.values()]
}

function mergeCourse(old: ImportedCourse, next: ImportedCourse): ImportedCourse {
  const grades = new Map(old.evaluaciones.map((grade) => [grade.codigo, grade]))
  for (const grade of next.evaluaciones) grades.set(grade.codigo, grade)
  return { ...old, ...next, evaluaciones: [...grades.values()] }
}
