import { describe, expect, it } from "vitest"
import { exportBackup, importBackup } from "./backup"
import { editableTemplate, simulateCourse } from "./math"
import { mergeImportWithLocalState } from "./merge"
import { parseImportedGrades } from "./parser"
import type { CourseFormula, ImportPayload, ImportedCourse } from "./contracts"

const course: ImportedCourse = { codigoCurso: "BMA01", nombre: "Cálculo Diferencial", creditos: 4, estado: "cursando", evaluaciones: [{ codigo: "PC1", nota: 4, estado: "registrada" }, { codigo: "PC2", nota: 10, estado: "registrada" }, { codigo: "PC3", nota: 15, estado: "registrada" }, { codigo: "EP", nota: 12, estado: "registrada" }, { codigo: "EF", nota: null, estado: "pendiente" }] }
const formula: CourseFormula = { codigoCurso: "BMA01", version: "test", origen: "personalizada", sistema: "Libre", componentes: [{ codigo: "PC", nombre: "Prácticas", tipo: "practica", peso: 40, subEvaluaciones: [{ codigo: "PC1", nombre: "PC1" }, { codigo: "PC2", nombre: "PC2" }, { codigo: "PC3", nombre: "PC3" }], cantidadTotal: 3, cantidadEliminadas: 1 }, { codigo: "EP", nombre: "Parcial", tipo: "examen", peso: 20 }, { codigo: "EF", nombre: "Final", tipo: "examen", peso: 40 }], sustitutorio: { habilitado: true, reemplazaCodigos: ["EF"], soloSiMejora: true }, notaMinimaAprobatoria: 10.5, reglaRedondeoFinal: "nearest", escalaMax: 20 }

describe("motor de simulación y parser locales", () => {
  it("elimina la práctica más baja antes de ponderar", () => {
    const result = simulateCourse(course, formula)
    expect(result.current).toBe(7)
  })

  it("aplica sustitutorio solo cuando mejora el componente reemplazado", () => {
    const low = simulateCourse(course, formula, { EF: 12, SUST: 8 })
    const high = simulateCourse(course, formula, { EF: 8, SUST: 15 })
    expect(low.substituteUsed).toBe(false)
    expect(high.substituteUsed).toBe(true)
    expect(high.finalGrade).toBeGreaterThan(low.finalGrade)
  })

  it("calcula una nota mínima requerida y detecta el máximo alcanzable", () => {
    const result = simulateCourse(course, formula, {}, 11)
    expect(result.required).toBeGreaterThan(0)
    expect(result.required).toBeLessThanOrEqual(20)
    expect(result.achievable).toBe(true)
  })

  it("parsea TSV con coma decimal y estados NSP/SD", () => {
    const result = parseImportedGrades("Código\tNombre\tCréditos\tPeriodo\tEstado\tEP\tPC1\nBMA-01\tCálculo Diferencial\t4,0\t2026-I\tcursando\tNSP\t13,5\nBFI01\tFísica I\t4\t2026-II\taprobado\tSD\t-")
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.payload.periodos[0].cursos[0].codigoCurso).toBe("BMA01")
      expect(result.payload.periodos[0].cursos[0].evaluaciones[0].estado).toBe("NSP")
      expect(result.payload.periodos[0].cursos[0].evaluaciones[1].nota).toBe(13.5)
      expect(result.payload.periodos).toHaveLength(2)
      expect(result.payload.periodos[1].cursos[0].estado).toBe("aprobado")
      expect(result.payload.periodos[1].cursos[0].evaluaciones[1].estado).toBe("pendiente")
    }
  })

  it("fusiona de manera idempotente y conserva los cursos locales no reportados", () => {
    const old: ImportPayload = { schemaVersion: 1, origen: "paste", fechaCaptura: "2026-12-25T00:00:00Z", periodos: [{ periodo: "2026-I", cursos: [course, { ...course, codigoCurso: "BFI01", nombre: "Física I" }] }] }
    const incoming: ImportPayload = { schemaVersion: 1, origen: "extension", fechaCaptura: "2026-12-26T00:00:00Z", periodos: [{ periodo: "2026-I", cursos: [{ ...course, evaluaciones: [...course.evaluaciones, { codigo: "EF", nota: 14, estado: "registrada" }] }] }] }
    const simulations = [{ codigoCurso: "BMA01", periodo: "2026-I", formula, notasHipoteticas: { EF: 18 }, meta: 13, updatedAt: "2026-12-25T00:00:00Z" }]
    const result = mergeImportWithLocalState(old, incoming)
    expect(result.payload.periodos[0].cursos).toHaveLength(2)
    expect(result.payload.periodos[0].cursos[0].evaluaciones.at(-1)?.nota).toBe(14)
    expect(simulations[0].notasHipoteticas.EF).toBe(18)
    expect(mergeImportWithLocalState(result.payload, incoming).diff.notasActualizadas).toBe(0)
  })

  it("exporta e importa un respaldo cifrado AES-GCM", async () => {
    const payload: ImportPayload = { schemaVersion: 1, origen: "demo", fechaCaptura: "2026-12-25T00:00:00Z", periodos: [{ periodo: "demo", cursos: [course] }] }
    const encrypted = await exportBackup({ schemaVersion: 1, importState: payload, simulations: [], meta: null }, "frase segura")
    expect(encrypted).toContain("venus-notas-encrypted")
    await expect(importBackup(encrypted, "incorrecta")).rejects.toThrow()
    const restored = await importBackup(encrypted, "frase segura")
    expect(restored.importState?.periodos[0].cursos[0].codigoCurso).toBe("BMA01")
  })

  it("marca explícitamente la plantilla como editable", () => {
    expect(editableTemplate("BFI01").origen).toBe("plantilla")
  })
})
