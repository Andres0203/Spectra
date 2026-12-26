# Spectra Lab — protocolo experimental aprobado

## Directriz vigente — desarrollo personal y práctico (2026-12-19)

Spectra es exclusivamente para uso personal del FOH en su iPad; no requiere comercialización, distribución, reproducibilidad para terceros ni escalabilidad multiusuario. Esta directriz prevalece sobre requisitos administrativos anteriores: no numerar decisiones menores, no exigir aprobaciones intermedias, auditorías independientes, ADR, PR o protocolos adicionales por rutina. Usar commits verificables y documentación breve; resolver decisiones técnicas menores directamente. Consultar al usuario solo ante cambios relevantes de alcance, arquitectura, coste o experiencia, o riesgos materiales. Mantener modularidad, privacidad local, precisión DSP, integridad de captura, calibración válida y estabilidad en conciertos. Las pruebas existentes son una guía técnica: priorizar evidencia suficiente para el uso real, combinar pruebas y evitar repeticiones sin valor; no declarar resultados no medidos. Mantener LAB-A–LAB-E como secuencia orientativa y avanzar tras evidencia suficiente, sin aprobación administrativa por bloque. Evaluar alternativas nativas solo si la vía web presenta limitaciones relevantes o incertidumbre que justifique el coste. No presentar dBFS como SPL ni relajar requisitos de seguridad acústica. Conservar las decisiones anteriores compatibles como referencia histórica.


Definición aprobada; ejecución pendiente. Dispositivo: iPad Pro 12,9 quinta generación. Registrar versión de iPadOS, navegador, modo instalado, orientación y montaje.

| ID | Prueba | Evidencia |
|---|---|---|
| LAB-01 | Captura | Permisos, dispositivos y canales expuestos |
| LAB-02 | Muestreo | Configuración efectiva de pista y AudioContext |
| LAB-03 | Procesamiento | Solicitar AGC, cancelación de eco y reducción de ruido desactivados; comprobar comportamiento real |
| LAB-04 | Linealidad | Comparar escalones de nivel con referencia; detectar compresión y recuperación |
| LAB-05 | Saturación | Picos digitales, distorsión y desviación frente a referencia |
| LAB-06 | Respuesta | Comparación con MM 1 y archivo de calibración, geometría documentada |
| LAB-07 | FFT | Rendimiento multirresolución, pérdida de bloques y latencia |
| LAB-08 | Gráficos | FPS y estabilidad |
| LAB-09 | Recursos | Batería, temperatura observable y memoria cuando esté disponible |
| LAB-10 | Continuidad | Objetivo de cuatro horas en primer plano, registro de discontinuidades |
| LAB-11 | Interrupciones | Bloqueo, cambio de app, permisos y recuperación |
| LAB-12 | Offline | Instalación HTTPS y arranque sin red tras cachear |

No provocar feedback ni exposición elevada deliberadamente. Usar señales controladas a niveles seguros y aprovechar mediciones normales de conciertos con protección auditiva. Para SPL absoluto se requiere sonómetro calibrado o calibrador compatible con la cadena MM 1. Objetivos provisionales: error ±1,5 dB en rango validado, operación habitual 100–103 dBA con margen de picos por determinar. No extrapolar fuera de rango. Si falta referencia absoluta, informar dBFS y dejar SPL pendiente. Registrar resultados como PASS/FAIL/INCONCLUSO con evidencia. No se han ejecutado pruebas.

## 00.1.1 — Aprobado 2026-12-18
- D07: prototipo experimental independiente.
- D08: E01 digital; E02-A monitores, E02-B PA sin público; E03-A prueba de sonido, E03-B concierto con público, E03-C jornada completa. Medición pasiva en conciertos.
- D09: MM 1 con archivo individual y cadena externa independiente.
- D10: C0 sin calibración, C1 corrección frecuencial, C2 sensibilidad absoluta calibrada, C3 rango verificado e incertidumbre documentada. SPL absoluto solo dentro del rango validado.
- D11: informes JSON/CSV reproducibles con versión, commit, configuración y evidencia.
- D12: PASS/FAIL/INCONCLUSO según evidencia.
- D13: LAB-13 SPL absoluto; LAB-14 feedback (precisión, latencia, falsos positivos).
- D14: viabilidad por funcionalidad, posible aprobación parcial de PWA.
- D15: diferir SPL absoluto hasta disponer de referencia válida.
Instrumentación: iPadOS 27.2.1 reportado; MM 1 con archivo individual pendiente de inspección; PA con y sin público; sin sonómetro ni calibrador. Scarlett 6i6/Apollo Twin como alternativas de referencia. No verificar 100–103 dBA sin referencia absoluta.
Bloques: 00.1.1 metodología (cerrado); 00.1.2 captura/muestreo (LAB-01/02); 00.1.3 procesamiento (03); 00.1.4 linealidad (04); 00.1.5 saturación (05); 00.1.6 respuesta (06); 00.1.7 SPL (13); 00.1.8 DSP (07); 00.1.9 gráficos (08); 00.1.10 feedback (14); 00.1.11 recursos/continuidad (09/10); 00.1.12 interrupciones/offline (11/12); 00.1.13 consolidación.
Ninguna prueba ejecutada. Consultar criterios consolidados al final. La decisión de arquitectura de captura y DSP sigue pendiente. La autorización vigente permite el bloque visual 01.1 con datos sintéticos identificados.

## 00.1.2 — Captura y muestreo (aprobado 2026-12-18)
- D16: getUserMedia y Web Audio API como vía experimental.
- D17: AudioWorklet candidato principal; AnalyserNode comparativo.
- D18: mono obligatorio, multicanal opcional.
- D19: 48 kHz preferido, 44,1 kHz aceptable.
- D20: distinguir configuración solicitada, reportada y observada; no inferir frecuencia física ADC.
- D21: validar Safari y PWA instalada por separado.
- D22: diagnóstico de continuidad y registro de eventos desde primera implementación.
- D23: MediaRecorder no será fuente principal DSP.
LAB-01: permisos, enumeración, PCM mono continuo, estéreo informativo, orientación horizontal/vertical, Safari/PWA, 20 ciclos inicio/parada sin fallos, 15 minutos sin discontinuidades detectadas. Registrar capacidades, restricciones, configuración efectiva, canales DSP, estados de pista, RMS/pico dBFS y eventos.
LAB-02: solicitar 44,1/48/96 kHz (96 exploratorio); registrar frecuencia de pista y contexto, flujo observado, consistencia temporal, identificación digital con error <=0,1% mediante estimador validado, reinicialización controlada y evidencia de remuestreo cuando posible. Frecuencia DSP conocida y estable obligatoria.
Componentes: Capture Inspector, Signal Monitor, Peak/RMS Meter, Sample Counter, Block Monitor, Event Log, Test Runner, Report Exporter. Sin identidad visual definitiva. Ninguna prueba ejecutada.

## 00.1.3 — Procesamiento automático (aprobado 2026-12-18)
- D24: solicitar AGC/AEC/NS desactivados.
- D25: configuración reportada no demuestra transparencia; verificar acústicamente.
- D26: perfiles P00 default, P01 todos OFF, P02 solo AGC ON, P03 solo AEC ON, P04 solo NS ON, P05 todos ON, según disponibilidad.
- D27: escalones acústicos con referencia simultánea MM 1.
- D28: señales sostenidas y multitonos para evaluar NS.
- D29: sin reproducción ni monitorización audible durante mediciones operativas.
- D30: caracterizar directividad y vincular calibración a montaje cuando necesario.
- D31: evaluar modos de micrófono iPadOS disponibles.
- D32: invalidar SPL absoluto ante procesamiento dinámico incompatible.
- D33: mínimo tres repeticiones por condición acústica controlada.
LAB-03.1: registrar supported constraints, capabilities, settings y comportamiento real; comparar perfiles disponibles.
LAB-03.2: ruido rosa, escalones relativos 0,+6,0,-6,0,+12,0 dB; 30 s cada uno salvo último 60 s; niveles seguros. Error escalón <=1 dB, deriva y retorno <=0,5 dB respecto a referencia simultánea.
LAB-03.3: ruido rosa/blanco, tonos 125 Hz/1 kHz/4 kHz, multitono y ruido rosa con tono; atenuación temporal selectiva <=1 dB respecto a referencia considerando repetibilidad.
LAB-03.4: reproducción local diferenciable, AEC ON/OFF cuando disponible; distinguir suma acústica de alteración de señal externa; sin monitorización del micrófono.
LAB-03.5: ángulos 0/45/90/180 grados y montaje horizontal/vertical, referencia fija; buscar orientación reproducible.
LAB-03.6: modos estándar, aislamiento de voz, espectro amplio y automático si disponibles; registrar manualmente si no hay API.
Evaluar viabilidad por funcionalidad; EQ estática reproducible potencialmente corregible, AGC/compresión incompatible invalida SPL absoluto, supresión selectiva compromete análisis. Ninguna prueba ejecutada; disponibilidad WebKit/iPadOS pendiente.

## 00.1.4 — Linealidad y dinámica (aprobado 2026-12-18)
- D34: Scarlett 6i6 referencia principal, Apollo Twin alternativa.
- D35: ganancia fija, sin procesamiento; MM 1 phantom 48 V, referencia 48 kHz/24 bits, headroom y geometría documentados.
- D36: escalones relativos de 5 dB.
- D37: linealidad por frecuencia.
- D38: recorridos ascendentes/descendentes e histéresis.
- D39: transientes sintéticos y musicales reproducibles.
- D40: repetibilidad tras reinicios y entre sesiones.
- D41: gráficos input/output, error, desviación ganancia, histéresis, envolvente, crest factor, heatmap frecuencia/nivel, repetibilidad.
- D42: delimitar rango lineal sin extrapolar.
- D43: regresión y residuos individuales.
LAB-04.1: ruido rosa -30 a 0 dB relativos, 5 dB por escalón, 20 s, ascendente/descendente, máximo seguro; referencia simultánea. Pendiente 0,95–1,05 dB/dB, error <=1 dB, rango objetivo >=30 dB.
LAB-04.2: 31,5/63/125/250/500/1000/2000/4000/8000/12500/16000 Hz, escalones 5 dB, rango objetivo 20 dB, tres repeticiones, error <=1 dB, deriva <=0,5 dB; INCONCLUSO si referencia o condiciones insuficientes.
LAB-04.3: bajo/medio/alto en ambos sentidos y retorno desde extremos; histéresis, retorno y deriva <=0,5 dB; registrar recuperación.
LAB-04.4: ráfagas seno/ruido rosa, kick/snare/percusión grabados y multitonos modulados; 10/50/100/500/1000 ms; alinear envolventes en banda común; error relativo pico y crest factor <=2 dB, energía <=1,5 dB, atenuación posterior <=0,5 dB; registrar recuperación.
LAB-04.5: tres repeticiones por condición: misma sesión, reinicio app, Safari, PWA, iPad y días distintos; tolerancia 0,5 dB misma sesión/reinicio app, 1 dB reinicio dispositivo/entre días. Sin pruebas ejecutadas ni referencia absoluta.

## Consolidación aprobada — 2026-12-18
La definición experimental está cerrada; ninguna prueba física ejecutada. Cuatro horas sustituyen cualquier objetivo anterior de ocho horas. Los candidatos de producto no son requisitos de implementación.
### 00.1.5 — LAB-05
D44 distinguir saturación analógica/digital/limitación; D45 clipping y mesetas; D46 THD frente a referencia; D47 IMD; D48 crest factor; D49 zonas lineal/precaución/comprometida/inválida; D50 estadísticas pasivas en conciertos; D51 monitor de integridad; D52 invalidar mediciones afectadas; D53 margen digital no equivale a margen acústico; D54 suspender recomendaciones ante señal comprometida.
Registrar picos PCM, true peak estimado, clipping, muestras consecutivas y tiempo; bandas digitales -12/-6/-3/-1 dBFS diagnósticas. Tonos 63–8000 Hz, THD/THD+N y armónicos dentro de banda, IMD 60+7000 y 1000+1200 Hz y multitono; umbrales THD 1/3/5% diagnósticos, IMD pendiente. Crest factor 3/6/9/12/15/18 dB; error pico/crest <=2 dB, energía <=1,5 dB. Comparar referencia simultánea. Estados válido/precaución/sospechoso/inválido/desconocido independientes de calibración. No provocar sobrecarga acústica deliberada.
### 00.1.6 — LAB-06
D55 archivo individual MM1; D56 validar importación Hz/dB TXT/CSV/CAL/FRD, signo, serie e interpolación log; D57 rosa/barrido/multitono; D58 geometría simultánea/secuencial/multiposición; D59 suavizado; D60 corrección positiva inicial máxima 12 dB; D61 no extrapolar; D62 validación independiente; D63 perfiles por montaje/orientación; D64 corrección espectral primero; D65 revalidar cambios OS/captura; D66 mostrar rango válido.
Rosa 60 s, tres repeticiones, FFT8192/16384 Hann 75% candidato; comparar referencia corregida menos iPad; suavizado crudo, 1/48,1/24,1/12,1/6,1/3. Validar con señales, niveles y sesiones independientes. Residuo objetivo ±3 dB 20–63 Hz, ±2 63–125, ±1,5 125–8000, ±2 8000–16000; 16–20 kHz exploratorio; repetibilidad <=1 dB. Documentar SNR, geometría, banda y metadatos. Archivo pendiente de inspección.
### 00.1.7 — LAB-13 condicionado
D67 A/C/Z; D68 Fast/Slow/Peak/Leq; D69 ventanas simultáneas; D70 validación matemática primero; D71 referencia calibrada compatible; D72 no SPL absoluto sin referencia; D73 ±1,5 dB; D74 percentiles; D75 LCeq-LAeq; D76 referencias FOH configurables; D77 distinguir exposición; D78 cobertura válida; D79 no conformidad IEC.
Fast 125 ms, Slow 1 s, integración energética; ventanas 1/10/30 s,1/5/15/30/60 min y sesión. Objetivos digitales ponderación ±0,1 dB, Leq ±0,05, F/S ±0,2, pico ±0,1, energía larga ±0,1. Transferencia K=Lref-LiPad con ponderación común. Validar rango con referencia, sin elevar exposición deliberadamente; niveles altos solo observación de trabajo normal. 100–103 dBA referencia operativa, no nivel seguro. Huecos no son silencio; informar cobertura. Sin calibrador/sonómetro, SPL absoluto BLOQUEADO.
### 00.1.8 — LAB-07 candidatos
D80 FFT512–32768 (65536 exploratoria); D81 multiresolución; D82 STFT candidata; D83 ventanas; D84 ganancia coherente/ENBW; D85 solapamiento; D86 bandas fraccionales; D87 promedios; D88 pruebas sintéticas; D89 JS/WASM; D90 captura primero; D91 degradación adaptativa; D92 local/offline; D93 distinguir resolución/actualización/estimación.
Comparar Hann, rectangular, Hamming, Blackman, BH, Flat Top, Kaiser, Tukey; overlap 0/50/75/87,5%; bandas por integración energética, no interpolación. Pruebas tonos centrados/off-bin, multitono, impulso, ruido, barrido, silencio; RMS/Parseval <=0,05 dB, frecuencia interpolada <=0,1%, bandas/crest <=0,1 dB. RTA >=30 análisis/s, cero pérdidas detectadas, latencia medida, margen de procesamiento. JS/WASM/Workers/AudioWorklet candidatos, no arquitectura cerrada.
### 00.1.9–10
D94–D126 aprobadas conceptualmente y aplazadas: consultar BACKLOG.md. LAB-08 solo RTA y espectrograma básicos para viabilidad: Canvas2D/WebGL2 candidatos, medir FPS, latencia, memoria y continuidad; objetivo 60 FPS, mínimo 30; P95 frame <=33,33 ms para 30 FPS, latencia gráfica adicional P95 <=100 ms. LAB-14 no se implementa en esta fase.
### 00.1.11 — LAB-09/10
D127 carga/duración progresiva; D128 cuatro horas en primer plano; D129 batería y alimentación externa; D130 métricas observables; D131 captura prioritaria; D132 concierto real; D133 no exigir cuatro horas solo batería.
Carga: reposo 30 min, captura/RMS 30 min, RTA 60 min, RTA/espectrograma 60 min, más integración energética 120 min. Duración 15/30/60/120/240 min y concierto completo. Registrar brillo, alimentación, ambiente, batería manual si necesario, tiempos DSP, FPS, latencia, continuidad, errores y memoria/temperatura solo si observables. Cero bloqueos, reinicios, pérdidas detectadas, interrupciones no registradas o corrupción; >=30 FPS y >=30 análisis/s; sin degradación térmica que comprometa captura ni crecimiento injustificado de memoria observable; exportación correcta.
### 00.1.12 — LAB-11/12
D134 Safari/PWA separados; D135 segundo plano no obligatorio; D136 registrar interrupciones; D137 invalidar intervalos; D138 recuperación automática/manual; D139 Wake Lock y alternativa manual; D140 offline tras instalación; D141 persistencia; D142 exportación offline; D143 cuatro horas offline.
Tres repeticiones de bloqueo/desbloqueo, cambio app/regreso, centro control, notificaciones, orientación, cargador, Bluetooth, permisos, recarga, cierre forzado, modo avión. Detectar 100% eventos observables; recuperación automática <=3 s cuando permitida, manual <=5 s desde acción; cero intervalos inválidos presentados válidos; conservar configuración guardada. Wake Lock con batería/cargador y regreso, alternativa ajuste manual. Offline: instalación inicial HTTPS, arranque cacheado, pérdida/regreso red, modo avión, DSP/exportación, reapertura/reinicio, cuatro horas. Persistencia: escritura/lectura, cierre inesperado, reinicio, falta espacio, actualización, exportación JSON/CSV; almacenamiento local no respaldo garantizado.
### 00.1.13 — Puerta de viabilidad
D144 laboratorio mínimo; D145 cinco entregas; D146 revisar cada una antes de siguiente; D147 viabilidad parcial; D148 SPL no bloquea espectral; D149 aplazar arquitectura DSP/gráficos/ML; D150 Stitch bloqueado; D151 no compras antes de primeras pruebas; D152 evidencia obligatoria; D153 aprobación del usuario antes del producto.
V01 captura LAB01; V02 muestreo LAB02; V03 procesamiento LAB03; V04 linealidad <=1 dB LAB04; V05 saturación en FOH LAB05; V06 banda corregible LAB06; V07 repetibilidad entre sesiones <=1 dB LAB04/06; V08 SPL ±1,5 dB condicionado LAB13; V09 exactitud DSP LAB07; V10 >=30 FPS LAB08; V11 cuatro horas LAB09/10; V12 recuperación LAB11; V13 offline LAB12. Estados PASS/FAIL/INCONCLUSO/BLOQUEADO. No inferir aprobación de evidencia insuficiente. Evaluar alternativa nativa si limitación web, reconsiderar micrófonos internos si física, reducir gráficos si necesario. Entregas LAB-A captura; B integridad; C frecuencia; D DSP/gráficos básicos; E estabilidad/offline.

## Enmienda experimental D154–D163 — comparación de arquitectura

Complementa, no reemplaza, D07–D153 y matriz V01–V13. Los tres prototipos se denominan ARCH-WEB (Safari/PWA, reutiliza LAB-A), ARCH-NATIVE (Swift, AVAudioEngine y AVAudioSession measurement), ARCH-HYBRID (Capacitor, plugin nativo y UI web mínima). No construir tres productos completos. Comprobar primero compatibilidad Mac/Xcode, firma e instalación; registrar coste y limitaciones. Definir y aprobar el protocolo detallado de comparación antes de ejecutar spikes nativos.

Comparar con la misma unidad, montaje, señales, referencia MM 1 independiente, niveles seguros y condiciones reproducibles: configuración de captura, respuesta, ganancia, linealidad, saturación, repetibilidad, continuidad, recuperación, latencia, FPS, recursos, offline e instalación. Aplicar criterios V01–V13 cuando corresponda. Separar duración de ventana, salto, latencia de procesamiento, transporte y render; no imponer 50 ms universal. Mantener cuatro horas en primer plano, sin exigir segundo plano. Registrar diferencias de ruta y fuente; no asumir que modo measurement garantiza transparencia. No provocar exposición elevada ni feedback deliberado.

Perfiles por unidad: fuente/ruta, patrón si accesible, orientación, montaje, OS, muestreo, referencia, fecha, sensibilidad si calibrada, curva, ruido, rango y saturación verificados, incertidumbre por banda cuando cuantificable. No extrapolar ni promediar orientaciones incompatibles. IEC 61672-1 y 61260-1 orientan pruebas digitales aplicables; no implican certificación. C++/WASM candidatos, pruebas automatizadas de señales doradas y comparación entre implementaciones. Documentar decisión final mediante ADR con evidencia, costes y restricciones. Sin referencia absoluta, V08 sigue BLOQUEADO. Ninguna prueba física nueva ejecutada.

## Evidencia 03.2 — motor de medición SPL (2026-12-21)

Sintética, no metrológica. Ponderación A/C: la bilineal del polo doble de 12 194 Hz infraleía 1,2 dB a 10 kHz y 6,5 dB a 16 kHz (48 kHz); sustituida por una sección de segundo orden ajustada en magnitud. Desviación frente al prototipo analógico ≤0,17 dB de 10 Hz a 16 kHz (48 kHz), ≤0,27 dB (44,1 kHz), 0,77 dB a 20 kHz; frente a IEC 61672-1 tabla 3 <0,2 dB hasta 16 kHz. Efecto en ruido rosa +0,23 dB LA, blanco +0,94 dB. Fast/Slow exponenciales: caída 34,7/4,34 dB/s ±0,05. Offset aplicado una vez: dB SPL = dBFS RMS + offset (seno a plena escala = −3,01 dBFS). LZ conserva DC/infrasonidos; A/C los rechazan. Sin certificación IEC 61672. Pendiente físico: comparación con Smaart con calibrador, ganancia WebKit frente a modo measurement nativo.

## Evidencia 03.3 — ajustes tras prueba en show

- Medidor: tamaño de cifra Normal, Grande o Máxima (la máxima oculta barra y límites).
- Feedback: los avisos permanecen 3, 8 (por defecto), 15 o 30 s tras desaparecer el tono, discontinuos y atenuados. Solo presentación: detector, historial y dataset no cambian.
- RTA: curva objetivo gris translúcida, opcional. Es relativa al ruido rosa y se alinea al nivel medido; no indica SPL.
- Verificado con pruebas unitarias y Chromium (señal digital). Pendiente en iPad y en show.

## Evidencia 03.4 — avisos retenidos y lectura al tocar

- Aviso retenido: la X lo cierra sin etiquetar. Si vence a la vista, se guarda como falso positivo con `labelSource: auto-expired`; no reemplaza etiquetas del operador, se puede corregir en Avisos recientes y ocupa como máximo 768 de los 1024 ejemplos. No vence etiquetando si el RTA estuvo oculto o congelado.
- Límite del dato: un feedback real corregido bajando el fader también vence como falso si no se etiqueta antes. Excluir o revisar `auto-expired` antes de usar el conjunto para entrenar.
- Tocar una gráfica de espectro muestra frecuencia y nivel en ese punto durante 5 s.
- Unidades: los espectros son dBFS (pico/bin, /Hz o /banda); el offset SPL solo se aplica a los medidores.
- Verificado en Chromium con micrófono simulado. Pendiente en iPad.

## Evidencia 03.5 — correcciones tras uso en iPad

- Tamaño de cifra: en medidores pequeños "Grande" salía menor que "Normal". Ahora la cifra se ajusta al ancho del panel con el decimal reducido (172 px: 39 → 55 → 67 px en Chromium).
- La lectura de frecuencia existe solo mientras el dedo arrastra por la gráfica.
- Curva objetivo del RTA: posición ±40 dB, banda de rango ±0–12 dB y opción de no seguir el nivel.
- Verificado en Chromium con toque simulado. Pendiente en iPad.

## Evidencia 03.6 — tamaño numérico del SPL

- El tamaño de la cifra es un control de 0 % (normal) a 100 % (máximo que cabe en el panel), sin saltos. Las opciones guardadas Grande y Máxima pasan a 60 % y 100 %.
- Verificado en Chromium. Pendiente en iPad.
