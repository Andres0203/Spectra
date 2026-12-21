const schema = 'spectra-feedback-dataset-v1';
const limit = 1024;

export class SpectralArchive {
  constructor(indexedDB) { this.indexedDB = indexedDB; }

  open() {
    if (!this.indexedDB) return Promise.reject(new Error('Almacenamiento espectral no disponible.'));
    return this.db ??= new Promise((resolve, reject) => {
      const request = this.indexedDB.open(schema, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('examples', { keyPath: 'key', autoIncrement: true });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    }).catch(error => {
      this.db = null;
      throw error;
    });
  }

  async transaction(mode, action) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('examples', mode);
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Operación de archivo cancelada.'));
      action(transaction.objectStore('examples'), value => { result = value; });
    });
  }

  add(example) {
    return this.transaction('readwrite', (store, result) => {
      const request = store.count();
      request.onsuccess = () => {
        if (request.result >= limit) return result(false);
        // Persist only the labelled spectral example, with no PCM or input-device identifier.
        const { sessionId, label, frequencyHz, binHz, centerBin, firstBin, frames, bins, times, db, analysis, quality, candidate } = example;
        store.add({ sessionId, label, frequencyHz, binHz, centerBin, firstBin, frames, bins, times, db, analysis,
          ...(quality ? { quality } : {}), ...(candidate ? { candidate } : {}) });
        result(true);
      };
    });
  }

  count() {
    return this.transaction('readonly', (store, result) => {
      const request = store.count();
      request.onsuccess = () => result(request.result);
    });
  }

  export() {
    return this.transaction('readonly', (store, result) => {
      const request = store.getAll();
      request.onsuccess = () => result(JSON.stringify({ schema, units: 'dBFS peak bin amplitude',
        examples: request.result.map(({ key, ...example }) => ({ id: key, ...example })),
      }));
    });
  }

  clear() { return this.transaction('readwrite', store => store.clear()); }
}
