# Validación reproducible · LAB-A

## Despliegue experimental en GitHub Pages

La URL prevista para validar en Safari es [Spectra Lab en GitHub Pages](https://andres0203.github.io/Spectra/). Úsala cuando GitHub Actions confirme el despliegue y puedas verificar la revisión servida.

1. En **Settings → Pages → Build and deployment → Source**, selecciona **GitHub Actions** con una cuenta administradora. Activa **Enforce HTTPS** si la opción está disponible y desactivada.
2. GitHub requiere que `.github/workflows/deploy-pages.yml` exista en la rama predeterminada para habilitar la ejecución manual. Mientras el archivo exista solo en la rama experimental del PR #1, la publicación queda pendiente. La incorporación del workflow a la rama predeterminada requiere una autorización separada.
3. Una vez habilitado el workflow, abre **Actions → Deploy Spectra Lab to Pages → Run workflow**, selecciona `feature/lab-a-arch-web` y ejecuta el despliegue. Si GitHub limita el entorno `github-pages` a ciertas ramas, autoriza específicamente `feature/lab-a-arch-web` en **Settings → Environments → github-pages → Deployment branches and tags** y conserva las demás reglas.
4. Confirma que el job `deploy` finalizó correctamente. Abre la URL HTTPS con la barra final y consulta [revision.json](https://andres0203.github.io/Spectra/revision.json). El campo `commit` debe coincidir con el SHA completo de la ejecución y `revisionState` debe ser `clean`. El artefacto contiene los archivos versionados de `lab/` y ese metadato generado.
5. En el navegador, comprueba `window.isSecureContext === true` y la carga de los módulos, el AudioWorklet, el manifest y los iconos bajo `/Spectra/`. Durante una captura de prueba, comprueba que las solicitudes de la app son lecturas de archivos del mismo origen. Las mediciones se descargan de forma local desde la app.

## Preparar una versión local

Usa Node.js 24 LTS. Desde la raíz del repositorio, ejecuta `npm run check` y `npm test`. El proyecto prescinde de dependencias de ejecución e instalación de paquetes.

Para desarrollo local, `npm run dev` sirve la aplicación en el puerto 3000. Chromium admite micrófono en loopback por tratarse de un contexto seguro. El iPad necesita HTTPS con un certificado que confíe y cuyo nombre coincida con el host que abrirá Safari.

En una máquina accesible desde el iPad, con un certificado y clave ya disponibles para ese host:

```sh
HOST=0.0.0.0 PORT=3000 SPECTRA_TLS_CERT=/ruta/cert.pem SPECTRA_TLS_KEY=/ruta/key.pem npm run dev
```

Abre la raíz HTTPS del host en Safari, con el puerto elegido. La app no requiere un service worker. Si usas infraestructura estática autorizada, sirve el contenido de `lab/` y prepara `revision.json` en el directorio servido con `commit` (SHA de 40 caracteres) y `revisionState` (`clean` o `dirty`). El servidor incluido genera ese archivo virtual al arrancar. Reinícialo tras cambiar de revisión. Comprueba en la pantalla y el JSON que el SHA corresponde a `git rev-parse HEAD` y que la revisión figura limpia.

## Preparar el iPad

1. Usa el iPad Pro de 12,9 pulgadas de quinta generación. Anota el modelo, la versión real de iPadOS, Safari y su versión, el modo, orientación y montaje. Elige **Micrófono físico** para esta sesión.
2. Desconecta interfaces, auriculares y otras fuentes externas. Mantén estable la ruta de audio, el montaje y la orientación salvo durante las comprobaciones que lo requieran.
3. Mantén la app en primer plano y evita el bloqueo automático durante la prueba continua. Usa ambiente, voz o música moderada. Evita PA a niveles elevados y cualquier provocación de feedback.
4. Exporta evidencia antes de recargar o salir. Las sesiones viven en memoria y el informe registra truncamientos si se alcanza un límite.

## Ejecutar por separado en Safari y en PWA instalada

1. En Safari abre la app y usa **Inspeccionar dispositivos** antes de conceder permiso. Conserva los resultados incluso si las etiquetas están vacías. Para comprobar un rechazo, deniega el permiso en un intento separado y conserva el evento antes de cambiar la autorización.
2. Inicia a 48 kHz. Comprueba en configuración la solicitud, las restricciones soportadas, las capacidades disponibles, los parámetros efectivos de la pista, la frecuencia del contexto y la frecuencia observada en AudioWorklet. Observa los canales y tamaños reales, frames, forma de onda, RMS y pico. Confirma que el micrófono no se escucha por la salida. Ejecuta la comparación temporal puntual y consulta su evento.
3. Realiza 20 ciclos completos de inicio y parada con PCM válido. Tras cada parada comprueba informe final, todas las pistas en `ended`, contexto en `closed` y liberación del indicador físico de micrófono cuando el sistema lo exponga. Conserva los ciclos fallidos. El contador de pantalla solo ayuda a registrar la ejecución.
4. Haz una captura ininterrumpida hasta alcanzar 900 s válidos. Verifica frames, cobertura, discontinuidades, bloques vacíos, tramos inválidos y truncamientos. Para el criterio continuo exige evidencia completa y ausencia de incidencias registradas.
5. Prueba orientación vertical y horizontal y registra ambos resultados. Hazlo fuera de la prueba continua para que sea reproducible.
6. Ejecuta capturas separadas solicitando 44,1, 48 y 96 kHz. Revisa los intentos alternativos, parámetros efectivos y reinicialización. Una diferencia entre pista y contexto es compatible con remuestreo. 96 kHz es exploratorio. Compara diferencias entre checkpoints de frames y tiempo DSP, contadores de continuidad y duración monotónica. El error temporal de checkpoints compara referencias que pueden compartir reloj.
7. Pulsa **Ejecutar prueba digital**. Revisa los nueve casos para 125, 1000 y 4000 Hz a las tres tasas. El error relativo límite es 0,001. La señal se genera internamente en el AudioWorklet de un contexto offline sin salida de hardware, compartiendo el reloj del DSP. Si el navegador no ofrece ese Worklet, conserva el estado BLOQUEADO.
8. En otra captura, cambia de app o bloquea brevemente el equipo. Revisa los eventos observables y el intervalo invalidado. La visibilidad por sí sola se registra como sospecha. El diagnóstico pertenece a LAB-A.
9. Registra cada criterio con segmento y observación. Usa PASS, FAIL, INCONCLUSO o BLOQUEADO según evidencia. Exporta el JSON y las tablas CSV necesarias. Conserva todos los intentos, incluyendo fallos y valores desconocidos.
10. Añade la app a la pantalla de inicio desde Safari. Abre el icono, registra el modo instalado y repite los pasos 1–9 en una sesión nueva. Conserva las exportaciones de cada modo de forma independiente.

## Trazabilidad

| Criterios | Evidencia |
|---|---|
| CA-A01–A04 | Inspector, eventos, configuración, contadores y canales por segmento |
| CA-A05–A09 | 20 ciclos, 900 s, Safari, PWA instalada y ambas orientaciones en el iPad |
| CA-A10–A14 | Señales de referencia, observación de salida física, intervalos, JSON/CSV y recursos liberados |
| CA-A15–A21 | Tres solicitudes, pista/contexto/Worklet, prueba sintética, tiempo DSP, reinicialización y diferencias de dominio observables |
| CA-A22–A27 | Esquema, convenciones, pruebas Node, workflow CI, ADR y este protocolo |
| CA-A28 | Rama, SHA y pull request |

Las pruebas Node incluyen casos deterministas y dobles de captura. La prueba de navegador con dispositivo simulado aporta evidencia de integración. Safari, PWA instalada, operaciones físicas y la sesión continua permanecen INCONCLUSOS hasta su ejecución en el iPad. El protocolo posterior de interrupciones, duración de cuatro horas, recursos, offline y recuperación avanzada pertenece a las entregas correspondientes. Ningún contador genera una aprobación global.
