# Instrucciones para agentes

## Directriz vigente — desarrollo personal y práctico (2026-12-19)

Spectra es exclusivamente para uso personal del FOH en su iPad; no requiere comercialización, distribución, reproducibilidad para terceros ni escalabilidad multiusuario. Esta directriz prevalece sobre requisitos administrativos anteriores: no numerar decisiones menores, no exigir aprobaciones intermedias, auditorías independientes, ADR, PR o protocolos adicionales por rutina. Usar commits verificables y documentación breve; resolver decisiones técnicas menores directamente. Consultar al usuario solo ante cambios relevantes de alcance, arquitectura, coste o experiencia, o riesgos materiales. Mantener modularidad, privacidad local, precisión DSP, integridad de captura, calibración válida y estabilidad en conciertos. Las pruebas existentes son una guía técnica: priorizar evidencia suficiente para el uso real, combinar pruebas y evitar repeticiones sin valor; no declarar resultados no medidos. Mantener LAB-A–LAB-E como secuencia orientativa y avanzar tras evidencia suficiente, sin aprobación administrativa por bloque. Evaluar alternativas nativas solo si la vía web presenta limitaciones relevantes o incertidumbre que justifique el coste. No presentar dBFS como SPL ni relajar requisitos de seguridad acústica. Conservar las decisiones anteriores compatibles como referencia histórica.


GitHub es la fuente oficial. Leer README.md, ROADMAP.md y VALIDATION.md antes de modificar el proyecto.
- Trabajar por módulos y decisiones numeradas; no ampliar alcance ni reabrir decisiones aprobadas sin justificación.
- ChatGPT dirige y define aceptación; Codex implementa y prueba; Claude audita; Stitch diseña después de la puerta de viabilidad.
- Usar ramas y PR para implementación; documentar pruebas, limitaciones y commits. No declarar aprobaciones ni resultados no observados.
- Separar captura, DSP y presentación; evaluar tecnologías antes de fijarlas.
- No enviar audio a servicios externos ni guardar audio crudo por defecto.
- No aplicar EQ automáticamente; distinguir sospecha de feedback de confirmación.
- Mostrar SPL absoluto únicamente con calibración válida; invalidar lecturas ante interrupciones o saturación detectada. No prometer detección de saturación analógica invisible.

## Restricciones de Spectra Lab aprobadas
- Leer también BACKLOG.md; sus candidatos no son requisitos de implementación.
- Implementar únicamente la entrega autorizada; LAB-A primero. No iniciar la siguiente sin revisión y pruebas de la anterior.
- LAB-A: PWA experimental, permisos, PCM mediante AudioWorklet candidato, configuración solicitada/reportada/observada, forma de onda, RMS/picos dBFS, contadores, eventos, JSON/CSV. No FFT, SPL absoluto, calibración, espectrogramas ni ML. No monitorización audible del micrófono.
- No inferir frecuencia ADC, transparencia del procesamiento ni ausencia absoluta de pérdidas a partir de APIs. Registrar limitaciones y distinguir pruebas sintéticas de físicas.
- Objetivo operativo cuatro horas en primer plano; no exigir segundo plano ni autonomía exclusiva de batería. Offline tras instalación se valida en LAB-E.
- Cada entrega: rama, PR, pruebas automatizadas, instrucciones físicas, limitaciones y commit verificable. No declarar viabilidad sin evidencia y aprobación explícita. No fijar arquitectura definitiva ni iniciar Stitch. No compras adicionales antes de primeras pruebas.

## Enmienda D154–D163

- Mantener LAB-A como primera entrega y sus restricciones; ARCH-WEB reutiliza su captura. ARCH-NATIVE y ARCH-HYBRID son spikes separados, requieren especificación y autorización de ejecución por bloque.
- No confundir ARCH-* con LAB-A–LAB-E. No fijar C++, WASM, Capacitor ni framework UI antes de pruebas.
- Documentar decisiones en docs/adr/; introducir GitHub Actions con pruebas reproducibles según el alcance de cada entrega. Conventional Commits, ramas feature/ o spike/, PR; sin GitFlow completo obligatorio.
- Para DSP, probar señales doradas, normalización, energía, filtros y tolerancias aplicables; distinguir pruebas digitales de validación metrológica del instrumento.
- No afirmar que measurement elimina todo procesamiento ni que un perfil de otro iPad es válido. Mostrar incertidumbre solo sustentada por evidencia. Mantener datos y recomendaciones locales.
