# Spectra Visual

El build estático se genera en `dist/Spectra/visual/`. Para probar el service worker y el funcionamiento offline, usa el build servido por HTTPS o loopback. La actualización queda en espera hasta cerrar la app o elegir **Actualizar**.

`src/workspace.js` mantiene el layout y el estado versionado, `registry.js` define los módulos y sus ajustes, `storage.js` guarda localmente y `charts.js` renderiza Canvas. `Views.use(provider)` acepta un proveedor síncrono con `sample(now)`. El proveedor entrega un frame inmutable mientras no haya datos nuevos. Los estados son `none`, `demo`, `real` e `invalid`. Los gráficos existentes consumen frecuencias en Hz y niveles de espectro en dBFS, con series opcionales de referencia e historial. Los sonómetros requieren un frame real, calibración válida y un valor `dBSPL` de la métrica y ventana solicitadas. La app incluye proveedores sin señal y Demo. Los ajustes de DSP preparados en el RTA se conservan localmente.

Jost y DM Mono se distribuyen bajo SIL Open Font License 1.1. Las licencias se incluyen en `assets/`.

## GitHub Pages

Ejecuta **Deploy Spectra to Pages** desde `main`, usando **Run workflow**. La ejecución toma LAB-A de `feature/lab-a-arch-web` y Visual de `feature/01-1-visual-workspace`, valida ambos y publica un solo artefacto. Para publicar cambios de cualquiera de las apps, usa esa misma ejecución. Usa siempre `publish-pages.yml`. El workflow anterior, `deploy-pages.yml`, queda retirado para que un despliegue de LAB-A no sustituya el sitio completo.

El sitio conserva [LAB-A](https://andres0203.github.io/Spectra/) en la raíz y sirve [Visual](https://andres0203.github.io/Spectra/visual/) en su propio alcance PWA. `/Spectra/revision.json` identifica el commit de LAB-A. `/Spectra/visual/revision.json` identifica los commits de Visual, LAB-A y del workflow. El job final comprueba los archivos publicados por HTTPS contra el artefacto.


En iPadOS, abre la app desde el icono de inicio para usar la vista independiente. La PWA respeta las áreas seguras y puede ocultar su propia cabecera en Live. iPadOS controla la barra de estado y el indicador de inicio. Si un acceso directo anterior conserva el icono en caché, vuelve a añadirlo desde Safari al probar el recurso actualizado.

Los frames de espectro conservan magnitudes originales en dBFS y centros crecientes en Hz. `timeMs` usa el reloj monotónico de presentación. `historyStepMs` y `historyEndMs` describen las filas del historial y su extremo más reciente en ese mismo reloj. El suavizado en octavas y el promedio en potencia afectan únicamente la vista de RTA.
