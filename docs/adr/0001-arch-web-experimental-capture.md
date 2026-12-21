# ADR 0001 · Captura experimental en ARCH-WEB

**Estado experimental.** Aplica a LAB-A y a los protocolos LAB-01 y LAB-02.

## Contexto

Spectra evaluará la captura con los micrófonos internos de un iPad Pro de 12,9 pulgadas de quinta generación. D16–D23 permiten contrastar Web Audio y AudioWorklet en Safari y una PWA instalada. D161 pide registrar las decisiones, D162 introduce CI y D163 pide comparar tres prototipos equivalentes antes de decidir la arquitectura del producto.

## Decisión experimental

Ejecutar ARCH-WEB primero porque reutiliza LAB-A y permite recoger evidencia en el dispositivo mediante Safari, con los permisos y capacidades que el navegador expone. La interfaz usa HTML, CSS y ES Modules. El inspector registra restricciones, intentos y parámetros reportados. El AudioWorklet observa los canales y usa el primero como PCM mono, con interpretación discreta y sin mezcla explícita. La salida del procesador permanece en cero. La rama temporal puntual con AnalyserNode tiene ganancia cero.

El monitor calcula continuidad, energía y picos en el Worklet. El hilo principal recibe resúmenes acotados y una envolvente visual para Canvas, conserva evidencia en memoria y exporta los resultados en formatos locales. Spectra Lab Result v0.1.0 define los grupos de evidencias comunes y reserva diagnósticos específicos por plataforma. Las señales de referencia automatizadas siguen D160.

## Alternativas y revisión

- **ARCH-WEB.** Safari y PWA permiten evaluar permisos, tamaños de bloques y diferencias entre pista y contexto mediante el prototipo de LAB-A.
- **ARCH-NATIVE.** D155 permite evaluar AVAudioSession en modo measurement y AVAudioEngine en un experimento separado, sujeto a su protocolo, autorización y disponibilidad de Mac, Xcode, firma e instalación.
- **ARCH-HYBRID.** D154 permite evaluar una UI web con captura nativa mediante Capacitor en un experimento separado, con las mismas condiciones de revisión.

D156 deja C++ y WASM como candidatos para una evaluación posterior. D157–D159 reservan los objetivos IEC, perfiles por unidad e incertidumbre para las mediciones que aporten evidencia suficiente. Las API web pueden informar estados, parámetros y discontinuidades detectables. La frecuencia física del ADC, el procesamiento acústico interno y la continuidad anterior a Web Audio quedan por determinar.

Revisar después de documentar LAB-01 y LAB-02 físicamente, y antes de cerrar la puerta experimental D163. Comparar con las mismas condiciones y criterios aplicables de VALIDATION.md. La decisión de arquitectura del producto queda pendiente de esa evidencia.
