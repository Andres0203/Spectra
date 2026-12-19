# Roadmap

Dirección general y definición experimental aprobadas. Ninguna prueba física ejecutada.

| Módulo | Alcance |
|---|---|
| 00 | Dirección general |
| 00.1 | Spectra Lab: viabilidad experimental |
| 01 | Experiencia e identidad visual (Stitch) |
| 02 | Captura y DSP |
| 03 | RTA |
| 04 | Espectrogramas avanzados |
| 05 | Calibración |
| 06 | SPL Monitor |
| 07 | Feedback Intelligence |
| 08 | Spectral Intelligence |
| 09 | Workspaces y presets |
| 10 | Historial y sesiones |
| 11 | Entrenamiento y validación ML |
| 12 | Optimización |
| 13 | Validación en conciertos |

Puerta de avance: evaluar captura, linealidad, saturación, interrupciones y rendimiento antes de cerrar arquitectura o diseñar interfaz definitiva. Planificación provisional.

## Puerta experimental aprobada
Definición 00.1 cerrada; ejecución pendiente. Entregas secuenciales, cada una con revisión y pruebas antes de la siguiente:
| Entrega | Alcance | Estado |
|---|---|---|
| LAB-A | Captura, permisos, PCM, RMS/picos, continuidad, informes | Siguiente |
| LAB-B | Procesamiento automático, linealidad, saturación | Bloqueada |
| LAB-C | FFT y comparación frecuencial MM 1 | Bloqueada |
| LAB-D | DSP, RTA y espectrograma básicos, benchmarks | Bloqueada |
| LAB-E | Recursos, cuatro horas, recuperación, persistencia y offline | Bloqueada |
00.2: evaluar matriz V01–V13 de VALIDATION.md y obtener aprobación explícita de continuidad. Módulos 01–13 son planificación provisional, bloqueados hasta esa puerta. LAB-13 SPL condicionado a referencia; LAB-14 feedback aplazado. BACKLOG.md conserva candidatos de producto.

## Enmienda de arquitectura D154–D163

Conservar LAB-A–LAB-E y su orden. Añadir comparadores mínimos ARCH-WEB (reutiliza LAB-A), ARCH-NATIVE (Swift/AVAudioEngine/measurement) y ARCH-HYBRID (Capacitor con captura nativa). Definir sus contratos y criterios antes de implementación; ejecutar comparaciones de captura y rendimiento en condiciones equivalentes antes de cerrar 00.2. Comprobar disponibilidad de Mac/Xcode, firma e instalación antes de iniciar los comparadores nativos. Si no están disponibles, registrar bloqueo y no declarar comparación completada. No iniciar Stitch ni producto definitivo. Incorporar ADR y CI progresivamente; main estable, feature/ y spike/ mediante PR, sin develop obligatorio.
