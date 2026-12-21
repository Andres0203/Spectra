# Spectra Lab Result v0.1.0

`lab-result.schema.json` usa JSON Schema 2020-12. `lab-result.example.json` es un ejemplo sintético ilustrativo. El contrato admite ARCH-WEB, ARCH-NATIVE y ARCH-HYBRID. El software de LAB-A implementa ARCH-WEB.

## Unidades y estados

- Las frecuencias son Hz y las duraciones terminadas en `Seconds` son segundos. `monotonicMs` y `receivedMonotonicMs` son milisegundos relativos a la sesión. Las fechas terminadas en `Utc` son ISO 8601 UTC.
- Los frames son enteros. Los intervalos de frames son semiabiertos `[startFrame, endFrame)`. Los canales son enteros; `inputChannels` cuenta bloques por número de canales observados. `blockSizes` cuenta bloques por tamaño real. Las claves de histogramas JSON son cadenas decimales.
- Un frame contiene un valor individual de muestra por canal. Para niveles se usa el primer canal observado y una muestra por frame. RMS y pico lineales referencian amplitud digital 1. `rmsDbfs` y `peakDbfs` corresponden al RMS y al sample peak de PCM. Son niveles digitales.
- `known`, `unknown`, `unsupported`, `not_applicable`, `invalid` y `silence` expresan disponibilidad o calidad. En campos escalares opcionales, `null` representa un valor desconocido o sin medición; los objetos de inspección usan un estado explícito. En silencio digital los valores lineales son cero y dBFS es `null` (−∞ matemático). Una medición inválida lleva estado `invalid` y valores lineales y logarítmicos nulos.
- `physical` identifica la captura de micrófono declarada por el operador. `simulated` identifica capturas con un dispositivo de prueba o escenarios simulados. `synthetic` identifica las señales conocidas generadas para la prueba digital. El tipo de evidencia de cada prueba es independiente de la fuente de captura.
- `sessionId` identifica la carga de la app. `segmentId` identifica un intento de captura y reinicia los contadores. Un evento de sesión puede tener segmento nulo. `software.commit` es el SHA declarado por el servidor. El estado `dirty` indica que el SHA base no identifica por sí solo la versión servida.

## Validez y límites

Un bloque vacío, no finito, solapado o con amplitud digital de escala plena queda fuera de las métricas válidas. La escala plena invalida conservadoramente el bloque. Ese aviso se refiere al PCM y no determina saturación analógica. Una discontinuidad DSP cierra la ventana vigente y excluye el intervalo detectado. Los resúmenes parciales conservan sus límites y energía correspondientes. `pcmFrames` incluye PCM observado aunque se invalide. `validFrames` cuenta frames aceptados y su cociente con la frecuencia usada da `validDurationSeconds`. Un segmento interrumpido o sin informe final conserva contadores observados, pero su cobertura válida se fija en cero y se invalidan sus resúmenes.

La secuencia cuenta mensajes agregados; `transport` informa saltos, duplicados y el máximo exceso de retraso respecto del menor desfase DSP/recepción observado en el segmento. Ese exceso es relativo y puede incluir diferencias de programación o ejecución entre hilos. No se contabiliza como pérdida DSP. El Worklet registra `currentFrame`, tiempo de contexto y su tasa. El hilo principal registra cuándo recibió el mensaje. Los diagnósticos de Web Audio se encuentran en `platformDiagnostics.webAudio`.

La ventana de niveles se define por aproximadamente 100 ms de frames. La visualización usa hasta 128 pares mínimo/máximo y un tope de 30 Hz; los mensajes se emiten aproximadamente a 10 Hz, según el bloque y la disponibilidad del receptor. Hay un mensaje periódico pendiente de confirmación como máximo, además del cierre. Los resúmenes usan aproximadamente un segundo o un tramo parcial. Los buffers de evidencia del Worklet retienen hasta 256 resúmenes y 256 intervalos entre entregas; `dropped` cuenta lo descartado por falta de capacidad. Por sesión se retienen hasta 128 segmentos, 4096 métricas, 4096 eventos, 2048 intervalos y 1024 resultados. `integrity.truncated` informa descartes por categoría. El JSON no exporta la envolvente visual ni audio crudo.

## CSV

Cada fichero incluye `sessionId`, `architecture` y `segmentId`. Los campos vacíos corresponden a nulos o ausentes. Las estructuras anidadas se codifican como JSON dentro de su celda. Las filas usan CRLF, comillas dobles y duplicación de comillas internas. Los textos que podrían interpretarse como fórmulas reciben un apóstrofo al inicio.

| Tabla | Columnas adicionales |
|---|---|
| Sesión | `schemaVersion`, `protocol`, `software`, `environment`, `captureSource`, `processing`, `timing`, `limitations`, `truncated` |
| Segmentos | `configuration`, `timing`, `integrity`, `platformDiagnostics` |
| Métricas | `startFrame`, `endFrame`, `frames`, `rateHz`, `state`, `rmsLinear`, `peakLinear`, `rmsDbfs`, `peakDbfs` |
| Eventos | `dateUtc`, `monotonicMs`, `type`, `severity`, `details` |
| Intervalos | `startFrame`, `endFrame`, `state`, `reason`, `coversEntireSegment` |
| Pruebas | `dateUtc`, `monotonicMs`, `criterion`, `status`, `evidence`, `details` |

La suite automatizada del repositorio comprueba los grupos obligatorios, las convenciones, los estados y las invariantes de exportación. No implementa un validador completo de JSON Schema. Los identificadores reportados de los dispositivos y las observaciones del operador pueden figurar en los archivos locales.
