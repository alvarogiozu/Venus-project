import { validateFormula, type CourseFormula } from "./contracts"

export async function loadCourseFormulas(): Promise<CourseFormula[]> {
  const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "https://venus.leaduni.org/api"
  try {
    const response = await fetch(`${base}/notas/formulas`, { credentials: "omit", cache: "no-store", headers: { Accept: "application/json" } })
    if (!response.ok) return []
    const body: unknown = await response.json()
    if (!Array.isArray(body)) return []
    return body.map(validateFormula).filter((item): item is CourseFormula => Boolean(item))
  } catch { return [] }
}
