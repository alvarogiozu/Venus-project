# Venus Notas: extensión para Intralú

La extensión MV3 inicia la lectura solo después de una acción explícita. El adaptador procesa la pestaña autenticada de Intralú en el mundo aislado de Chrome y devuelve a Venus únicamente campos académicos permitidos. Venus guarda la importación en IndexedDB local; no envía notas ni datos personales a su backend, Supabase o servicios de IA.

## Permisos

- `activeTab`: permite que el popup compruebe la pestaña activa tras un clic.
- `scripting`: inyecta el adaptador en una pestaña de Intralú después de que el estudiante inicia el vínculo desde Venus.
- `optional_host_permissions` para `https://alumnos.uni.edu.pe/*`: se solicita desde el popup tras el clic. Autoriza únicamente la pestaña de Intralú necesaria para la lectura same-origin.
- `externally_connectable`: restringido a `https://venus.leaduni.org/*` y `http://localhost:3000/*`. No admite previews `*.vercel.app` ni otros orígenes.
- No se solicitan permisos `cookies`, `storage` ni `tabs`; no se necesita acceso global a sitios.

La petición same-origin usa la sesión que ya existe en la pestaña. Si encuentra `XSRF-TOKEN` o una meta `csrf-token`, el adaptador mantiene ese valor solo en memoria para la petición; nunca lo devuelve, registra ni persiste. No solicita contraseñas, DNI, correo ni información de contacto. La lista blanca descarta `nrodoc`, `anonimo`, `examen` y campos no reconocidos.

## Build y carga local

Desde PowerShell, en la raíz del repositorio:

```powershell
Set-Location extension
npm run build
```

El build sincroniza el contrato desde `frontend/src/lib/notas/contracts.ts`, compila TypeScript y genera `extension/dist/`. Para cargarlo:

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador**.
3. Pulsa **Cargar descomprimida** y selecciona `extension/dist`.
4. Abre los detalles de Venus Notas y copia el ID asignado por Chrome.
5. En el entorno local de Venus define `NEXT_PUBLIC_VENUS_NOTAS_EXTENSION_ID` con ese ID y reinicia Next.js.

En una instalación de producción el ID debe corresponder a la extensión publicada y permitida por la política de Chrome. No configures IDs de terceros ni publiques el ID de desarrollo como si fuera el de producción.

## Importación

1. Inicia sesión manualmente en `https://alumnos.uni.edu.pe/informacion-academica/cursos`.
2. Desde el popup puedes pulsar **Leer y descargar JSON local** para el periodo actual; el popup ofrece cancelar la lectura activa.
3. Para importar el periodo actual y el historial, abre Venus `/notas`, **Vincular Intralú** y pulsa **Vincular ahora**. Si falta permiso, el popup lo solicita tras el clic y luego puedes volver a Venus.
4. Revisa el diff local antes de confirmar la fusión. Cancelar detiene las peticiones activas.

La extensión lee el HTML del listado, las evaluaciones y las estadísticas de asistencia con concurrencia máxima de dos cursos. Un error de detalle conserva la fila del curso y deja un warning; una sesión o validación CSRF expirada detiene el proceso. El modo demo es sintético y se selecciona por separado en Venus.

## Pruebas con fixtures sintéticos

Desde la carpeta `frontend/`, con las dependencias de desarrollo ya instaladas:

```powershell
npx vitest run ../extension/tests/intralu.test.ts
```

El fixture `tests/fixtures/intralu-courses.html` no contiene datos reales de alumnos. Las pruebas cubren KPI, nombre normalizado, horario con `rowspan`, lista blanca, respuestas 401/419 y cancelación. Las pruebas del parser AST y la fusión de datos están en `frontend/src/lib/notas/notas.test.ts`.

## Pendientes de mapeo

- `POST /informacion-academica/cursos/horarios` permanece opcional e inactivo: no se conoce su respuesta JSON. El horario importado procede únicamente de la tabla semanal del listado.
- `camnot` está confirmado para evaluaciones `1..4` y `13..15`. En cursos con diez evaluaciones, el adaptador prioriza la descripción y usa `camnot` como respaldo; falta confirmar en Intralú el significado de `camnot` para `N5..N10`.
- La etiqueta de reclamo es informativa. El reclamo no reemplaza la nota registrada.
