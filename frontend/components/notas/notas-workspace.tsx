"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowDownToLine, FileUp, ShieldCheck, Trash2, Upload, X } from "lucide-react"
import { createBackupPayload, exportBackup, importBackup } from "../../src/lib/notas/backup"
import { editableTemplate, simulateCourse } from "../../src/lib/notas/math"
import { mergeImportWithLocalState } from "../../src/lib/notas/merge"
import { parseImportedGrades } from "../../src/lib/notas/parser"
import { clearLocalState, readLocalState, saveImportState, saveSimulation } from "../../src/lib/notas/storage"
import { loadCourseFormulas } from "../../src/lib/notas/formula-service"
import type { CourseFormula, CourseSimulation, ImportDiff, ImportPayload, ImportedCourse, LocalMeta } from "../../src/lib/notas/contracts"

const card = "rounded-xl border border-border bg-card/80 p-4 shadow-sm"
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/60 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"

function demoPayload(): ImportPayload {
  return { schemaVersion: 1, origen: "demo", fechaCaptura: new Date().toISOString(), facultad: "Datos de demostración", periodos: [{ periodo: "2026-I · demostración", cursos: [
    { codigoCurso: "BMA01", nombre: "Cálculo Diferencial", creditos: 4, estado: "cursando", evaluaciones: [{ codigo: "PC1", nota: 13, estado: "registrada" }, { codigo: "PC2", nota: 15, estado: "registrada" }, { codigo: "EP", nota: 11, estado: "registrada" }, { codigo: "EF", nota: null, estado: "pendiente" }] },
    { codigoCurso: "BFI01", nombre: "Física I", creditos: 4, estado: "cursando", evaluaciones: [{ codigo: "PC1", nota: 12, estado: "registrada" }, { codigo: "EP", nota: 9, estado: "registrada" }, { codigo: "EF", nota: null, estado: "pendiente" }] },
    { codigoCurso: "BF101", nombre: "Geometría Analítica", creditos: 3, estado: "cursando", evaluaciones: [{ codigo: "EP", nota: 14, estado: "registrada" }, { codigo: "EF", nota: null, estado: "pendiente" }] },
  ] }] }
}

export function NotasWorkspace() {
  const [payload, setPayload] = useState<ImportPayload | null>(null)
  const [simulations, setSimulations] = useState<CourseSimulation[]>([])
  const [meta, setMeta] = useState<LocalMeta | null>(null)
  const [formulas, setFormulas] = useState<CourseFormula[]>([])
  const [tab, setTab] = useState<"simulador" | "historial">("simulador")
  const [textInput, setTextInput] = useState("")
  const [message, setMessage] = useState("")
  const [expanded, setExpanded] = useState<string | null>(null)
  const [clearConfirm, setClearConfirm] = useState(false)
  const [phrase, setPhrase] = useState("")
  const [historyFilter, setHistoryFilter] = useState("todos")
  const [pendingImport, setPendingImport] = useState<{ payload: ImportPayload | null; simulations?: CourseSimulation[] } | null>(null)
  const [pendingDiff, setPendingDiff] = useState<ImportDiff | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkTab, setLinkTab] = useState<"extension" | "paste">("extension")
  const [extensionState, setExtensionState] = useState<"unknown" | "ready" | "missing" | "pending">("unknown")
  const [importScope, setImportScope] = useState<"history" | "current">("history")
  const [linkMessage, setLinkMessage] = useState("")

  useEffect(() => {
    let active = true
    readLocalState().then((state) => { if (active) { setPayload(state.importState); setSimulations(state.simulations); setMeta(state.meta) } }).catch(() => setMessage("No se pudo abrir IndexedDB. Revisa los permisos de almacenamiento del navegador."))
    loadCourseFormulas().then((items) => { if (active) setFormulas(items) })
    return () => { active = false }
  }, [])

  const courses = useMemo(() => payload?.periodos.flatMap((period) => period.cursos.map((course) => ({ ...course, periodo: period.periodo }))).filter((course) => course.estado === "cursando") ?? [], [payload])
  const currentPeriod = payload?.periodos.at(-1)
  const weighted = courses.reduce((acc, course) => {
    const formula = formulas.find((item) => item.codigoCurso === course.codigoCurso) ?? editableTemplate(course.codigoCurso)
    const sim = simulateCourse(course, formula, simulations.find((item) => item.codigoCurso === course.codigoCurso)?.notasHipoteticas ?? {})
    return { sum: acc.sum + (sim.finalGrade || 0) * course.creditos, credits: acc.credits + course.creditos, risk: acc.risk + (sim.maximum < formula.notaMinimaAprobatoria ? 1 : 0) }
  }, { sum: 0, credits: 0, risk: 0 })

  function previewPayload(incoming: ImportPayload | null, incomingSimulations?: CourseSimulation[]) {
    const diff = incoming ? mergeImportWithLocalState(payload, incoming).diff : { nuevosCursos: 0, notasActualizadas: 0, cursosSinCambios: 0, periodosActualizados: 0 }
    setPendingImport({ payload: incoming, simulations: incomingSimulations })
    setPendingDiff(diff)
  }

  async function confirmImport() {
    if (!pendingImport) return
    if (pendingImport.payload) {
      const merged = mergeImportWithLocalState(payload, pendingImport.payload)
      const nextMeta = { ultimaActualizacion: new Date().toISOString(), origen: pendingImport.payload.origen }
      await saveImportState(merged.payload, nextMeta)
      setPayload(merged.payload); setMeta(nextMeta)
    }
    if (pendingImport.simulations) {
      const next = [...simulations.filter((item) => !pendingImport.simulations?.some((incoming) => incoming.codigoCurso === item.codigoCurso)), ...pendingImport.simulations]
      for (const simulation of pendingImport.simulations) await saveSimulation(simulation)
      setSimulations(next)
    }
    const diff = pendingDiff
    setPendingImport(null); setPendingDiff(null)
    if (pendingImport.payload?.origen === "demo") setMessage("Datos de demostración / adaptador pendiente de mapeo real. No provienen de Intralú.")
    else setMessage(`Actualización local: ${diff?.nuevosCursos ?? 0} cursos nuevos, ${diff?.notasActualizadas ?? 0} cursos con cambios y ${diff?.cursosSinCambios ?? 0} sin cambios.`)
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

  async function changeGrade(course: ImportedCourse & { periodo: string }, code: string, value: number) {
    const prior = simulations.find((item) => item.codigoCurso === course.codigoCurso)
    const formula = formulas.find((item) => item.codigoCurso === course.codigoCurso) ?? prior?.formula ?? editableTemplate(course.codigoCurso)
    const next: CourseSimulation = { codigoCurso: course.codigoCurso, periodo: course.periodo, formula: prior?.formula ?? formula, notasHipoteticas: { ...prior?.notasHipoteticas, [code]: value }, meta: prior?.meta ?? formula.notaMinimaAprobatoria, updatedAt: new Date().toISOString() }
    await saveSimulation(next); setSimulations((current) => [...current.filter((item) => item.codigoCurso !== next.codigoCurso), next])
  }

  async function doClear() {
    await clearLocalState(); setPayload(null); setSimulations([]); setMeta(null); setClearConfirm(false); setMessage("Se borraron los datos de notas y simulaciones de este navegador.")
  }

  function connectExtension() {
    setLinkOpen(true)
    setExtensionState("pending")
    const extensionId = process.env.NEXT_PUBLIC_VENUS_NOTAS_EXTENSION_ID
    const runtime = (window as Window & { chrome?: { runtime?: { sendMessage?: (id: string, message: unknown, callback: (response?: { message?: string; ok?: boolean }) => void) => void; lastError?: { message?: string } } } }).chrome?.runtime
    if (!extensionId || !runtime?.sendMessage) {
      setExtensionState("missing")
      setLinkMessage("No se detectó un puente de extensión configurado. Abre el popup o usa pegar tabla / cargar JSON.")
      return
    }
    runtime.sendMessage(extensionId, { type: "PING" }, (response) => {
      setExtensionState(runtime.lastError || !response?.ok ? "missing" : "ready")
      setLinkMessage(runtime.lastError?.message ? "No se pudo contactar la extensión. Comprueba que esté instalada y usa su popup." : response?.ok ? "Extensión detectada. El adaptador de Intralú sigue pendiente del mapeo real." : "La extensión respondió con un formato no reconocido.")
    })
  }

  function startExtensionImport() {
    const extensionId = process.env.NEXT_PUBLIC_VENUS_NOTAS_EXTENSION_ID
    const runtime = (window as Window & { chrome?: { runtime?: { sendMessage?: (id: string, message: unknown, callback: (response?: { message?: string }) => void) => void; lastError?: { message?: string } } } }).chrome?.runtime
    if (!extensionId || !runtime?.sendMessage) { setLinkMessage("Abre el popup de Venus Notas para comprobar Intralú."); return }
    runtime.sendMessage(extensionId, { type: "START_IMPORT", scope: importScope }, (response) => setLinkMessage(runtime.lastError?.message ?? response?.message ?? "El adaptador de Intralú está pendiente de mapeo real."))
  }

  const runDemo = () => previewPayload(demoPayload())

  return <main className="min-h-dvh px-4 py-6 text-foreground md:px-8 md:py-8">
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Venus · espacio académico local</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">Notas y simulador</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">Organiza tus evaluaciones y calcula escenarios con datos que permanecen en este navegador.</p></div>
        <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true"/><span>Guardado solo en este dispositivo</span></div>
      </header>

      <section className="grid gap-3 sm:grid-cols-3" aria-label="Resumen académico">
        <div className={card}><p className="text-xs text-muted-foreground">Promedio proyectado</p><p className="mt-1 text-2xl font-semibold">{weighted.credits ? (weighted.sum / weighted.credits).toFixed(2) : "—"}</p></div>
        <div className={card}><p className="text-xs text-muted-foreground">Créditos en curso</p><p className="mt-1 text-2xl font-semibold">{weighted.credits || "—"}</p></div>
        <div className={card}><p className="text-xs text-muted-foreground">Cursos sin margen aprobatorio</p><p className="mt-1 text-2xl font-semibold">{weighted.risk}</p></div>
      </section>

      {payload?.origen === "demo" && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-foreground">Datos de demostración / adaptador pendiente de mapeo real. Sustituye la demo antes de usar resultados académicos reales.</p>}
      {message && <div role="status" className="flex items-start justify-between gap-3 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm"><p>{message}</p><button className="rounded p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Cerrar mensaje" onClick={() => setMessage("")}><X className="h-4 w-4"/></button></div>}

      {pendingImport && <div role="alertdialog" aria-modal="true" aria-labelledby="import-title" className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"><section className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-xl"><h2 id="import-title" className="text-lg font-semibold">Revisar actualización local</h2><p className="mt-2 text-sm text-muted-foreground">Confirma el resumen antes de mezclar los datos. Las simulaciones y metas existentes se conservan.</p><dl className="mt-4 grid grid-cols-2 gap-3 text-sm"><div className="rounded-lg border border-border p-3"><dt className="text-muted-foreground">Cursos nuevos</dt><dd className="mt-1 text-lg font-semibold">{pendingDiff?.nuevosCursos ?? 0}</dd></div><div className="rounded-lg border border-border p-3"><dt className="text-muted-foreground">Cursos con cambios</dt><dd className="mt-1 text-lg font-semibold">{pendingDiff?.notasActualizadas ?? 0}</dd></div><div className="rounded-lg border border-border p-3"><dt className="text-muted-foreground">Sin cambios</dt><dd className="mt-1 text-lg font-semibold">{pendingDiff?.cursosSinCambios ?? 0}</dd></div><div className="rounded-lg border border-border p-3"><dt className="text-muted-foreground">Periodos afectados</dt><dd className="mt-1 text-lg font-semibold">{pendingDiff?.periodosActualizados ?? 0}</dd></div></dl><div className="mt-5 flex justify-end gap-2"><button autoFocus className={button} onClick={() => { setPendingImport(null); setPendingDiff(null) }}>Volver</button><button className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void confirmImport()}>Confirmar importación local</button></div></section></div>}

      {linkOpen && <div role="dialog" aria-modal="true" aria-labelledby="link-title" className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-4"><section className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-xl"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Importación de solo lectura</p><h2 id="link-title" className="mt-1 text-xl font-semibold">Vincular Intralú</h2></div><button className="rounded p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Cerrar vinculación" onClick={() => setLinkOpen(false)}><X className="h-5 w-5"/></button></div><div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">Paso 1</p><p className="mt-1 text-sm font-medium">Extensión</p><p className="mt-1 text-xs text-muted-foreground">{extensionState === "ready" ? "Detectada" : extensionState === "pending" ? "Comprobando" : "No detectada"}</p></div><div className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">Paso 2</p><p className="mt-1 text-sm font-medium">Sesión en Intralú</p><a href="https://alumnos.uni.edu.pe/informacion-academica/cursos" target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-primary underline">Abrir Intralú</a><p className="mt-1 text-xs text-muted-foreground">La página se abre manualmente.</p></div><div className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">Paso 3</p><p className="mt-1 text-sm font-medium">Alcance</p><select aria-label="Alcance de importación" value={importScope} onChange={(event) => setImportScope(event.target.value as "history" | "current")} className="mt-2 w-full rounded border border-input bg-background px-2 py-1.5 text-xs"><option value="history">Ciclo actual e historial</option><option value="current">Solo ciclo actual</option></select></div></div><div className="mt-5 flex flex-wrap gap-2 border-b border-border pb-2"><button className={`px-3 py-2 text-sm ${linkTab === "extension" ? "border-b-2 border-primary font-semibold" : "text-muted-foreground"}`} onClick={() => setLinkTab("extension")}>Extensión</button><button className={`px-3 py-2 text-sm ${linkTab === "paste" ? "border-b-2 border-primary font-semibold" : "text-muted-foreground"}`} onClick={() => setLinkTab("paste")}>Pegar tabla / cargar archivo</button></div>{linkTab === "extension" ? <div className="mt-4 space-y-3"><p className="text-sm text-muted-foreground">La extensión actual valida la pestaña activa tras un clic. El adaptador real está pendiente del mapeo de la estructura HTML anonimizada.</p><button className={button} onClick={extensionState === "ready" ? startExtensionImport : connectExtension}>{extensionState === "ready" ? "Vincular ahora" : extensionState === "pending" ? "Comprobando extensión…" : "Comprobar extensión"}</button>{linkMessage && <p role="status" className="text-sm text-muted-foreground">{linkMessage}</p>}</div> : <div className="mt-4 space-y-3"><label htmlFor="notas-paste-dialog" className="text-sm font-medium">Tabla tabulada o JSON</label><textarea id="notas-paste-dialog" value={textInput} onChange={(event) => setTextInput(event.target.value)} rows={5} placeholder={'Código\tNombre\tCréditos\tPeriodo\tEP\tEF'} className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/><div className="flex flex-wrap gap-2"><button className={button} onClick={() => void importText()}>Revisar datos</button><label className={button}><FileUp className="h-4 w-4"/>Cargar JSON<input type="file" accept="application/json,.json" className="sr-only" onChange={(event) => { setLinkOpen(false); void readFile(event.target.files?.[0]) }}/></label></div></div>}<p className="mt-5 border-t border-border pt-3 text-xs text-muted-foreground">Solo lectura de datos académicos tras acción explícita. No se leen contraseñas ni cookies. El guardado ocurre exclusivamente en este navegador.</p></section></div>}

      <nav className="flex gap-2 border-b border-border" aria-label="Secciones de notas"><button className={`px-3 py-2 text-sm ${tab === "simulador" ? "border-b-2 border-primary font-semibold" : "text-muted-foreground"}`} onClick={() => setTab("simulador")}>Simulador</button><button className={`px-3 py-2 text-sm ${tab === "historial" ? "border-b-2 border-primary font-semibold" : "text-muted-foreground"}`} onClick={() => setTab("historial")}>Historial</button></nav>

      {tab === "simulador" && <>
        {!courses.length ? <section className={`${card} grid gap-4 md:grid-cols-[1.3fr_1fr]`}><div><h2 className="text-lg font-semibold">Empieza con tus cursos</h2><p className="mt-1 text-sm text-muted-foreground">Vincula desde la extensión cuando el adaptador esté mapeado, pega una tabla o prueba el flujo de demostración.</p><div className="mt-4 flex flex-wrap gap-2"><button className={button} onClick={() => document.getElementById("notas-paste")?.focus()}><Upload className="h-4 w-4"/>Pegar tabla / cargar JSON</button><button className={button} onClick={runDemo}>Probar demo</button><button className={button} onClick={connectExtension}>Comprobar extensión</button></div></div><div className="space-y-3"><label htmlFor="notas-paste" className="text-sm font-medium">Tabla tabulada o JSON</label><textarea id="notas-paste" value={textInput} onChange={(event) => setTextInput(event.target.value)} rows={4} placeholder={'Código\tNombre\tCréditos\tEP\tEF'} className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/><button className={button} onClick={importText}>Importar localmente</button></div></section> : <>
          <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">{currentPeriod?.periodo ?? "Cursos actuales"}</h2><span className="text-xs text-muted-foreground">{formulas.length ? "Catálogo público conectado" : "Sin fórmulas oficiales cargadas"}</span></div>
          <div className="space-y-3">{courses.map((course) => {
            const formula = formulas.find((item) => item.codigoCurso === course.codigoCurso) ?? simulations.find((item) => item.codigoCurso === course.codigoCurso)?.formula ?? editableTemplate(course.codigoCurso)
            const saved = simulations.find((item) => item.codigoCurso === course.codigoCurso)
            const result = simulateCourse(course, formula, saved?.notasHipoteticas ?? {}, saved?.meta ?? formula.notaMinimaAprobatoria)
            const expandedNow = expanded === course.codigoCurso
            const missing = formula.componentes.find((component) => component.subEvaluaciones?.length ? component.subEvaluaciones.some((item) => !course.evaluaciones.some((grade) => grade.codigo === item.codigo && grade.nota !== null)) : !course.evaluaciones.some((grade) => grade.codigo === component.codigo && grade.nota !== null))
            const focusCode = missing?.subEvaluaciones?.find((item) => !course.evaluaciones.some((grade) => grade.codigo === item.codigo && grade.nota !== null))?.codigo ?? missing?.codigo ?? "EF"
            const grade = saved?.notasHipoteticas[focusCode] ?? 12
            const persistFormula = (updated: CourseFormula) => {
              const next: CourseSimulation = { codigoCurso: course.codigoCurso, periodo: course.periodo, formula: updated, notasHipoteticas: saved?.notasHipoteticas ?? {}, meta: saved?.meta ?? updated.notaMinimaAprobatoria, updatedAt: new Date().toISOString() }
              void saveSimulation(next).then(() => setSimulations((items) => [...items.filter((item) => item.codigoCurso !== course.codigoCurso), next]))
            }
            return <article key={`${course.periodo}:${course.codigoCurso}`} className={card}><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{course.codigoCurso}</span><span className="rounded-full border border-border px-2 py-0.5 text-[11px]">{formula.origen === "oficial" && formula.verificado ? "Fórmula oficial" : "Plantilla editable"}</span></div><h3 className="mt-1 truncate font-semibold">{course.nombre}</h3><p className="text-xs text-muted-foreground">{course.creditos} créditos · {course.evaluaciones.filter((item) => item.nota !== null).length} notas registradas</p></div><div className="flex items-center gap-4"><div className="text-right"><p className="text-xs text-muted-foreground">Proyección</p><p className="text-xl font-semibold">{result.finalGrade.toFixed(2)}</p></div><button className={button} aria-expanded={expandedNow} onClick={() => setExpanded(expandedNow ? null : course.codigoCurso)}>{expandedNow ? "Cerrar" : "Desglose"}</button></div></div>
              <div className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-[1fr_auto] sm:items-center"><label className="text-sm" htmlFor={`grade-${course.codigoCurso}`}>Probar {focusCode}<input id={`grade-${course.codigoCurso}`} type="range" min="0" max="20" step="0.1" value={grade} onChange={(event) => void changeGrade(course, focusCode, Number(event.target.value))} className="mt-2 block w-full accent-primary"/></label><label className="text-sm">Nota<input aria-label={`Nota hipotética para ${focusCode} de ${course.nombre}`} type="number" min="0" max="20" step="0.1" value={grade} onChange={(event) => void changeGrade(course, focusCode, Math.max(0, Math.min(20, Number(event.target.value))))} className="mt-1 block w-24 rounded-md border border-input bg-background px-2 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/></label></div>
              <p className="mt-2 text-sm text-muted-foreground">{result.passed ? "Aprobado según esta proyección." : result.achievable ? result.required !== null ? `Con las otras evaluaciones pendientes en 0, necesitas ${result.required.toFixed(2)} en ${result.requiredCode} para llegar a ${saved?.meta ?? formula.notaMinimaAprobatoria}.` : `Las otras evaluaciones pendientes también deben aportar para llegar a ${saved?.meta ?? formula.notaMinimaAprobatoria}.` : "La meta no es alcanzable con los componentes configurados."}</p>
              {expandedNow && <div className="mt-4 grid gap-4 border-t border-border pt-4 md:grid-cols-2"><div><h4 className="text-sm font-semibold">Componentes de la fórmula</h4><ul className="mt-2 space-y-2">{formula.componentes.map((component) => <li key={component.codigo} className="flex items-center justify-between gap-3 text-sm"><span>{component.nombre} <span className="font-mono text-xs text-muted-foreground">{component.codigo}</span></span><label className="flex items-center gap-1 text-muted-foreground"><input aria-label={`Peso ${component.nombre}`} type="number" min="0" max="100" value={component.peso} onChange={(event) => persistFormula({ ...formula, origen: "personalizada", verificado: false, componentes: formula.componentes.map((entry) => entry.codigo === component.codigo ? { ...entry, peso: Math.max(0, Math.min(100, Number(event.target.value))) } : entry) })} className="w-16 rounded border border-input bg-background px-2 py-1 text-foreground"/>%</label></li>)}</ul><p className="mt-2 text-xs text-muted-foreground">Confirma los pesos con tu sílabo antes de usar esta proyección.</p><div className="mt-3 grid gap-2 sm:grid-cols-2"><label className="text-xs text-muted-foreground">Mínima aprobatoria<input type="number" min="0" max="20" step="0.1" value={formula.notaMinimaAprobatoria} onChange={(event) => persistFormula({ ...formula, origen: "personalizada", verificado: false, notaMinimaAprobatoria: Math.max(0, Math.min(formula.escalaMax, Number(event.target.value))) })} className="mt-1 block w-full rounded border border-input bg-background px-2 py-1.5 text-foreground"/></label><label className="text-xs text-muted-foreground">Redondeo final<select value={formula.reglaRedondeoFinal} onChange={(event) => persistFormula({ ...formula, origen: "personalizada", verificado: false, reglaRedondeoFinal: event.target.value as CourseFormula["reglaRedondeoFinal"] })} className="mt-1 block w-full rounded border border-input bg-background px-2 py-1.5 text-foreground"><option value="nearest">Al entero más cercano</option><option value="floor">Hacia abajo</option><option value="ceil">Hacia arriba</option><option value="none">Sin redondeo</option></select></label></div><label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={formula.sustitutorio.habilitado} onChange={(event) => { const code = formula.sustitutorio.reemplazaCodigos[0] ?? formula.componentes.find((item) => item.codigo === "EF")?.codigo ?? formula.componentes.at(-1)?.codigo ?? "EF"; persistFormula({ ...formula, origen: "personalizada", verificado: false, sustitutorio: { ...formula.sustitutorio, habilitado: event.target.checked, reemplazaCodigos: event.target.checked ? [code] : [] } }) }}/>Usar sustitutorio</label>{formula.sustitutorio.habilitado && <div className="mt-2 grid gap-2 sm:grid-cols-2"><label className="text-xs text-muted-foreground">Reemplaza<select value={formula.sustitutorio.reemplazaCodigos[0] ?? ""} onChange={(event) => persistFormula({ ...formula, origen: "personalizada", verificado: false, sustitutorio: { ...formula.sustitutorio, reemplazaCodigos: [event.target.value] } })} className="mt-1 block w-full rounded border border-input bg-background px-2 py-1.5 text-foreground">{formula.componentes.map((item) => <option key={item.codigo} value={item.codigo}>{item.codigo}</option>)}</select></label><label className="text-xs text-muted-foreground">Nota de sustitutorio<input type="number" min="0" max="20" step="0.1" value={saved?.notasHipoteticas.SUST ?? ""} onChange={(event) => void changeGrade(course, "SUST", Number(event.target.value))} className="mt-1 block w-full rounded border border-input bg-background px-2 py-1.5 text-foreground"/></label><label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={formula.sustitutorio.soloSiMejora} onChange={(event) => persistFormula({ ...formula, origen: "personalizada", verificado: false, sustitutorio: { ...formula.sustitutorio, soloSiMejora: event.target.checked } })}/>Solo si mejora la nota</label></div>}<label className="mt-2 block text-xs text-muted-foreground">Meta personal<input type="number" min="0" max="20" step="0.1" value={saved?.meta ?? formula.notaMinimaAprobatoria} onChange={(event) => { const next = { codigoCurso: course.codigoCurso, periodo: course.periodo, formula: saved?.formula ?? formula, notasHipoteticas: saved?.notasHipoteticas ?? {}, meta: Math.max(0, Math.min(20, Number(event.target.value))), updatedAt: new Date().toISOString() }; void saveSimulation(next).then(() => setSimulations((items) => [...items.filter((item) => item.codigoCurso !== course.codigoCurso), next])) }} className="ml-2 w-20 rounded border border-input bg-background px-2 py-1.5 text-foreground"/></label></div><div className="space-y-2"><h4 className="text-sm font-semibold">Escenarios rápidos</h4><div className="flex flex-wrap gap-2"><button className={button} onClick={() => void changeGrade(course, focusCode, Math.max(0, Math.min(20, result.required ?? formula.notaMinimaAprobatoria)))}>Aprobar justo</button><button className={button} onClick={() => void changeGrade(course, focusCode, Math.max(0, Math.min(20, saved?.meta ?? formula.notaMinimaAprobatoria)))}>Meta</button><button className={button} onClick={() => void changeGrade(course, focusCode, 20)}>Máximo alcanzable</button></div><div className="flex flex-wrap gap-2 pt-2"><Link className="text-sm text-primary underline-offset-4 hover:underline" href={course.cursoId ? `/curso/${course.cursoId}` : "/recursos"}>Recursos del curso</Link><Link className="text-sm text-primary underline-offset-4 hover:underline" href={course.cursoId ? `/curso/${course.cursoId}` : "/malla"}>Curso en Venus</Link><Link className="text-sm text-primary underline-offset-4 hover:underline" href="/foro">Foro</Link></div></div></div>}
            </article>
          })}</div>
        </>}
      </>}

      {tab === "historial" && <section className={card}><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Historial por periodo</h2><label className="text-sm">Filtrar estado<select value={historyFilter} onChange={(event) => setHistoryFilter(event.target.value)} className="ml-2 rounded-md border border-input bg-background px-2 py-1.5"><option value="todos">Todos</option><option value="cursando">En curso</option><option value="aprobado">Aprobado</option><option value="desaprobado">Desaprobado</option><option value="retirado">Retirado</option></select></label></div>{payload?.periodos.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[34rem] text-left text-sm"><thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="pb-2 font-medium">Periodo</th><th className="pb-2 font-medium">Cursos</th><th className="pb-2 font-medium">Créditos</th><th className="pb-2 font-medium">Promedio</th><th className="pb-2 font-medium">Acumulado</th></tr></thead><tbody>{payload.periodos.map((period) => { const shown = historyFilter === "todos" ? period.cursos : period.cursos.filter((course) => course.estado === historyFilter); return <tr key={period.periodo} className="border-b border-border/70"><td className="py-3">{period.periodo}</td><td>{shown.length}</td><td>{historyFilter === "todos" ? period.creditos ?? period.cursos.reduce((sum, course) => sum + course.creditos, 0) : shown.reduce((sum, course) => sum + course.creditos, 0)}</td><td>{historyFilter === "todos" ? period.promedioPeriodo?.toFixed(2) ?? "—" : "—"}</td><td>{historyFilter === "todos" ? period.promedioAcumulado?.toFixed(2) ?? "—" : "—"}</td></tr>})}</tbody></table></div> : <p className="mt-2 text-sm text-muted-foreground">El historial aparecerá aquí después de importar tus periodos.</p>}<p className="mt-3 text-xs text-muted-foreground">El estado de la malla y la agenda oficiales no se modifica; tus cambios permanecen en este navegador.</p></section>}

      <section className={`${card} grid gap-4 lg:grid-cols-[1fr_auto] lg:items-end`}><div><h2 className="text-base font-semibold">Vincular Intralú y respaldos</h2><p className="mt-1 max-w-3xl text-sm text-muted-foreground">La lectura de Intralú solo se iniciará tras una acción explícita. El adaptador real espera el mapeo del HTML; no lee contraseñas, cookies ni datos de sesión. La información local no se sincroniza entre dispositivos.</p><div className="mt-3 flex flex-wrap gap-2"><button className={button} onClick={connectExtension}>Comprobar extensión</button><label className={button}><FileUp className="h-4 w-4"/>Cargar JSON<input type="file" accept="application/json,.json" className="sr-only" onChange={(event) => void readFile(event.target.files?.[0])}/></label><button className={button} onClick={() => void exportLocal(false)}><ArrowDownToLine className="h-4 w-4"/>Exportar JSON</button><button className={button} onClick={() => void exportLocal(true)}>Exportar cifrado</button></div></div><div className="flex flex-col gap-2"><label className="text-xs text-muted-foreground" htmlFor="backup-passphrase">Frase de paso opcional</label><input id="backup-passphrase" type="password" autoComplete="new-password" value={phrase} onChange={(event) => setPhrase(event.target.value)} className="rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/><button className={`${button} text-destructive`} onClick={() => setClearConfirm(true)}><Trash2 className="h-4 w-4"/>Borrar datos locales</button></div>{clearConfirm && <div role="alertdialog" aria-modal="true" aria-labelledby="clear-title" className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"><div className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl"><h3 id="clear-title" className="font-semibold">Borrar notas y simulaciones</h3><p className="mt-2 text-sm text-muted-foreground">Se eliminarán periodos, notas importadas, simulaciones y metadatos de este navegador. Esta acción no se puede deshacer.</p><div className="mt-4 flex justify-end gap-2"><button className={button} onClick={() => setClearConfirm(false)}>Cancelar</button><button className="rounded-lg bg-destructive px-3 py-2 text-sm font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void doClear()}>Borrar todo</button></div></div></div>}</section>
      <p className="text-xs text-muted-foreground">{meta ? `Última actualización local: ${new Date(meta.ultimaActualizacion).toLocaleString()}` : "Las notas no se envían a Venus API, Supabase ni servicios de IA."}</p>
    </div>
  </main>
}
