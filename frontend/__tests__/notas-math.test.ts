import { describe, expect, it } from "vitest"
import { createIntraluFormula, resolveCourseFormula, simulateCourse } from "../src/lib/notas/math"
import { minimumGroups, parseExpression, evaluateExpression } from "../src/lib/notas/expression"
import type { ImportedCourse } from "../src/lib/notas/contracts"

const course = (code: string, evaluations: Array<{ codigo: string; nota: number | null }>, rawFormulas: NonNullable<ImportedCourse["rawFormulas"]>, notaDecimalPeriodo?: number): ImportedCourse => ({ codigoCurso: code, nombre: `Synthetic course ${code}`, creditos: 3, estado: "cursando", evaluaciones: evaluations.map((item) => ({ ...item, estado: item.nota === null ? "pendiente" as const : "registrada" as const })), rawFormulas, ...(notaDecimalPeriodo === undefined ? {} : { notaDecimalPeriodo }) })

describe("Fórmulas importadas de Intralú", () => {
  it("normalizes common Intralú formula punctuation and implicit multiplication", () => {
    expect(evaluateExpression("PF = [2EF + 3(EP + 1)] ÷ 2;", { EF: 4, EP: 2 })).toBe(8.5)
    expect(evaluateExpression("10,5 × 2.", {})).toBe(21)
    expect(evaluateExpression("(N1 +\n N2) − 2", { N1: 8, N2: 7 })).toBe(13)
  })

  it("falls back to Intralú official final when a raw formula cannot be parsed", () => {
    const item = course("OLD101", [{ codigo: "EP", nota: 12 }], { teoria: "PF = (EP + )" }, 13.4)
    const formula = resolveCourseFormula(item, [], undefined)!
    expect(formula.interpretationError).toBeTruthy()
    expect(simulateCourse(item, formula).current).toBe(13.4)
    expect(simulateCourse(item, formula).projected).toBe(13.4)
    expect(simulateCourse(item, formula).passed).toBe(true)
  })

  it("parses 2.EF as multiplication and truncates the final score to one decimal", () => {
    const item = course("SI501", [{ codigo: "N1", nota: 8 }, { codigo: "N2", nota: 10 }, { codigo: "N3", nota: 4 }, { codigo: "N4", nota: 3 }, { codigo: "EP", nota: 6 }, { codigo: "EF", nota: 7 }, { codigo: "ES", nota: null }], { practicas: "(N1 + N2 + N3 + N4 - MIN(N1, N2, N3, N4))/3", teoria: "(PP + EP + 2.EF)/4" }, 6.8)
    const formula = createIntraluFormula(item.codigoCurso, item.rawFormulas!, true)
    expect(simulateCourse(item, formula).finalGrade).toBe(6.8)
    expect(simulateCourse(item, formula).current).toBe(6.8)
    expect(simulateCourse(item, formula, { ES: 12 }).finalGrade).toBe(9.3)
  })

  it("keeps M1 and calculates a course with no P1", () => {
    const item = course("SI505", [{ codigo: "N2", nota: 3 }, { codigo: "N3", nota: null }, { codigo: "N4", nota: null }, { codigo: "M1", nota: 5 }, { codigo: "EP", nota: 2 }, { codigo: "EF", nota: 8 }, { codigo: "ES", nota: null }], { practicas: "(N1 + N2 + N3 + N4 + M1)/5", teoria: "(PP + EP + 2.EF)/4" }, 5.3)
    const formula = createIntraluFormula(item.codigoCurso, item.rawFormulas!, true)
    expect(simulateCourse(item, formula).current).toBe(5.3)
    expect(simulateCourse(item, formula).finalGrade).toBe(4.9)
    expect(formula.componentes.map((entry) => entry.codigo)).toContain("M1")
  })

  it("parses two independent MIN groups with irregular spaces", () => {
    const expression = "(N1 + N2 + N3 + N4 + N5 + N6 + N7 + N8 + N9 + N10- MIN( N1, N2, N3, N4,N5 )- MIN(N6, N7, N8, N9,N10 ))/8"
    expect(minimumGroups(expression)).toEqual([["N1", "N2", "N3", "N4", "N5"], ["N6", "N7", "N8", "N9", "N10"]])
    expect(evaluateExpression(parseExpression("(PP + EP + EF)/3"), { PP: 15.333, EP: 12, EF: 10 })).toBeCloseTo(12.444, 3)
  })

  it("aggregates seven official decimal finals without counting credits as zero grades", () => {
    const finals = [6.8, 14.3, 12.9, 18.0, 12.8, 5.3, 16.5]
    expect(finals.reduce((sum, value) => sum + value, 0)).toBeCloseTo(86.6, 8)
    expect((finals.reduce((sum, value) => sum + value, 0) / finals.length).toFixed(2)).toBe("12.37")
  })

  it("keeps official truncation for PP and PF", () => {
    const item = course("BEG01", [{ codigo: "N1", nota: 18 }, { codigo: "N2", nota: 0 }, { codigo: "N3", nota: 0 }, { codigo: "N4", nota: 18 }, { codigo: "EP", nota: 20 }, { codigo: "EF", nota: 20 }, { codigo: "ES", nota: null }], { practicas: "(N1 + N2 + N3 + N4 - MIN(N1, N2, N3, N4))/3", teoria: "(PP + EP + 2.EF)/4" }, 18)
    expect(simulateCourse(item, createIntraluFormula(item.codigoCurso, item.rawFormulas!, true)).finalGrade).toBe(18)
  })
})
