# Cobertura de Playwright del plan v1.3

Base auditada: `origin/develop` en `b946b6fe56548d4592743760919f502e934c40ee`. [Plan de pruebas v1.3](https://docs.google.com/document/d/1c0ntCJoqJPeyRBygD7wvgNgLxm4WutKS/edit).

`npm test` ejecuta los recorridos de interfaz. La regresión existente incluye acceso y recuperación con API simulada, permisos individuales, edición de espacios, convocatorias, entrega, avisos y exportación a Excel. La prueba de catálogo vacío también usa API simulada. `npm run test:integracion` añade comprobaciones contra Spring y MySQL, incluidas la entrega y la exportación desde Edge. Los nombres de las pruebas incluyen los códigos del plan que ejercitan.

## Ejecución

1. Usa el backend del mismo commit, MySQL con un esquema desechable, un administrador ficticio del dominio `example.test`, el cierre automático de sesiones e intentos y el despacho de avisos internos. Mantén las credenciales de Gmail vacías. Destina los envíos a cuentas ficticias y mantén el entorno aislado.
2. El frontend levanta Angular en el puerto 3000 y conserva su proxy hacia el backend local en 8080. La integración crea sus propios casos, docentes, estudiantes y sesiones. El esquema se puede volver a usar con datos ficticios y queda disponible para inspeccionar los resultados.
3. Configura las variables de la suite en la terminal, usa Edge instalado y ejecuta desde `frontend/`.

```powershell
npm.cmd ci
npm.cmd test
$env:PSICOAPP_E2E_ADMIN_CORREO = '<administrador-ficticio@example.test>'
$env:PSICOAPP_E2E_ADMIN_CLAVE = '<clave-del-administrador-de-ensayo>'
npm.cmd run test:integracion -- --reporter=list,html
```

Si el esquema está recién creado, define `PSICOAPP_E2E_CATALOGO_VACIO=1` para incluir la comprobación del catálogo vacío al principio de la suite. Quita esa variable antes de repetir el lote sobre una base que ya contiene espacios.

En la integración, el caso de vencimiento tarda al menos un minuto. La espera de avisos internos admite un ciclo de despacho de hasta 30 segundos. Para un reporte HTML con nombre propio, configura `PLAYWRIGHT_HTML_OUTPUT_DIR`; la descarga Excel queda como adjunto del reporte.

## Verificación de los criterios vigentes

La revisión del 1 de diciembre de 2026 utiliza la misma base de `develop`.
`criterios-vigentes.spec.ts` amplía las comprobaciones de acceso y permisos,
publicación, duración de sesiones, reanudación y reportes docentes. El cierre
programado también comprueba la ausencia sin intento, y el vencimiento del
intento comprueba que se publique un solo aviso de resultado.

Para ejecutar solo las comprobaciones incorporadas al archivo nuevo:

```powershell
npm.cmd run test:integracion -- criterios-vigentes.spec.ts --reporter=list,html
```

Las comprobaciones de entrega, recuperación y reintento de correo usan el
proveedor simulado de las pruebas del servidor. La recepción en un buzón
requiere el entorno de correo de ensayo.

## Matriz de cobertura del 29 de noviembre de 2026

**Automatizado** indica que se ejercitó el criterio principal con los datos del plan o equivalentes. **Parcial** indica variantes, vías de acceso o efectos pendientes. **Difiere** indica que el contrato vigente reproduce un comportamiento distinto del resultado escrito en la ficha. **Pendiente** identifica casos sin prueba Playwright aplicable en esta entrega. La matriz describe cobertura y no sustituye los veredictos históricos ni la evidencia PT-DCP-01.

| Módulo | Automatizado | Parcial | Difiere del plan | Pendiente |
| --- | --- | --- | --- | --- |
| Identidad | `CP-ID-001`, `CP-ID-002`, `CP-ID-004`, `CP-ID-005`, `CP-ID-006`, `CP-ID-009`, `CP-ID-011`, `CP-ID-018`, `CP-ID-019`, `CP-ID-020`, `CP-ID-024` | `CP-ID-003`, `CP-ID-016`, `CP-ID-017`, `CP-ID-021`, `CP-ID-022`, `CP-ID-023` | `CP-ID-010`, `CP-ID-015` | `CP-ID-007`, `CP-ID-008`, `CP-ID-012`, `CP-ID-013`, `CP-ID-014` |
| Gestión académica | `CP-AC-001`, `CP-AC-002`, `CP-AC-003`, `CP-AC-004`, `CP-AC-005`, `CP-AC-006`, `CP-AC-007`, `CP-AC-008`, `CP-AC-009` | — | — | — |
| Casos académicos | `CP-CA-001`, `CP-CA-004`, `CP-CA-005`, `CP-CA-007`, `CP-CA-010`, `CP-CA-011`, `CP-CA-012`, `CP-CA-014` | `CP-CA-002`, `CP-CA-003`, `CP-CA-006`, `CP-CA-008`, `CP-CA-009` | — | `CP-CA-013` |
| Sesiones | `CP-SE-001`, `CP-SE-004`, `CP-SE-009` | `CP-SE-002`, `CP-SE-003`, `CP-SE-007`, `CP-SE-008` | `CP-SE-005`, `CP-SE-006` | — |
| Participación | `CP-PA-001`, `CP-PA-004`, `CP-PA-005`, `CP-PA-006`, `CP-PA-007`, `CP-PA-008`, `CP-PA-009`, `CP-PA-010`, `CP-PA-012`, `CP-PA-014`, `CP-PA-015`, `CP-PA-016`, `CP-PA-018` | `CP-PA-002`, `CP-PA-011`, `CP-PA-013`, `CP-PA-017` | — | `CP-PA-003` |
| Evaluación | `CP-EV-001`, `CP-EV-003`, `CP-EV-006`, `CP-EV-008` | `CP-EV-004`, `CP-EV-005`, `CP-EV-007` | `CP-EV-002` | — |
| Notificaciones | — | `CP-NO-003`, `CP-NO-004`, `CP-NO-005`, `CP-NO-007`, `CP-NO-008`, `CP-NO-011` | — | `CP-NO-001`, `CP-NO-002`, `CP-NO-006`, `CP-NO-010` |
| Reportes | `CP-RE-002`, `CP-RE-003`, `CP-RE-005`, `CP-RE-006` | `CP-RE-001`, `CP-RE-004`, `CP-RE-007` | — | `CP-RE-008` |
| Transversales | — | `CP-TR-001` | — | `CP-TR-002` |

## Variantes pendientes y criterios que difieren

- **Identidad.** ID-003 e ID-023 conservan variantes adicionales de entrada y de actor. ID-016 comprueba el rechazo con código en la autenticación de contraseña. Faltan las combinaciones con códigos de otros convocados. ID-021/022 cubren la solicitud genérica y la interfaz simulada. El enlace real, el vencimiento, el límite de solicitudes y la revocación requieren un buzón y control del tiempo. ID-010 exige clave inicial y devuelve 409 al registrar un correo existente. ID-015 intenta ingresar con un código de convocatoria y obtiene 401. ID-007/008 requieren confirmar la vigencia del permiso general anterior. ID-012 necesita una cuenta histórica sin contraseña. Para ID-013, actualiza la ficha al contrato Bearer. ID-014 necesita reconciliar el contrato anterior basado en código con el alta e ingreso vigentes. ID-017 rechaza el permiso individual para una cuenta estudiantil y conserva la restricción de alta. La ficha original se refiere al permiso general del rol.
- **Gestión académica.** AC-004 cubre la pantalla con catálogo simulado y el servicio real en un esquema recién creado.
- **Casos.** CA-002/003/006/008/009 ejercitan guardado incompleto, permisos y validación. Quedan las variantes adicionales de actores y el corpus completo de entradas inválidas de las fichas. CA-013 depende del catálogo aprobado de reglas del DSL y sus ejemplos válidos e inválidos.
- **Sesiones.** SE-002/003 cubren las fechas, convocados y el máximo del caso ensayado. Quedan relaciones cruzadas y la frontera 40/41 min de la ficha. SE-007 cubre unicidad y ocultación de códigos en el detalle. Falta cotejar el correo y el valor almacenado. SE-008 comprueba los permisos y las convocatorias. Falta el buzón. SE-005 permite que el propietario abra por anticipado. SE-006 cierra al fin previsto. El ensayo con reinicio y reloj fijado sigue pendiente.
- **Participación.** PA-002 tiene cobertura de rechazo por falta de convocatoria y cierre. Falta reproducir cada contexto de enlace y sesión. PA-011 conserva respuestas, inicio y límite al reautenticar y reanudar. Falta reproducir el regreso en navegador con horario fijo. PA-013 comprueba autorización y conserva ambos intentos mediante API. Falta la acción docente en la interfaz. PA-017 cubre antes de abrir y después del cierre con tiempos reales. Quedan los instantes exactos T−1 y T con reloj controlado. PA-003 mantiene un criterio histórico de ingreso tardío que requiere reconciliación con PA-017.
- **Evaluación.** EV-002 conserva la nota 3,00 y la rúbrica. El cálculo ignora campos extra y responde 201, mientras la ficha espera rechazo. EV-004 cubre consolidación manual y el cierre automático se ejercita en PA-010/012. Falta una prueba de ausencia sin intento en el cierre automático. EV-005 verifica privacidad y visibilidad antes y después por API. Falta repetir ambas vistas con cuentas diferentes en Edge. EV-007 comprueba cálculo secuencial y concurrente y un único aviso sobre un intento. Falta replicar las dos variantes sobre intentos equivalentes independientes.
- **Notificaciones.** NO-003/007 cubren cambios de convocatoria. NO-004 prueba el aviso interno de nota y valoración para entrega voluntaria. NO-005 comprueba acceso ajeno y NO-008 paginación y lectura. NO-011 tiene interfaz simulada de ambos roles. Faltan variantes de buzón, resultado inexistente inyectado, vencimiento y relectura de avisos de ambos perfiles con backend real. NO-001/002/006/010 necesitan un proveedor de correo de ensayo y mecanismos de fallo, recuperación o inspección de despacho.
- **Reportes.** RE-001 verifica consulta por estudiante y aislamiento de registros. Falta abrir dos intentos del mismo estudiante desde la vista docente. RE-004 comprueba la denegación de la fuente de datos. Falta la comprobación del control de descarga para actor ajeno. RE-007 prueba nota cero y exclusión del intento activo. Falta cargar un intento histórico sin evaluación. RE-008 requiere la acción de seguimiento desde el listado Estudiantes. En `develop` el detalle de resultados se abre desde Resultados.
- **Transversales.** TR-001 ejercita la actividad y la exportación académicas. Sigue pendiente la inspección de todos los textos de creación, programación y resultados. TR-002 requiere un entorno con inyección controlada de fallos antes de confirmar las transacciones.
