# Venus Notas · extensión de desarrollo

La extensión ofrece el punto de entrada explícito para conectar Intralú con el simulador local de Venus. El adaptador real está pendiente del mapeo de la página autenticada; el código actual no inspecciona su DOM ni produce datos académicos de producción.

## Permisos

- `activeTab`: limita la comprobación a la pestaña activa después de abrir el popup.
- `scripting`: reservado para el adaptador cuando exista un mapeo aprobado; no se inyecta código en la página en esta versión.
- `optional_host_permissions` para `https://alumnos.uni.edu.pe/*`: se solicita solo después de pulsar **Vincular ahora** en el popup.
- `externally_connectable`: solo `https://venus.leaduni.org/*` y `http://localhost:3000/*`. No se incluyen dominios Vercel de vista previa.

No se usa permiso `tabs`, `cookies`, almacenamiento de sesión ni acceso global a sitios. No se solicitan ni leen contraseñas, tokens, cookies, DNI, direcciones, teléfonos o correos.

## Compilar y cargar

Desde `extension/`, ejecutar `npm ci` y `npm run build`. El script copia el contrato TypeScript canónico de `frontend/src/lib/notas/contracts.ts`, compila la extensión y crea `dist/`. En Chrome abre `chrome://extensions`, habilita **Modo de desarrollador**, selecciona **Cargar descomprimida** y elige `extension/dist`.

## Flujo actual

El popup solo comprueba la pestaña activa luego de un clic. Para la página de Intralú devuelve **adaptador pendiente de mapeo real**. No se automatiza navegación ni lectura en segundo plano. El fixture de demostración vive en Venus y está rotulado en pantalla como dato de demostración; no representa una importación real de Intralú.

## Mapeo real pendiente

Con Intralú abierto manualmente, usa las herramientas del navegador para inspeccionar **solo la estructura académica** de `/informacion-academica/cursos`. Comparte un fragmento anonimizado que incluya:

1. Encabezados de tabla o nombres de claves JSON para periodo, código, curso, créditos, sección, estado y evaluaciones.
2. Un solo curso sintético con nombres reemplazados por `CURSO DEMO`, código de ejemplo y notas inventadas.
3. El HTML de ese elemento con atributos personales, enlaces de sesión, valores de formularios, correos, identificadores de usuario y tokens eliminados.

No compartas contraseñas, cookies, `Authorization`, tokens, DNI, nombres reales ni respuestas de red completas. Ese fragmento permite implementar y revisar `src/adapters/intralu.ts` sin afirmar selectores que todavía no se han verificado.
