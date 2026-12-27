# Handoff técnico: `/notas` local y extensión de Intralú

## 1. Resumen ejecutivo y estado de Git

| Dato | Estado |
|---|---|
| Repositorio | `https://github.com/leaduni/Venus-project.git` (antes `univia-project.git`) |
| Rama | `feature/simulador-notas-local` |
| Commit de referencia | `997b4fb` — `feat(notas): rediseño local, fórmulas Intralú y diagnóstico de horarios` |
| Alcance | 16 archivos: cambios en `frontend/` y `extension/` |
| Estadística del commit | 436 inserciones, 88 eliminaciones |
| Fuera de alcance | `main`, `backend/` y Supabase no se modificaron |

El commit hace que `/notas` funcione como simulador local, amplía el importador de solo lectura de Intralú y presenta un diagnóstico explícito cuando no se reconoce el horario. La extensión no envía las notas al backend de Venus: entrega el resultado a la pestaña de Venus para validarlo y guardarlo en el navegador.

## 2. Arquitectura y garantías de privacidad local

### Flujo de datos

1. La persona abre Intralú e inicia la lectura con una acción explícita. La extensión consulta la pestaña autenticada en el origen de Intralú; no solicita ni almacena la contraseña.
2. `collectIntraluImport` filtra los campos y devuelve un `ImportPayload` al contexto de Venus mediante un puerto de extensión. `/notas` valida la carga, muestra una comparación y espera confirmación antes de combinarla.
3. `readLocalState`, `saveImportState` y `saveSimulation` usan IndexedDB (`venus-notas-local`). Notas, fórmulas importadas y simulaciones permanecen en ese navegador; no se sincronizan entre dispositivos.
4. El respaldo es una descarga iniciada por la persona. Puede ser JSON legible o cifrado localmente con PBKDF2-SHA-256 y AES-GCM de 256 bits; la frase de paso no se envía al servidor.

El token CSRF de Intralú, si está disponible, se usa en memoria únicamente en la petición *same-origin* a Intralú. No se incluye en el resultado. La extensión conserva una lista blanca de campos y descarta datos ajenos al contrato académico. El `POST /informacion-academica/cursos/horarios` está definido como helper opcional, pero no se invoca: la lectura del horario usa la tabla semanal del HTML porque aún no se ha revisado el formato de respuesta de ese endpoint.

Los datos locales de notas, fórmulas privadas y simulaciones **no** se envían a FastAPI, Supabase ni servicios de IA. La vista y su shell pueden hacer estas consultas separadas:

| Consulta | Motivo y credenciales |
|---|---|
| `GET /api/notas/formulas` | Catálogo de fórmulas; `loadCourseFormulas` omite credenciales (`credentials: "omit"`). No sube notas importadas. |
| `GET /api/usuarios/me` | Perfil de sesión solicitado por `AuthProvider` mediante `apiService.getProfile`; usa autenticación de la cuenta Venus, no la sesión o las credenciales de Intralú. |
| `GET /api/malla/avance` | Prefetch de avance de carrera del `DashboardLayout` para una sesión autenticada. No recibe el estado local del simulador. |
| `GET /api/gamificacion/resumen` | Resumen de sesión que solicitan los componentes de gamificación cuando se montan; no forma parte del cálculo local de notas. |

Las tres últimas consultas pertenecen a la sesión/shell de Venus y pueden llevar el token de sesión de Venus. Esto es independiente de las notas locales. La corrección en `formula-service.ts` añade `/api` solo si `NEXT_PUBLIC_API_URL` todavía no lo contiene, evitando el `404` de `/notas/formulas`; la respuesta vacía también queda cacheada durante la sesión. En `auth-context.tsx`, `perfilEnVuelo` reutiliza la petición simultánea del perfil.

## 3. Qué se implementó y qué se corrigió

### Motor de cálculo y resiliencia

Archivos principales: `frontend/src/lib/notas/math.ts`, `expression.ts`, `contracts.ts` y `storage.ts`.

- Se usan las fórmulas crudas de Intralú (`rawFormulas`) en vez de asignar automáticamente la plantilla genérica EP/PC/EF cuando hay fórmula importada. `createIntraluFormula`, `resolveCourseFormula` y `simulateCourse` conectan importación, selección de fórmula y cálculo.
- La evaluación local implementa un parser AST (`parseExpression`, `evaluateExpression`), no `eval`. Normaliza asignaciones como `PF =`, corchetes, saltos de línea, `;` final, coma decimal, `×`/`÷`/`−`, y multiplicación implícita como `2EF` o `3(...)`.
- Se truncan las prácticas (`PP`, y laboratorio si aplica) a 3 decimales y el resultado final a 1 decimal, como muestran las pruebas. Ejemplo sintético de los tests: `(15 + 12 + 2×16) / 4 = 14.75`, cuyo resultado truncado es `14.7`.
- Cursos sin nota final válida y cursos retirados no participan en el promedio ponderado ni aportan créditos a su denominador. La proyección mostrada coincide inicialmente con la nota oficial; cambia al guardar una simulación.
- El importador mapea `MONOGRAFIA k` a `Mk`. Un reclamo se conserva separado como dato referencial y no sustituye la nota registrada.
- Si una fórmula importada de ciclos anteriores no se puede interpretar, `createIntraluFormula` registra `interpretationError`; `simulateCourse` devuelve la nota oficial como proyección y la interfaz muestra un aviso y la fórmula exacta en **Desglose**. El `try/catch` de `intraluScore` evita que un error de evaluación se propague al límite de errores.
- Regla actual de sustitutorio: `ES` reemplaza `EF` si mejora el resultado; se comunica en **Desglose**. Está pendiente confirmarla contra el sílabo de cada curso.
- Supuesto provisional: una nota `0` de Intralú se interpreta como evaluación pendiente, tanto en el adaptador como en el test correspondiente. Hace falta confirmar cómo distinguir un cero real.
- Se corrigió la expectativa del test de simulación de `14.5` a `14.7` para alinearla con el truncamiento oficial.

### Rediseño UI/UX

Archivos principales: `frontend/components/notas/notas-workspace.tsx` y `notas-charts.tsx`.

- Tema oscuro Venus sin nuevas dependencias; los controles de rango reutilizan Radix Slider.
- Cabecera consolidada con **Guardado solo en este dispositivo**, **Vincular Intralú**, **Probar demo** y **Respaldo y datos**.
- Bento Grid superior con `AverageGauge` (promedio del periodo) y `CareerProgress` (avance de carrera).
- Pestañas **Simulador**, **Historial** y **Horario actual**, antes de **Notas por curso**. `CourseComparisonChart` se presenta solo en **Simulador**; `HistoryChart` en **Historial**.
- Tarjetas de curso en dos columnas, asistencia con barra semaforizada, selector de evaluación explícito y presentación neutra del `10.5` inicial hasta que haya una simulación.
- El historial incorpora un gráfico SVG de evolución y lista notas de cursos a 1 decimal. **Detalle para verificar:** en el código leído, los promedios del periodo y acumulados de la tabla y del gráfico todavía usan `toFixed(2)`; si el requisito visual es 1 decimal en todo el historial, queda ajustar esos valores.
- Se limpiaron marcadores `?` a `·`, se alinearon colores de leyendas SVG y se quitaron métricas duplicadas del resumen del periodo.

### Integración con backend y sesión

- `loadCourseFormulas` en `formula-service.ts` normaliza la URL base para solicitar `/api/notas/formulas` una sola vez por sesión, y cachea incluso una respuesta vacía.
- `AuthProvider` deduplica `apiService.getProfile` mientras la petición del perfil está en vuelo; no cambia el flujo de autenticación de Supabase.
- El cálculo y el guardado de las notas siguen aislados de esas consultas de perfil, avance y gamificación.

### Extensión de Chrome e importación de horario

- `collectIntraluImport` consulta el listado, notas y asistencia desde una acción explícita, con permisos de host opcionales, cancelación y concurrencia limitada. Se conservan filas de curso con warning si falla un detalle.
- El popup y el service worker usan el puerto dedicado `POPUP_INTRALU` para la lectura cancelable y la entrega del JSON local; el flujo entre Venus y el service worker también usa un puerto externo para progreso/cancelación.
- `horarioEstado` tiene el tipo estrecho `ScheduleStatus`: `"ready" | "table-not-found" | "no-recognized-blocks"`. `isScheduleStatus` valida el valor al importar. La extracción usa `parseSchedule` y la tabla semanal; todavía necesita comprobarse con HTML anonimizado si el estado no es `ready`.
- `extension/src/shared/contracts.ts` es generado desde `frontend/src/lib/notas/contracts.ts` por `extension/scripts/sync-contract.mjs`. **No editar a mano** el contrato compartido; cambiar la fuente y reconstruir la extensión.

### Los 16 archivos del commit

| Ruta | Estado | Responsabilidad principal |
|---|---|---|
| `extension/src/adapters/intralu.ts` | Modificado | `collectIntraluImport`: lectura, normalización, fórmulas, asistencia, horario y cancelación. |
| `extension/src/background.ts` | Modificado | Conexiones externas e internas, permisos, progreso, cancelación y allowlist de orígenes. |
| `extension/src/popup.ts` | Modificado | Lectura cancelable del periodo actual y descarga de JSON sintético o importado. |
| `extension/src/shared/contracts.ts` | Modificado / generado | Copia del contrato compartido de importación, incluida la unión de estados de horario. |
| `extension/tests/intralu.test.ts` | Modificado | Pruebas sintéticas del adaptador, horario con `rowspan`, allowlist y cancelación. |
| `frontend/components/notas/notas-workspace.tsx` | Modificado | Página interactiva: pestañas, importación local, simulación, historial y horario. |
| `frontend/components/providers/auth-context.tsx` | Modificado | Estado de sesión y deduplicación del fetch de perfil. |
| `frontend/src/lib/notas/contracts.ts` | Modificado | Tipos y validación de importación, evaluaciones, fórmulas y horario. |
| `frontend/src/lib/notas/expression.ts` | Modificado | Parser AST, normalización y evaluación segura de expresiones. |
| `frontend/src/lib/notas/formula-service.ts` | Modificado | Carga del catálogo de fórmulas y normalización de la URL API. |
| `frontend/src/lib/notas/math.ts` | Modificado | Construcción de fórmula Intralú, simulación, truncamiento y fallback. |
| `frontend/src/lib/notas/notas.test.ts` | Modificado | Pruebas de simulación local, fórmulas y respaldos. |
| `frontend/src/lib/notas/storage.ts` | Modificado | Lectura, escritura y borrado en IndexedDB local. |
| `frontend/vitest.config.ts` | Modificado | Configuración de Vitest compartida para las pruebas de frontend/extensión. |
| `frontend/__tests__/notas-math.test.ts` | Nuevo | Pruebas sintéticas de normalización y fórmulas importadas. |
| `frontend/components/notas/notas-charts.tsx` | Nuevo | `AverageGauge`, `CareerProgress`, `CourseComparisonChart` y `HistoryChart`. |

## 4. Configuración y validación local

### Actualizar el remoto y cambiar de rama

Si el clon todavía apunta al remoto anterior:

```powershell
git remote set-url origin https://github.com/leaduni/Venus-project.git
git fetch origin
git switch feature/simulador-notas-local
git pull --ff-only origin feature/simulador-notas-local
```

### Compilar y cargar la extensión

Desde PowerShell, en `<ruta-del-repo>`:

```powershell
Set-Location extension
npm run build
```

El build ejecuta la sincronización de contrato, compila TypeScript y copia recursos a `extension/dist`. En Chrome:

1. Abre `chrome://extensions` y activa **Modo de desarrollador**.
2. Pulsa **Cargar descomprimida** y selecciona `<ruta-del-repo>\extension\dist`.
3. Copia el ID que Chrome asigna a esa instalación.
4. En `frontend/.env.local`, configura `NEXT_PUBLIC_VENUS_NOTAS_EXTENSION_ID` con el ID de esa PC y reinicia el servidor de Next.js.

Cada PC genera un ID distinto si se carga sin clave estable; no copies un ID de otra máquina como si fuera el tuyo.

### Comandos de validación que ya pasaron para este estado

Ejecutar los comandos desde la carpeta indicada:

```powershell
# frontend/
npx tsc --noEmit
npm test
npm run build

# extension/
npm run build
```

Resultados registrados: `npx tsc --noEmit` sin errores, `npm test` con 19 archivos y 139 tests, `npm run build` de Next.js con Turbopack OK y `npm run build` de la extensión OK.

El test aislado de Intralú (7 tests) se lanzó desde `extension/` así, sustituyendo `<ruta-del-repo>` por la raíz local:

```powershell
..\frontend\node_modules\.bin\vitest.cmd run --root <ruta-del-repo>\extension --config <ruta-del-repo>\frontend\vitest.config.ts tests\intralu.test.ts
```

`vitest run` desde `frontend/` no toma rutas fuera de `frontend/`; para la prueba aislada de `extension/tests`, conserva `--root` y la configuración indicados.

## 5. Pendientes y próximos pasos

### Prioridad 1 — Diagnosticar **Horario actual**

- Reimportar y registrar qué `horarioEstado` resulta: `ready`, `table-not-found` o `no-recognized-blocks`.
- Si hace falta revisar selectores, ejecutar en la consola de Intralú este snippet sanitizado. Copia solo la estructura generada, nunca el HTML original:

```javascript
(() => {
  const source = document.querySelector(
    "div.table-responsive table.table.table-bordered.table-hover"
  ) || document.querySelector("table.table-bordered.table-hover");
  if (!source) {
    console.log("No se encontró una tabla semanal.");
    return;
  }

  const safe = document.createElement("table");
  safe.className = source.className;
  for (const row of source.rows) {
    const safeRow = safe.insertRow();
    safeRow.className = row.className;
    for (const cell of row.cells) {
      const safeCell = document.createElement(cell.tagName.toLowerCase());
      safeCell.className = cell.className;
      for (const attr of ["rowspan", "colspan"]) {
        if (cell.hasAttribute(attr)) safeCell.setAttribute(attr, cell.getAttribute(attr));
      }
      const times = [...(cell.textContent || "").matchAll(/\b\d{1,2}:\d{2}\b/g)]
        .map((match) => match[0]);
      if (cell.tagName === "TH") {
        const heading = (cell.textContent || "").replace(/\s+/g, " ").trim().toUpperCase();
        safeCell.textContent = /^(HORA|HORARIO|LUNES|MARTES|MI[ÉE]RCOLES|JUEVES|VIERNES|S[ÁA]BADO|DOMINGO)$/.test(heading)
          ? heading
          : "ENCABEZADO";
      } else if (cell.matches("td.text-center.td-clase")) {
        safeCell.textContent = "CURSO-SEC TIPO (AULA)";
      } else {
        safeCell.textContent = times.join(" / ") || "CELDA";
      }
      safeRow.appendChild(safeCell);
    }
  }
  console.log(new XMLSerializer().serializeToString(safe));
})();
```

El resultado conserva clases, `rowspan`/`colspan`, encabezados y horas; los bloques de curso y el resto del contenido se sustituyen por placeholders. Antes de compartirlo, confirma que no tenga atributos o texto añadidos manualmente.

### Prioridad 2 — Confirmar reglas académicas

- Verificar con sílabo si `ES` reemplaza siempre a `EF` o si debe sustituir la evaluación más baja (por ejemplo, `EP`).
- Confirmar cómo distinguir una nota real de `0` de una evaluación pendiente; hoy el adaptador interpreta `0` como pendiente.
- Revisar si fórmulas de ciclos anteriores muestran **Fórmula no interpretable**. Para cada patrón nuevo, añadir normalización/parser en `expression.ts` y un test sintético en `frontend/__tests__/notas-math.test.ts`.
- Alinear a 1 decimal los promedios agregados del historial si ese formato debe ser uniforme; hoy la tabla/gráfico muestran dos decimales para los promedios y una decimal para las notas individuales.

### Prioridad 3 — Validar Vercel Preview y Render

- Configurar `NEXT_PUBLIC_VENUS_NOTAS_EXTENSION_ID` únicamente en el entorno **Preview** de Vercel durante la prueba.
- Para evitar IDs diferentes entre PCs, evaluar una clave pública estable `"key"` en `extension/manifest.json`; no subir ni compartir la clave privada `.pem`. Alternativa temporal: entrada manual del ID de la instalación en cada PC.
- Añadir el patrón/origen exacto del Preview en `extension/manifest.json` (`externally_connectable`) **y** en `allowedOrigins` de `extension/src/background.ts`; el service worker aplica su propia allowlist. No usar `*.vercel.app` amplio. Después ejecutar el build para regenerar `extension/dist`.
- Configurar CORS en Render para permitir solo el origen exacto del Preview que realmente consuma la API.
- Probar importación en Preview con extensión descomprimida y datos sintéticos o una cuenta de prueba autorizada. Publicar en Chrome Web Store corresponde al paso a `main`/producción; para probar ahora basta **Probar demo** o la extensión descomprimida.

## 6. Notas y falsos positivos conocidos (fuera de alcance)

- Un `GET /health 404` observado localmente en Uvicorn no viene de este cambio: FastAPI y `docker-compose.yml` usan `/api/health`.
- Advertencias inocuas conocidas al compilar/subir: `baseline-browser-mapping`, detección de varios `package-lock.json` (no borrar ninguno) y `LF will be replaced by CRLF` en Windows.
- No hacer merge a `main` hasta cerrar los pendientes, probar el horario y validar el Preview.
