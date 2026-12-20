# Spectra Visual

El build estático se genera en `dist/Spectra/visual/`. Para probar el service worker y el funcionamiento offline, usa el build servido por HTTPS o loopback. La actualización queda en espera hasta cerrar la app o elegir **Actualizar**.

`src/workspace.js` mantiene el layout y el estado versionado, `registry.js` define los módulos y sus ajustes, `storage.js` guarda localmente y `charts.js` renderiza Canvas. `Views.use(provider)` acepta un proveedor síncrono con `sample(now)`. El proveedor entrega un frame inmutable mientras no haya datos nuevos. Los estados son `none`, `demo`, `real` e `invalid`. Los gráficos existentes consumen frecuencias en Hz y niveles de espectro en dBFS, con series opcionales de referencia e historial. Los sonómetros requieren un frame real, calibración válida y un valor `dBSPL` de la métrica y ventana solicitadas. La app incluye proveedores sin señal y Demo. Los ajustes de DSP preparados en el RTA se conservan localmente.

Jost y DM Mono se distribuyen bajo SIL Open Font License 1.1. Las licencias se incluyen en `assets/`.
