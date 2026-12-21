# Spectra

## Directriz vigente — desarrollo personal y práctico (2026-12-19)

Spectra es exclusivamente para uso personal del FOH en su iPad; no requiere comercialización, distribución, reproducibilidad para terceros ni escalabilidad multiusuario. Esta directriz prevalece sobre requisitos administrativos anteriores: no numerar decisiones menores, no exigir aprobaciones intermedias, auditorías independientes, ADR, PR o protocolos adicionales por rutina. Usar commits verificables y documentación breve; resolver decisiones técnicas menores directamente. Consultar al usuario solo ante cambios relevantes de alcance, arquitectura, coste o experiencia, o riesgos materiales. Mantener modularidad, privacidad local, precisión DSP, integridad de captura, calibración válida y estabilidad en conciertos. Las pruebas existentes son una guía técnica: priorizar evidencia suficiente para el uso real, combinar pruebas y evitar repeticiones sin valor; no declarar resultados no medidos. Mantener LAB-A–LAB-E como secuencia orientativa y avanzar tras evidencia suficiente, sin aprobación administrativa por bloque. Evaluar alternativas nativas solo si la vía web presenta limitaciones relevantes o incertidumbre que justifique el coste. No presentar dBFS como SPL ni relajar requisitos de seguridad acústica. Conservar las decisiones anteriores compatibles como referencia histórica.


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

La arquitectura de captura sigue en evaluación. El bloque visual 01.1 usa la referencia Precision Glass de Stitch. Consultar ROADMAP.md, AGENTS.md y VALIDATION.md.

## Estado aprobado — 2026-12-18
Dirección y definición experimental (D01–D153) completadas; viabilidad aún no determinada. Spectra Lab mínimo en cinco entregas LAB-A–LAB-E, empezando exclusivamente por captura. Cuatro horas continuas en primer plano, offline tras instalación, sin exigir autonomía exclusiva de batería ni captura en segundo plano. SPL absoluto bloqueado hasta referencia calibrada; no bloquea análisis espectral. La decisión definitiva sobre captura y DSP depende de la evidencia del laboratorio. Consultar VALIDATION.md y BACKLOG.md. Las propuestas de producto anteriores no son requisitos del laboratorio.

## Enmienda aprobada — revisión cruzada de arquitectura (2026-12-18)

La aprobación de las propuestas D07–D16 de la revisión de Claude se registra como D154–D163 para evitar colisión con las decisiones experimentales D07–D153 ya existentes. No se renumeran ni eliminan decisiones previas.

- D154: evaluar arquitectura híbrida Capacitor con captura nativa.
- D155: evaluar AVAudioSession en modo measurement y AVAudioEngine.
- D156: evaluar núcleo DSP compartido C++ y compilación WASM; no fijar tecnología aún.
- D157: IEC 61672-1 e IEC 61260-1 como objetivos de diseño y pruebas aplicables, sin afirmar certificación.
- D158: perfiles detallados por unidad, ruta/fuente, orientación, montaje, versión OS, muestreo y rango validado.
- D159: incertidumbre visible cuando exista evidencia suficiente; no inventar tolerancias medidas.
- D160: pruebas automatizadas DSP con señales de referencia.
- D161: ADR para decisiones arquitectónicas.
- D162: CI mediante GitHub Actions.
- D163: comparar tres prototipos mínimos: ARCH-WEB, ARCH-NATIVE y ARCH-HYBRID.

La PWA ya no tiene preferencia automática: la elección depende de evidencia, coste e instalación. Se conserva el alcance FOH personal, sin doble canal, sin GitFlow completo ni compromiso de App Store. Se mantiene LAB-A como primera entrega autorizada; los comparadores nativos son experimentos separados, no sustituyen las cinco entregas aprobadas. Cuatro horas en primer plano siguen siendo el requisito. SPL absoluto continúa bloqueado hasta referencia calibrada. Fuentes externas del informe de Claude no verificadas independientemente; no se consideran resultados experimentales.

## 01.1 · Workspace visual

El desarrollo visual está autorizado en paralelo a LAB-A. La app arranca sin señal y Demo activa gráficos sintéticos. El SPL absoluto queda pendiente de una cadena calibrada y validada.

```sh
npm --prefix visual test
npm --prefix visual run build
python3 -m http.server 3041 --directory dist
```

Abre `/Spectra/visual/` en el servidor local. El build es estático y el CI lo adjunta como artefacto independiente. GitHub Pages publica ambos proyectos en un único artefacto y reserva `/Spectra/visual/` para la PWA visual. Consulta [el despliegue](visual/README.md#github-pages).

En Safari, añade la app a inicio y ábrela una vez con conexión. Prueba Demo, Live/Edit, ventanas flotantes al girar el iPad, dos ajustes de sonómetro distintos y un preset guardado. Cierra y abre sin conexión para comprobar el shell y los ajustes. El arranque muestra «Sin señal». **Capturar** pide acceso al micrófono y usa el canal 1. Sin perfil de sensibilidad, los sonómetros muestran dBFS. En **Ajustes → Entrada de audio**, identifica la ganancia física. En **Calibración SPL**, conecta una referencia acústica conocida, mide el offset, guarda el perfil y reinicia la captura. Una referencia de un solo punto produce SPL estimado. Registra la métrica y el rango validados solo después de una comparación física. Los ejemplos etiquetados en **Ejemplos espectrales** quedan en ese dispositivo y se pueden exportar como JSON.
