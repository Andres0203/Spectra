# Spectra

Herramienta personal de análisis electroacústico para FOH, optimizada para iPad Pro 12,9 pulgadas quinta generación (M1). PWA preferida, condicionada a validación experimental.

## Decisiones fundacionales
- D01: uso personal en conciertos.
- D02: micrófonos internos; sin interfaces externas en iPad.
- D03: RTA, espectrogramas avanzados, SPL, detección inteligente de feedback y recomendaciones manuales de EQ.
- D04: Beyerdynamic MM 1 con calibración frecuencial, sin calibración SPL absoluta confirmada.
- D05: rango habitual 100–103 dBA; análisis continuo mientras sea necesario.
- D06: fuera de alcance inicial: transferencia, fase, coherencia y alineación.

## Propuestas pendientes
DSP y ML local, funcionamiento offline, workspaces, historial y perfiles de calibración. No aplicar EQ automáticamente ni atribuir feedback a canales sin evidencia. No presentar dBFS como SPL ni afirmar conformidad IEC 61672.

Arquitectura e identidad visual pendientes de Spectra Lab. Consultar ROADMAP.md, AGENTS.md y VALIDATION.md.

## Estado aprobado — 2026-12-18
Dirección y definición experimental (D01–D153) completadas; viabilidad aún no determinada. Spectra Lab mínimo en cinco entregas LAB-A–LAB-E, empezando exclusivamente por captura. Cuatro horas continuas en primer plano, offline tras instalación, sin exigir autonomía exclusiva de batería ni captura en segundo plano. SPL absoluto bloqueado hasta referencia calibrada; no bloquea análisis espectral. Arquitectura definitiva y Stitch bloqueados hasta evidencia y aprobación del usuario. Consultar VALIDATION.md y BACKLOG.md. Las propuestas de producto anteriores no son requisitos del laboratorio.
