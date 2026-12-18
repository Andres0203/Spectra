# Spectra Lab — protocolo preliminar

Pendiente de aprobación y ejecución. Dispositivo: iPad Pro 12,9 quinta generación. Registrar versión de iPadOS, navegador, modo instalado, orientación y montaje.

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
| LAB-10 | Continuidad | Objetivo de ocho horas en primer plano, registro de discontinuidades |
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
Ninguna prueba ejecutada. Umbrales pendientes de aprobación por bloque. Arquitectura y Stitch pendientes de puerta experimental.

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
