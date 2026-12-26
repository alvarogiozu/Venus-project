"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import * as Slider from "@radix-ui/react-slider"
import { ArrowDownToLine, FileUp, ShieldCheck, Trash2, Upload, X } from "lucide-react"
import { createBackupPayload, exportBackup, importBackup } from "../../src/lib/notas/backup"
import { resolveCourseFormula, simulateCourse } from "../../src/lib/notas/math"
import { expressionVariables, minimumGroups } from "../../src/lib/notas/expression"
import { mergeImportWithLocalState, mergeSimulationsWithLocalState } from "../../src/lib/notas/merge"
import { parseImportedGrades } from "../../src/lib/notas/parser"
import { clearLocalState, deleteSimulation, readLocalState, saveImportState, saveSimulation } from "../../src/lib/notas/storage"
import { loadCourseFormulas } from "../../src/lib/notas/formula-service"
import { validateImportPayload } from "../../src/lib/notas/contracts"
import type { CourseFormula, CourseSimulation, ImportDiff, ImportPayload, ImportedCourse, LocalMeta } from "../../src/lib/notas/contracts"
import { AverageGauge, CareerProgress, CourseComparisonChart, HistoryChart } from "./notas-charts"

const card = "rounded-xl border border-border bg-card/80 p-4 shadow-sm"
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/60 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"

interface ExtensionPort {
  postMessage(message: unknown): void
  disconnect(): void
  onMessage: { addListener(listener: (message: Record<string, unknown>) => void): void }
  onDisconnect: { addListener(listener: () => void): void }
}

interface ExternalRuntime {
  sendMessage(id: string, message: unknown, callback: (response?: { message?: string; ok?: boolean }) => void): void
  connect(id: string, options?: { name?: string }): ExtensionPort
  lastError?: { message?: string }
}

const getExtensionRuntime = () => (window as Window & { chrome?: { runtime?: ExternalRuntime } }).chrome?.runtime

function IntraluFormulaReadout({ formula, course, hypothetical }: { formula: CourseFormula; course: ImportedCourse; hypothetical: Record<string, number> }) {
  const groups = (() => {
    try { return formula.rawFormulas?.practicas ? minimumGroups(formula.rawFormulas.practicas) : [] } catch { return [] }
  })()
  return <div className="space-y-3">
    <h4 className="text-sm font-semibold">Fórmula de Intralú</h4>
    {formula.sustitutorio.habilitado && <p className="text-xs text-muted-foreground">ES reemplaza EF conforme a la regla del curso; se conserva el resultado ordinario si el sustitutorio no mejora el promedio.</p>}
    {Object.entries(formula.rawFormulas ?? {}).map(([name, expression]) => expression && <p key={name} className="text-xs"><span className="mr-2 text-muted-foreground">{name}</span><code className="break-words rounded bg-muted px-1.5 py-1 text-foreground">{expression}</code></p>)}
    {groups.map((group, index) => {
      const present = group.flatMap((code) => {
        const score = hypothetical[code] ?? course.evaluaciones.find((item) => item.codigo === code)?.nota ?? null
        return score === null ? [] : [{ code, score }]
      })
      const dropped = present.length ? [...present].sort((left, right) => left.score - right.score)[0].code : null
      return <p key={`${index}:${group.join("-")}`} className="text-xs text-muted-foreground">{dropped ? <>Se elimina <strong className="font-semibold text-primary">{dropped}</strong> en este grupo: {group.join(", ")}.</> : `Menor de este grupo pendiente: ${group.join(", ")}.`}</p>
    })}
  </div>
}

function demoPayload(): ImportPayload {
  return { schemaVersion: 1, origen: "demo", fechaCaptura: new Date().toISOString(), facultad: "Datos de demostración", periodos: [{ periodo: "2026-I · demostración", cursos: [
    { codigoCurso: "BMA01", nombre: "Cálculo Diferencial", creditos: 4, estado: "cursando", evaluaciones: [{ codigo: "PC1", nota: 13, estado: "registrada" }, { codigo: "PC2", nota: 15, estado: "registrada" }, { codigo: "EP", nota: 11, estado: "registrada" }, { codigo: "EF", nota: null, estado: "pendiente" }] },
    { codigoCurso: "BFI01", nombre: "Física I", creditos: 4, estado: "cursando", evaluaciones: [{ codigo: "PC1", nota: 12, estado: "registrada" }, { codigo: "EP", nota: 9, estado: "registrada" }, { codigo: "EF", nota: null, estado: "pendiente" }] },
    { codigoCurso: "BF101", nombre: "Geometría Analítica", creditos: 3, estado: "cursando", evaluaciones: [{ codigo: "EP", nota: 14, estado: "registrada" }, { codigo: "EF", nota: null, estado: "pendiente" }] },
  ] }] }
}

function assessmentCodes(formula: CourseFormula | undefined): string[] {
  if (!formula || formula.interpretationError) return []
  const formulaCodes = formula.rawFormulas
    ? Object.values(formula.rawFormulas)
      .filter((expression): expression is string => Boolean(expression))
      .flatMap((expression) => expressionVariables(expression))
      .filter((code) => !["PP", "PL", "PT"].includes(code))
    : formula.componentes.flatMap((component) => component.subEvaluaciones?.map((item) => item.codigo) ?? [component.codigo])
  const substituteCodes = formula.sustitutorio?.habilitado ? ["ES"] : []
  return [...new Set([...formulaCodes, ...substituteCodes])]
}

export function NotasWorkspace() {
  const [payload, setPayload] = useState<ImportPayload | null>(null)
  const [simulations, setSimulations] = useState<CourseSimulation[]>([])
  const [meta, setMeta] = useState<LocalMeta | null>(null)
  const [formulas, setFormulas] = useState<CourseFormula[]>([])
  const [tab, setTab] = useState<"simulador" | "historial" | "horario">("simulador")
  const [textInput, setTextInput] = useState("")
  const [message, setMessage] = useState("")
  const [expanded, setExpanded] = useState<string | null>(null)
  const [clearConfirm, setClearConfirm] = useState(false)
  const [phrase, setPhrase] = useState("")
  const [historyFilter, setHistoryFilter] = useState("todos")
  const [averageTarget, setAverageTarget] = useState(10.5)
  const [viewPeriod, setViewPeriod] = useState<string | null>(null)
  const [selectedAssessments, setSelectedAssessments] = useState<Record<string, string>>({})
  const [pendingImport, setPendingImport] = useState<{ payload: ImportPayload | null; simulations?: CourseSimulation[] } | null>(null)
  const [pendingDiff, setPendingDiff] = useState<ImportDiff | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkTab, setLinkTab] = useState<"extension" | "paste">("extension")
  const [extensionState, setExtensionState] = useState<"unknown" | "ready" | "missing" | "pending">("unknown")
  const [importScope, setImportScope] = useState<"history" | "current">("history")
  const [linkMessage, setLinkMessage] = useState("")
  const [importing, setImporting] = useState(false)
  const [importProgress, setImportProgress] = useState<{ periodo: string; cursoActual: string; completados: number; total: number } | null>(null)
  const importPort = useRef<ExtensionPort | null>(null)

  useEffect(() => {
    let active = true
    readLocalState().then((state) => { if (active) { setPayload(state.importState); setSimulations(state.simulations); setMeta(state.meta) } }).catch(() => setMessage("No se pudo abrir IndexedDB. Revisa los permisos de almacenamiento del navegador."))
    loadCourseFormulas().then((items) => { if (active) setFormulas(items) })
    return () => { active = false }
  }, [])

  useEffect(() => () => importPort.current?.disconnect(), [])

  const currentPeriod = payload?.periodos.find((period) => period.periodo === (viewPeriod ?? payload.periodoActual)) ?? payload?.periodos.at(-1)
  const courses = useMemo(() => currentPeriod?.cursos.map((course) => ({ ...course, periodo: currentPeriod.periodo })) ?? [], [currentPeriod])
  const currentMetrics = courses.map((course) => {
    const saved = simulations.find((item) => item.codigoCurso === course.codigoCurso)
    const formula = resolveCourseFormula(course, formulas, saved)
    const result = formula ? simulateCourse(course, formula, saved?.notasHipoteticas ?? {}, saved?.meta ?? formula.notaMinimaAprobatoria) : null
    const official = course.notaDecimalPeriodo ?? course.notaFinal ?? null
    const simulationActive = Boolean(saved && (Object.keys(saved.notasHipoteticas).length > 0 || saved.formula.origen === "personalizada"))
    const projected = simulationActive && result ? result.finalGrade : official
    return { course, formula, result, official, projected, simulationActive, saved }
  })
  const weighted = currentMetrics.reduce((acc, item) => {
    const risk = item.result && item.formula && item.result.maximum < item.formula.notaMinimaAprobatoria ? 1 : 0
    if (item.course.estado === "retirado") return acc
    if (item.official === null || !Number.isFinite(item.official)) return { ...acc, risk: acc.risk + risk }
    const credits = item.course.creditos
    const projected = item.projected ?? item.official
    return { officialSum: acc.officialSum + item.official * credits, projectedSum: acc.projectedSum + projected * credits, credits: acc.credits + credits, courses: acc.courses + 1, risk: acc.risk + risk }
  }, { officialSum: 0, projectedSum: 0, credits: 0, courses: 0, risk: 0 })
  const historyMetrics = useMemo(() => {
    let sum = 0
    let credits = 0
    return [...(payload?.periodos ?? [])].sort((left, right) => left.periodo.localeCompare(right.periodo)).map((period) => {
      const eligible = period.cursos.filter((course) => course.estado !== "retirado" && (course.notaDecimalPeriodo ?? course.notaFinal) !== null && (course.notaDecimalPeriodo ?? course.notaFinal) !== undefined)
      const periodCredits = period.cursos.filter((course) => course.estado !== "retirado").reduce((total, course) => total + course.creditos, 0)
      const weightedValue = eligible.reduce((total, course) => total + (course.notaDecimalPeriodo ?? course.notaFinal ?? 0) * course.creditos, 0)
      const gradedCredits = eligible.reduce((total, course) => total + course.creditos, 0)
      sum += weightedValue; credits += gradedCredits
      return { period: period.periodo, courses: eligible.length, totalCourses: period.cursos.length, average: period.kpis?.promedioPeriodo ?? period.promedioPeriodo ?? (gradedCredits ? weightedValue / gradedCredits : null), cumulative: period.promedioAcumulado ?? (credits ? sum / credits : null), credits: periodCredits }
    })
  }, [payload])

  function previewPayload(incoming: ImportPayload | null, incomingSimulations?: CourseSimulation[]) {
    const diff = incoming ? mergeImportWithLocalState(payload, incoming).diff : { nuevosCursos: 0, notasActualizadas: 0, cursosSinCambios: 0, periodosActualizados: 0 }
    setPendingImport({ payload: incoming, simulations: incomingSimulations })
    setPendingDiff(diff)
  }

  async function confirmImport() {
    if (!pendingImport) return
    const warningCount = pendingImport.payload?.periodos.reduce((sum, period) => sum + (period.warningCount ?? 0), 0) ?? 0
    if (pendingImport.payload) {
      const merged = mergeImportWithLocalState(payload, pendingImport.payload)
      const nextMeta = { ultimaActualizacion: new Date().toISOString(), origen: pendingImport.payload.origen }
      await saveImportState(merged.payload, nextMeta)
      setPayload(merged.payload); setMeta(nextMeta)
    }
    if (pendingImport.simulations) {
      const next = mergeSimulationsWithLocalState(simulations, pendingImport.simulations)
      for (const simulation of pendingImport.simulations) await saveSimulation(simulation)
      setSimulations(next)
    }
    const diff = pendingDiff
    setPendingImport(null); setPendingDiff(null)
    if (pendingImport.payload?.origen === "demo") setMessage("Datos sintéticos de demostración. No provienen de Intralú.")
    else setMessage(`Actualización local: ${diff?.nuevosCursos ?? 0} cursos nuevos, ${diff?.notasActualizadas ?? 0} cursos con cambios y ${diff?.cursosSinCambios ?? 0} sin cambios.${warningCount ? ` ${warningCount} detalles no se pudieron consultar; se conservó la información del listado.` : ""}`)
  }

  async function importText() {
    const parsed = parseImportedGrades(textInput)
    if (!parsed.ok) { setMessage(parsed.errors.join(" ")); return }
    previewPayload(parsed.payload); setTextInput("")
  }

  async function readFile(file?: File) {
    if (!file) return
    const content = await file.text()
    try {
      const backup = await importBackup(content, phrase || undefined)
      if (backup.schemaVersion === 1 && Array.isArray(backup.simulations)) {
        previewPayload(backup.importState ? { ...backup.importState, origen: "file" } : null, backup.simulations)
      }
    } catch {
      const parsed = parseImportedGrades(content)
      if (parsed.ok) previewPayload({ ...parsed.payload, origen: "file" })
      else setMessage("No se pudo validar el archivo. Comprueba el formato y la frase de paso.")
    }
  }

  async function exportLocal(encrypted: boolean) {
    if (encrypted && !phrase.trim()) { setMessage("Ingresa una frase de paso para cifrar el respaldo."); return }
    const json = await exportBackup(createBackupPayload(payload, simulations, meta), encrypted ? phrase : undefined)
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }))
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "venus-notas-respaldo.json"; anchor.click(); URL.revokeObjectURL(url)
  }

  async function changeGrade(course: ImportedCourse & { periodo: string }, code: string, value: number, activeFormula?: CourseFormula) {
    const prior = simulations.find((item) => item.codigoCurso === course.codigoCurso)
    const formula = activeFormula ?? resolveCourseFormula(course, formulas, prior)
    if (!formula) return
    const next: CourseSimulation = { codigoCurso: course.codigoCurso, periodo: course.periodo, formula, notasHipoteticas: { ...prior?.notasHipoteticas, [code]: value }, meta: prior?.meta ?? formula.notaMinimaAprobatoria, updatedAt: new Date().toISOString() }
    await saveSimulation(next); setSimulations((current) => [...current.filter((item) => item.codigoCurso !== next.codigoCurso), next])
  }

  async function doClear() {
    await clearLocalState(); setPayload(null); setSimulations([]); setMeta(null); setClearConfirm(false); setMessage("Se borraron los datos de notas y simulaciones de este navegador.")
  }

  function connectExtension() {
    setLinkOpen(true)
    setExtensionState("pending")
    const extensionId = process.env.NEXT_PUBLIC_VENUS_NOTAS_EXTENSION_ID
    const runtime = getExtensionRuntime()
    if (!extensionId || !runtime?.sendMessage) {
      setExtensionState("missing")
      setLinkMessage("No se detectó un puente de extensión configurado. Abre el popup o usa pegar tabla / cargar JSON.")
      return
    }
    runtime.sendMessage(extensionId, { type: "PING" }, (response) => {
      setExtensionState(runtime.lastError || !response?.ok ? "missing" : "ready")
      setLinkMessage(runtime.lastError?.message ? "No se pudo contactar la extensión. Comprueba que esté instalada y usa su popup." : response?.ok ? "Extensión detectada. Abre Intralú y pulsa Vincular ahora para leer los datos locales." : "La extensión respondió con un formato no reconocido.")
    })
  }

  function startExtensionImport() {
    const extensionId = process.env.NEXT_PUBLIC_VENUS_NOTAS_EXTENSION_ID
    const runtime = getExtensionRuntime()
    if (!extensionId || !runtime?.connect) { setLinkMessage("No se detectó el puente. Abre el popup para conceder permiso y vuelve aquí."); return }
    setImporting(true)
    setImportProgress({ periodo: "Preparando importación", cursoActual: "", completados: 0, total: 0 })
    setLinkMessage("")
    try {
      const port = runtime.connect(extensionId, { name: "VENUS_NOTAS" })
      importPort.current = port
      port.onMessage.addListener((message) => {
        if (message.type === "IMPORT_STARTED") return
        if (message.type === "IMPORT_PROGRESS") {
          setImportProgress({ periodo: String(message.periodo ?? ""), cursoActual: String(message.cursoActual ?? ""), completados: Number(message.completados ?? 0), total: Number(message.total ?? 0) })
          return
        }
        if (message.type === "IMPORT_COMPLETE") {
          const validation = validateImportPayload(message.payload)
          setImporting(false); setImportProgress(null); port.disconnect(); importPort.current = null
          if (!validation.ok || !validation.value) { setLinkMessage("La extensión devolvió datos que no pasaron la validación local."); return }
          setLinkOpen(false)
          previewPayload(validation.value)
          return
        }
        if (message.type === "IMPORT_ERROR") {
          setImporting(false); setImportProgress(null); setLinkMessage(typeof message.message === "string" ? message.message : "No se pudo completar la importación.")
          port.disconnect(); importPort.current = null
        }
      })
      port.onDisconnect.addListener(() => {
        if (importPort.current !== port) return
        importPort.current = null
        setImporting(false); setImportProgress(null); setLinkMessage("Se cerró la conexión con la extensión. Puedes volver a intentarlo.")
      })
      port.postMessage({ type: "START_IMPORT", scope: importScope })
    } catch {
      importPort.current = null; setImporting(false); setImportProgress(null)
      setLinkMessage("No se pudo conectar con la extensión. Comprueba su instalación y el ID configurado.")
    }
  }

  function cancelExtensionImport() {
    importPort.current?.postMessage({ type: "CANCEL_IMPORT" })
    setLinkMessage("Cancelando importación…")
  }

  const runDemo = () => previewPayload(demoPayload())

  return <main className="min-h-dvh px-4 py-6 text-foreground md:px-8 md:py-8">
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Venus · espacio académico local</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">Notas y simulador</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">Organiza tus evaluaciones y calcula escenarios con datos que permanecen en este navegador.</p></div>
        <div className="flex flex-wrap items-center gap-2"><div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true"/><span>Guardado solo en este dispositivo</span></div><button className={button} onClick={connectExtension}><Upload className="h-4 w-4"/>Vincular Intralú</button><button className={button} onClick={runDemo}>Probar demo</button><details className="relative"><summary className={`${button} cursor-pointer list-none`}>Respaldo y datos</summary><div className="absolute right-0 z-20 mt-2 w-[min(22rem,calc(100vw-2rem))] space-y-3 rounded-xl border border-border bg-card p-4 shadow-xl"><label className="block text-xs text-muted-foreground" htmlFor="backup-passphrase">Frase de paso (solo para cifrar o abrir respaldo cifrado)<input id="backup-passphrase" type="password" autoComplete="new-password" value={phrase} onChange={(event) => setPhrase(event.target.value)} className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/></label><div className="flex flex-wrap gap-2"><label className={button}><FileUp className="h-4 w-4"/>Importar JSON<input type="file" accept="application/json,.json" className="sr-only" onChange={(event) => void readFile(event.target.files?.[0])}/></label><button className={button} onClick={() => void exportLocal(false)}><ArrowDownToLine className="h-4 w-4"/>Exportar JSON</button><button className={button} onClick={() => void exportLocal(true)}>Exportar cifrado</button><button className={`${button} text-destructive`} onClick={() => setClearConfirm(true)}><Trash2 className="h-4 w-4"/>Borrar datos</button></div><p className="text-xs text-muted-foreground">Notas e historial permanecen en este navegador; no se sincronizan entre dispositivos. El respaldo cifrado usa una frase de paso.</p></div></details></div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <AverageGauge official={weighted.credits ? weighted.officialSum / weighted.credits : currentPeriod?.kpis?.promedioPeriodo ?? null} projected={weighted.credits ? weighted.projectedSum / weighted.credits : currentPeriod?.kpis?.promedioPeriodo ?? null} target={averageTarget} onTargetChange={setAverageTarget}/>
        <CareerProgress earned={currentPeriod?.kpis?.creditosAcumulados ?? 89} required={207}/>
        <section className="rounded-xl border border-border bg-card/80 p-4 sm:col-span-2" aria-label="Cobertura del promedio">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">Resumen del periodo</h2><label htmlFor="period-select" className="sr-only">Periodo visible</label><select id="period-select" value={currentPeriod?.periodo ?? ""} onChange={(event) => setViewPeriod(event.target.value)} className="rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{payload?.periodos.map((period) => <option key={period.periodo} value={period.periodo}>{period.periodo}</option>)}</select></div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2"><p className="text-sm">Promedio oficial <strong className="ml-1 tabular-nums">{weighted.credits ? (weighted.officialSum / weighted.credits).toFixed(2) : currentPeriod?.kpis?.promedioPeriodo?.toFixed(2) ?? "—"}</strong></p><p className="text-sm">Promedio proyectado <strong className="ml-1 tabular-nums">{weighted.credits ? (weighted.projectedSum / weighted.credits).toFixed(2) : currentPeriod?.kpis?.promedioPeriodo?.toFixed(2) ?? "—"}</strong></p></div>
          <p className="mt-2 text-xs text-muted-foreground">Basado en {weighted.courses} de {courses.length} cursos · {weighted.credits} créditos{weighted.courses < courses.length ? "; los cursos sin nota final válida no se cuentan como cero" : ""}.</p><p className="mt-1 text-xs text-muted-foreground">Cursos sin margen aprobatorio: {weighted.risk}</p>
        </section>
      </div>
      <nav className="flex gap-2 border-b border-border" aria-label="Secciones de notas"><button className={`px-3 py-2 text-sm ${tab === "simulador" ? "border-b-2 border-primary font-semibold" : "text-muted-foreground"}`} onClick={() => setTab("simulador")}>Simulador</button><button className={`px-3 py-2 text-sm ${tab === "historial" ? "border-b-2 border-primary font-semibold" : "text-muted-foreground"}`} onClick={() => setTab("historial")}>Historial</button><button className={`px-3 py-2 text-sm ${tab === "horario" ? "border-b-2 border-primary font-semibold" : "text-muted-foreground"}`} onClick={() => setTab("horario")}>Horario actual</button></nav>
      {currentPeriod?.kpis && <div className="flex flex-wrap gap-x-5 gap-y-2 rounded-xl border border-border bg-card/60 px-4 py-3 text-xs" aria-label="Indicadores importados de Intralú"><span>Mérito x Espec. <strong className="ml-1 text-foreground">{currentPeriod.kpis.meritoEspecialidad ?? "—"}</strong></span><span>Promedio oficial Intralú <strong className="ml-1 tabular-nums text-foreground">{currentPeriod.kpis.promedioPeriodo !== undefined && currentPeriod.kpis.promedioPeriodo !== null ? currentPeriod.kpis.promedioPeriodo.toFixed(3).replace(/0+$/, "").replace(/\.$/, "") : "Pendiente de cierre"}</strong></span><span>Créditos llevados <strong className="ml-1 tabular-nums text-foreground">{currentPeriod.kpis.creditosLlevados ?? "—"}</strong></span></div>}

      {payload?.origen === "demo" && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-foreground">Datos de demostración sintéticos. No provienen de Intralú ni representan notas reales.</p>}
      {message && <div role="status" className="flex items-start justify-between gap-3 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm"><p>{message}</p><button className="rounded p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Cerrar mensaje" onClick={() => setMessage("")}><X className="h-4 w-4"/></button></div>}

      {pendingImport && <div role="alertdialog" aria-modal="true" aria-labelledby="import-title" className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"><section className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-xl"><h2 id="import-title" className="text-lg font-semibold">Revisar actualización local</h2><p className="mt-2 text-sm text-muted-foreground">Confirma el resumen antes de mezclar los datos. Las simulaciones y metas existentes se conservan.</p><dl className="mt-4 grid grid-cols-2 gap-3 text-sm"><div className="rounded-lg border border-border p-3"><dt className="text-muted-foreground">Cursos nuevos</dt><dd className="mt-1 text-lg font-semibold">{pendingDiff?.nuevosCursos ?? 0}</dd></div><div className="rounded-lg border border-border p-3"><dt className="text-muted-foreground">Cursos con cambios</dt><dd className="mt-1 text-lg font-semibold">{pendingDiff?.notasActualizadas ?? 0}</dd></div><div className="rounded-lg border border-border p-3"><dt className="text-muted-foreground">Sin cambios</dt><dd className="mt-1 text-lg font-semibold">{pendingDiff?.cursosSinCambios ?? 0}</dd></div><div className="rounded-lg border border-border p-3"><dt className="text-muted-foreground">Periodos afectados</dt><dd className="mt-1 text-lg font-semibold">{pendingDiff?.periodosActualizados ?? 0}</dd></div></dl><div className="mt-5 flex justify-end gap-2"><button autoFocus className={button} onClick={() => { setPendingImport(null); setPendingDiff(null) }}>Volver</button><button className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void confirmImport()}>Confirmar importación local</button></div></section></div>}

      {linkOpen && <div role="dialog" aria-modal="true" aria-labelledby="link-title" className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-4"><section className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-xl"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Importación de solo lectura</p><h2 id="link-title" className="mt-1 text-xl font-semibold">Vincular Intralú</h2></div><button className="rounded p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Cerrar vinculación" onClick={() => setLinkOpen(false)}><X className="h-5 w-5"/></button></div><div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">Paso 1</p><p className="mt-1 text-sm font-medium">Extensión</p><p className="mt-1 text-xs text-muted-foreground">{extensionState === "ready" ? "Detectada" : extensionState === "pending" ? "Comprobando" : "No detectada"}</p></div><div className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">Paso 2</p><p className="mt-1 text-sm font-medium">Sesión en Intralú</p><a href="https://alumnos.uni.edu.pe/informacion-academica/cursos" target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-primary underline">Abrir Intralú</a><p className="mt-1 text-xs text-muted-foreground">La página se abre manualmente.</p></div><div className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">Paso 3</p><p className="mt-1 text-sm font-medium">Alcance</p><select aria-label="Alcance de importación" value={importScope} onChange={(event) => setImportScope(event.target.value as "history" | "current")} className="mt-2 w-full rounded border border-input bg-background px-2 py-1.5 text-xs"><option value="history">Ciclo actual e historial</option><option value="current">Solo ciclo actual</option></select></div></div><div className="mt-5 flex flex-wrap gap-2 border-b border-border pb-2"><button className={`px-3 py-2 text-sm ${linkTab === "extension" ? "border-b-2 border-primary font-semibold" : "text-muted-foreground"}`} onClick={() => setLinkTab("extension")}>Extensión</button><button className={`px-3 py-2 text-sm ${linkTab === "paste" ? "border-b-2 border-primary font-semibold" : "text-muted-foreground"}`} onClick={() => setLinkTab("paste")}>Pegar tabla / cargar archivo</button></div>{linkTab === "extension" ? <div className="mt-4 space-y-3"><p className="text-sm text-muted-foreground">La extensión solicita permiso después del clic en su popup. Regresa aquí para iniciar lectura local; el resultado no se envía a servidores Venus.</p><button className={button} disabled={extensionState === "pending" || importing} onClick={extensionState === "ready" ? startExtensionImport : connectExtension}>{importing ? "Importación en curso" : extensionState === "ready" ? "Vincular ahora" : extensionState === "pending" ? "Comprobando extensión…" : "Comprobar extensión"}</button>{importing && importProgress && <div className="space-y-2 rounded-lg border border-border p-3"><label htmlFor="intralu-progress" className="text-xs text-muted-foreground">{importProgress.total ? `${importProgress.completados} de ${importProgress.total} cursos` : importProgress.periodo}</label>{importProgress.total > 0 && <progress id="intralu-progress" className="block h-2 w-full accent-primary" value={importProgress.completados} max={importProgress.total}/>}<p className="text-sm">{importProgress.periodo}{importProgress.cursoActual ? ` ? ${importProgress.cursoActual}` : ""}</p><button className={button} onClick={cancelExtensionImport}>Cancelar</button></div>}{linkMessage && <p role="status" className="text-sm text-muted-foreground">{linkMessage}</p>}</div> : <div className="mt-4 space-y-3"><label htmlFor="notas-paste-dialog" className="text-sm font-medium">Tabla tabulada o JSON</label><textarea id="notas-paste-dialog" value={textInput} onChange={(event) => setTextInput(event.target.value)} rows={5} placeholder={'Código\tNombre\tCréditos\tPeriodo\tEP\tEF'} className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/><div className="flex flex-wrap gap-2"><button className={button} onClick={() => void importText()}>Revisar datos</button><label className={button}><FileUp className="h-4 w-4"/>Cargar JSON<input type="file" accept="application/json,.json" className="sr-only" onChange={(event) => { setLinkOpen(false); void readFile(event.target.files?.[0]) }}/></label></div></div>}<p className="mt-5 border-t border-border pt-3 text-xs text-muted-foreground">Solo lectura académica tras una acción explícita. No se solicitan contraseñas. El token CSRF se usa solo en memoria para la petición same-origin; no se conserva ni se envía a Venus. El guardado ocurre en este navegador.</p></section></div>}


      {tab === "simulador" && <>
              <CourseComparisonChart courses={currentMetrics.map(({ course, official, projected, result }) => ({ code: course.codigoCurso, name: course.nombre, official, projected, state: (result?.passed ?? (official !== null && official >= 10.5)) ? "Aprobado" as const : result?.achievable ? "En riesgo" as const : "Crítico" as const }))}/>
        {!courses.length ? <section className={`${card} grid gap-4 md:grid-cols-[1.3fr_1fr]`}><div><h2 className="text-lg font-semibold">Empieza con tus cursos</h2><p className="mt-1 text-sm text-muted-foreground">Vincula Intralú con la extensión, pega una tabla o prueba el flujo de demostración.</p><div className="mt-4 flex flex-wrap gap-2"><button className={button} onClick={() => document.getElementById("notas-paste")?.focus()}><Upload className="h-4 w-4"/>Pegar tabla / cargar JSON</button><button className={button} onClick={runDemo}>Probar demo</button><button className={button} onClick={connectExtension}>Comprobar extensión</button></div></div><div className="space-y-3"><label htmlFor="notas-paste" className="text-sm font-medium">Tabla tabulada o JSON</label><textarea id="notas-paste" value={textInput} onChange={(event) => setTextInput(event.target.value)} rows={4} placeholder={'Código\tNombre\tCréditos\tEP\tEF'} className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/><button className={button} onClick={importText}>Importar localmente</button></div></section> : <>
          <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">{currentPeriod?.periodo ?? "Cursos actuales"}</h2><span className="text-xs text-muted-foreground">{formulas.length ? "Catálogo público conectado" : "Sin fórmulas oficiales cargadas"}</span></div>
          <div className="grid gap-4 lg:grid-cols-2">{currentMetrics.map(({ course, formula, result, official, projected, saved }) => {
            const expandedNow = expanded === course.codigoCurso
            const references = assessmentCodes(formula)
            const selectedCode = selectedAssessments[course.codigoCurso] && references.includes(selectedAssessments[course.codigoCurso]) ? selectedAssessments[course.codigoCurso] : ""
            const focusCode = selectedCode || references.find((code) => !course.evaluaciones.some((item) => item.codigo === code && item.nota !== null)) || ""
            const grade = saved?.notasHipoteticas[focusCode] ?? course.evaluaciones.find((item) => item.codigo === focusCode)?.nota ?? 10.5
            const passed = result?.passed ?? (official !== null && official >= 10.5)
            const achievable = result?.achievable ?? official !== null
            const attendance = course.asistencia && course.asistencia.cantidadClasesRegistradas > 0 ? Math.max(0, Math.min(100, course.asistencia.cantidadAsistencias / course.asistencia.cantidadClasesRegistradas * 100)) : null
            const persistFormula = (updated: CourseFormula) => { const next: CourseSimulation = { codigoCurso: course.codigoCurso, periodo: course.periodo, formula: updated, notasHipoteticas: saved?.notasHipoteticas ?? {}, meta: saved?.meta ?? updated.notaMinimaAprobatoria, updatedAt: new Date().toISOString() }; void saveSimulation(next).then(() => setSimulations((items) => [...items.filter((item) => item.codigoCurso !== course.codigoCurso), next])) }
            const resetCourse = async () => { await deleteSimulation(course.codigoCurso); setSimulations((items) => items.filter((item) => item.codigoCurso !== course.codigoCurso)) }
            return <article key={`${course.periodo}:${course.codigoCurso}`} className="rounded-xl border border-border bg-card/80 p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{course.codigoCurso}</span><span className="rounded-full border border-border px-2 py-0.5 text-[11px]">{formula?.interpretationError ? "F\u00F3rmula no interpretable" : formula?.origen === "intralu" ? "Fórmula de Intralú" : formula?.origen === "oficial" && formula.verificado ? "Oficial · sílabo Venus" : saved?.notasHipoteticas && Object.keys(saved.notasHipoteticas).length ? "Simulación activa" : formula ? "Editable" : "Sin fórmula"}</span></div><h3 className="mt-1 truncate font-semibold">{course.nombre}</h3><p className="mt-1 text-xs text-muted-foreground">{course.creditos} créditos · {course.evaluaciones.filter((item) => item.nota !== null).length} notas registradas</p></div><div className="text-right"><p className="text-[11px] text-muted-foreground">Oficial / proyectado</p><p className="font-semibold tabular-nums">{official?.toFixed(1) ?? "—"} <span className="text-muted-foreground">/</span> {projected?.toFixed(1) ?? "—"}</p><span className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[10px] ${passed ? "border-emerald-400/30 text-emerald-300" : achievable ? "border-amber-400/30 text-amber-200" : "border-rose-400/30 text-rose-200"}`}>{passed ? "Asegurado" : achievable ? "En riesgo" : "Crítico"}</span></div></div>
              {course.evaluaciones.some((item) => item.reclamo !== undefined && item.reclamo !== null) && <p className="mt-2 text-xs text-muted-foreground">Reclamo referencial: {course.evaluaciones.filter((item) => item.reclamo !== undefined && item.reclamo !== null).map((item) => `${item.codigo} ${item.reclamo}`).join(" · ")}. No reemplaza la nota registrada.</p>}
              {course.asistencia && <div className="mt-3"><div className="flex justify-between gap-2 text-xs"><span>Asistencia {course.asistencia.cantidadAsistencias}/{course.asistencia.cantidadClasesRegistradas} · {Math.max(0, course.asistencia.cantidadClasesRegistradas - course.asistencia.cantidadAsistencias)} inasistencias</span><strong className={`tabular-nums ${attendance !== null && attendance < 40 ? "text-rose-300" : attendance !== null && attendance < 70 ? "text-amber-200" : "text-emerald-300"}`}>{attendance === null ? "Sin clases registradas" : `${attendance.toFixed(1)}%`}</strong></div><div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`Asistencia de ${course.nombre}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={attendance ?? 0}><div className={`h-full rounded-full ${attendance !== null && attendance < 40 ? "bg-rose-400" : attendance !== null && attendance < 70 ? "bg-amber-300" : "bg-emerald-400"}`} style={{ width: `${attendance ?? 0}%` }}/></div></div>}
              {formula && references.length > 0 && <div className="mt-4 grid gap-3 border-t border-border pt-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <label className="text-xs text-muted-foreground">Evaluación a simular<select aria-label={`Evaluación a simular de ${course.nombre}`} value={focusCode} onChange={(event) => setSelectedAssessments((items) => ({ ...items, [course.codigoCurso]: event.target.value }))} className="mt-1 block w-full rounded-md border border-input bg-background px-2 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><option value="">Elige una evaluación</option>{references.map((code) => <option key={code} value={code}>{course.evaluaciones.find((item) => item.codigo === code)?.etiquetaLegible ?? code}</option>)}</select></label>
                {focusCode && <><label className="text-xs text-muted-foreground">Nota<input aria-label={`Nota hipotética para ${focusCode} de ${course.nombre}`} type="number" min="0" max="20" step="0.1" value={grade} onChange={(event) => void changeGrade(course, focusCode, Math.max(0, Math.min(20, Number(event.target.value))), formula)} className="mt-1 block w-24 rounded-md border border-input bg-background px-2 py-2 text-sm tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/></label><div className="relative sm:col-span-2"><div className="pointer-events-none absolute left-[52.5%] top-0 z-10 h-4 border-l border-dashed border-amber-300/80" aria-hidden="true"/><Slider.Root aria-label={`Simular ${focusCode} de ${course.nombre}`} min={0} max={20} step={0.1} value={[grade]} onValueChange={([value]) => void changeGrade(course, focusCode, value, formula)} className="relative flex h-7 w-full touch-none items-center"><Slider.Track className="relative h-2 grow overflow-hidden rounded-full bg-muted"><Slider.Range className="absolute h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-400"/></Slider.Track><Slider.Thumb className="block h-5 w-5 rounded-full border-2 border-violet-100 bg-violet-500 shadow-md outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-300 focus-visible:ring-offset-2 focus-visible:ring-offset-background"/></Slider.Root><div className="flex justify-between text-[10px] text-muted-foreground"><span>0</span><span>10.5 aprobatorio</span><span>20</span></div></div></>}</div>}
              {formula && result && <p className="mt-2 text-xs text-muted-foreground">{result.passed ? "Aprobado según esta proyección." : result.achievable ? result.required !== null ? `Con las otras evaluaciones pendientes en 0, necesitas ${result.required.toFixed(2)} en ${result.requiredCode} para llegar a ${saved?.meta ?? formula.notaMinimaAprobatoria}.` : `Las otras evaluaciones pendientes también deben aportar para llegar a ${saved?.meta ?? formula.notaMinimaAprobatoria}.` : "La meta no es alcanzable con los componentes configurados."}</p>}
              <div className="mt-3 flex items-center justify-between border-t border-border pt-3"><button className={button} aria-expanded={expandedNow} onClick={() => setExpanded(expandedNow ? null : course.codigoCurso)}>{expandedNow ? "Cerrar desglose" : "Desglose"}</button>{saved && <button className="rounded-lg px-3 py-2 text-xs text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void resetCourse()}>Restaurar valores de Intralú</button>}</div>
              {expandedNow && <div className="mt-3 grid gap-4 border-t border-border pt-4 md:grid-cols-2"><div>{course.evaluaciones.length > 0 && <section aria-label="Evaluaciones y notas" className="mb-4 rounded-lg border border-border p-3"><h4 className="text-sm font-semibold">Evaluaciones</h4><ul className="mt-2 space-y-1">{course.evaluaciones.map((item) => <li key={item.codigo} className="flex justify-between gap-3 text-xs"><span>{item.etiquetaLegible ?? item.codigo}</span><span className="tabular-nums">{item.nota === null ? `Evaluación no rendida · ${item.estado}` : item.nota.toFixed(1)}{item.reclamo !== undefined && item.reclamo !== null ? ` · reclamo ${item.reclamo}` : ""}</span></li>)}</ul></section>}{formula?.interpretationError && <p role="status" className="mb-3 rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-xs text-amber-100">F&#243;rmula no interpretable. Se muestra el promedio final oficial de Intral&#250;; no se calcula una proyecci&#243;n.</p>}{formula?.rawFormulas && <IntraluFormulaReadout formula={formula} course={course} hypothetical={saved?.notasHipoteticas ?? {}}/>}{!formula && <p className="text-sm text-muted-foreground">No hay fórmula disponible para este curso. La evaluación oficial se muestra arriba; no se propone un examen ficticio.</p>}{formula && !formula.rawFormulas && <><h4 className="text-sm font-semibold">Componentes de fórmula</h4><ul className="mt-2 space-y-2">{formula.componentes.map((component) => <li key={component.codigo} className="flex items-center justify-between gap-3 text-sm"><span>{component.nombre} <span className="font-mono text-xs text-muted-foreground">{component.codigo}</span></span><label className="flex items-center gap-1 text-muted-foreground"><input aria-label={`Peso ${component.nombre}`} type="number" min="0" max="100" value={component.peso} onChange={(event) => persistFormula({ ...formula, origen: "personalizada", verificado: false, componentes: formula.componentes.map((entry) => entry.codigo === component.codigo ? { ...entry, peso: Math.max(0, Math.min(100, Number(event.target.value))) } : entry) })} className="w-16 rounded border border-input bg-background px-2 py-1 text-foreground"/>%</label></li>)}</ul></>}</div><div className="space-y-2"><h4 className="text-sm font-semibold">Escenarios rápidos</h4>{result && <p className="text-xs text-muted-foreground">Sustitutorio: {result.withSubstitute.toFixed(1)}{result.substituteUsed ? " · aplicado" : " · no mejora"}</p>}<div className="flex flex-wrap gap-2">{focusCode && result && <><button className={button} onClick={() => void changeGrade(course, focusCode, Math.max(0, Math.min(20, result.required ?? formula?.notaMinimaAprobatoria ?? 10.5)), formula)}>Aprobar justo</button><button className={button} onClick={() => void changeGrade(course, focusCode, Math.max(0, Math.min(20, saved?.meta ?? formula?.notaMinimaAprobatoria ?? 10.5)), formula)}>Meta</button><button className={button} onClick={() => void changeGrade(course, focusCode, 20, formula)}>Máximo alcanzable</button></>}</div><div className="flex flex-wrap gap-3 pt-2"><Link className="text-sm text-primary underline-offset-4 hover:underline" href={course.cursoId ? `/curso/${course.cursoId}` : "/recursos"}>Recursos</Link><Link className="text-sm text-primary underline-offset-4 hover:underline" href={course.cursoId ? `/curso/${course.cursoId}` : "/malla"}>Curso en Venus</Link><Link className="text-sm text-primary underline-offset-4 hover:underline" href="/foro">Foro</Link></div></div></div>}
            </article>
          })}</div>
        </>}
      </>}

      {tab === "historial" && <section className="space-y-4">
        <HistoryChart points={historyMetrics.map((item) => ({ period: item.period, average: item.average, cumulative: item.cumulative, credits: item.credits }))}/>
        <div className="rounded-xl border border-border bg-card/80 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Historial por periodo</h2><label className="text-sm">Filtrar estado<select value={historyFilter} onChange={(event) => setHistoryFilter(event.target.value)} className="ml-2 rounded-md border border-input bg-background px-2 py-1.5 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><option value="todos">Todos</option><option value="cursando">En curso</option><option value="aprobado">Aprobado</option><option value="desaprobado">Desaprobado</option><option value="retirado">Retirado</option></select></label></div>
          {historyMetrics.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[42rem] text-left text-sm"><thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="pb-2 font-medium">Periodo</th><th className="pb-2 font-medium">Cursos con nota</th><th className="pb-2 font-medium">Créditos del ciclo</th><th className="pb-2 font-medium">Promedio oficial</th><th className="pb-2 font-medium">Acumulado</th><th className="pb-2 font-medium">Detalle</th></tr></thead><tbody>{historyMetrics.map((metric) => { const period = payload?.periodos.find((item) => item.periodo === metric.period); const shown = (period?.cursos ?? []).filter((course) => historyFilter === "todos" || course.estado === historyFilter); const excluded = (period?.cursos ?? []).filter((course) => course.estado === "retirado" || (course.notaDecimalPeriodo ?? course.notaFinal) == null).length; return <tr key={metric.period} className="border-b border-border/70"><td className="py-3 font-medium">{metric.period}</td><td>{shown.length}<span className="text-muted-foreground"> / {metric.totalCourses}</span></td><td className="tabular-nums">{metric.credits}</td><td className="tabular-nums">{metric.average?.toFixed(2) ?? "—"}</td><td className="tabular-nums">{metric.cumulative?.toFixed(2) ?? "—"}</td><td><details><summary className="cursor-pointer text-xs text-primary underline underline-offset-4">Ver cursos</summary><ul className="mt-2 space-y-1 text-xs">{shown.map((course) => <li key={course.codigoCurso} className="flex justify-between gap-4"><span>{course.codigoCurso} &#183; {course.nombre}</span><span className="tabular-nums">{(course.notaDecimalPeriodo ?? course.notaFinal)?.toFixed(1) ?? "—"}</span></li>)}</ul>{excluded > 0 && <p className="mt-2 text-xs text-muted-foreground" title="Cursos retirados o sin nota final no participan en el promedio">{excluded} curso(s) retirado(s) o sin nota excluidos del promedio.</p>}</details></td></tr>})}</tbody></table></div> : <p className="mt-4 text-sm text-muted-foreground">El historial aparecerá después de importar tus periodos.</p>}
          <p className="mt-3 text-xs text-muted-foreground">Promedios ponderados calculados con cursos que tienen nota final válida. Los estados de Malla y Agenda no se modifican.</p>
        </div>
      </section>}

      {tab === "horario" && <section className="rounded-xl border border-border bg-card/80 p-4"><h2 className="text-lg font-semibold">Horario actual</h2><p className="mt-1 text-sm text-muted-foreground">Bloques leídos de la tabla semanal de Intralú y guardados solo en este navegador.</p>{currentPeriod?.horarioSemanal?.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{["LUNES", "MARTES", "MIÉRCOLES", "JUEVES", "VIERNES", "SÁBADO", "DOMINGO"].map((day) => { const blocks = currentPeriod.horarioSemanal?.filter((block) => block.dia?.toUpperCase() === day).sort((a, b) => (a.horaInicio ?? "").localeCompare(b.horaInicio ?? "")) ?? []; return <section key={day} className="min-h-28 rounded-lg border border-border/80 bg-background/60 p-3"><h3 className="text-xs font-semibold tracking-wide text-muted-foreground">{day}</h3>{blocks.length ? <ul className="mt-2 space-y-2">{blocks.map((block, index) => { const clash = blocks.some((other, otherIndex) => otherIndex !== index && block.horaInicio && other.horaInicio && block.horaFin && other.horaFin && block.horaInicio < other.horaFin && other.horaInicio < block.horaFin); return <li key={`${block.codigoCurso}-${block.horaInicio}-${index}`} className={`rounded-lg border px-2.5 py-2 text-xs ${clash ? "border-rose-400/50 bg-rose-400/10" : "border-violet-400/30 bg-violet-400/10"}`}><div className="flex justify-between gap-2 font-medium"><span>{block.codigoCurso} · {block.seccion ?? ""}</span><span className="tabular-nums">{block.horaInicio ?? "—"}–{block.horaFin ?? "—"}</span></div><p className="mt-1 text-muted-foreground">{[block.tipoSesion, block.aula].filter(Boolean).join(" · ") || "Sesión"}{clash ? " · Cruce detectado" : ""}</p></li>})}</ul> : <p className="mt-2 text-xs text-muted-foreground">Sin bloques.</p>}</section>})}</div> : <div className="mt-4 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{currentPeriod?.horarioEstado === "table-not-found" ? "No se encontró la tabla de horario en el HTML del periodo. Si sigue ocurriendo, comparte solo una copia anonimizada de su estructura (sin nombres, códigos de alumno, docentes ni atributos de sesión)." : currentPeriod?.horarioEstado === "no-recognized-blocks" ? "La tabla está presente, pero sus celdas no coinciden con el formato de bloque esperado. Hace falta revisar HTML anonimizado de una celda td-clase." : "No hay bloques de horario importados para este periodo. Vuelve a vincular Intralú con la extensión para actualizarlo."}</div>}</section>}

      {clearConfirm && <div role="alertdialog" aria-modal="true" aria-labelledby="clear-title" className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"><div className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl"><h3 id="clear-title" className="font-semibold">Borrar notas y simulaciones</h3><p className="mt-2 text-sm text-muted-foreground">Se eliminarán periodos, notas importadas, simulaciones y metadatos de este navegador. Esta acción no se puede deshacer.</p><div className="mt-4 flex justify-end gap-2"><button className={button} onClick={() => setClearConfirm(false)}>Cancelar</button><button className="rounded-lg bg-destructive px-3 py-2 text-sm font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void doClear()}>Borrar todo</button></div></div></div>}

      <p className="text-xs text-muted-foreground">{meta ? `Última actualización local: ${new Date(meta.ultimaActualizacion).toLocaleString()}` : "Las notas no se envían a Venus API, Supabase ni servicios de IA."}</p>
    </div>
  </main>
}
