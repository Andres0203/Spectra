const schema = 'spectra-feedback-dataset-v1';
const limit = 1024;
const automaticLimit = 768;
export const recentNoticeLimit = 32;
const eventIndex = 'candidate-event';

const noticeKey = ({ sessionId, segment, id, time }) => [sessionId, segment, id, time];
export const noticeId = event => JSON.stringify(noticeKey(event));

const storedEvent = example => ({ ...example.candidate,
  segment: example.analysis?.segment, sessionId: example.sessionId });

function insertExample(store, result, example, capacity = limit) {
  const request = store.count();
  request.onsuccess = () => {
    if (request.result >= capacity) return result(false);
    // Keep the spectral crop and provenance without storing PCM or device identifiers.
    const { sessionId, label, labelSource, frequencyHz, binHz, centerBin, firstBin, frames, bins, times, db, analysis, quality, candidate } = example;
    store.add({ sessionId, label, frequencyHz, binHz, centerBin, firstBin, frames, bins, times, db, analysis,
      ...(quality ? { quality } : {}), ...(candidate ? { candidate } : {}),
      ...(labelSource ? { labelSource } : {}) });
    result(true);
  };
}

export class SpectralArchive {
  constructor(indexedDB) { this.indexedDB = indexedDB; }

  open() {
    if (!this.indexedDB) return Promise.reject(new Error('Almacenamiento espectral no disponible.'));
    return this.db ??= new Promise((resolve, reject) => {
      const request = this.indexedDB.open(schema, 2);
      request.onupgradeneeded = ({ oldVersion }) => {
        const store = oldVersion ? request.transaction.objectStore('examples')
          : request.result.createObjectStore('examples', { keyPath: 'key', autoIncrement: true });
        store.createIndex(eventIndex, ['sessionId', 'analysis.segment', 'candidate.id', 'candidate.time']);
      };
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(new Error('Cierra otras pestañas de Spectra para actualizar el archivo.'));
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => { db.close(); this.db = null; };
        resolve(db);
      };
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
    return this.transaction('readwrite', (store, result) => insertExample(store, result, example));
  }

  labelNotice(event, label, spectrum) {
    return this.transaction('readwrite', (store, result) => {
      const request = store.index(eventIndex).openCursor(noticeKey(event), 'prev');
      request.onsuccess = () => {
        const saved = request.result?.value;
        if (saved) {
          // Any label from the operator replaces an automatic one.
          const { labelSource, ...kept } = saved;
          if (saved.label !== label || labelSource) store.put({ ...kept, label });
          result(true);
        } else if (spectrum) insertExample(store, result, { ...spectrum, label });
        else result(null);
      };
    });
  }

  autoLabelNotice(event, spectrum) {
    return this.transaction('readwrite', (store, result) => {
      const request = store.index(eventIndex).openCursor(noticeKey(event), 'prev');
      request.onsuccess = () => {
        if (request.result) result(false);
        else insertExample(store, result, { ...spectrum, label: 'non-feedback', labelSource: 'auto-expired' }, automaticLimit);
      };
    });
  }

  noticeLabel(event) {
    return this.transaction('readonly', (store, result) => {
      const request = store.index(eventIndex).openCursor(noticeKey(event), 'prev');
      request.onsuccess = () => result(request.result?.value.label);
    });
  }

  recentNotices() {
    return this.transaction('readonly', (store, result) => {
      const notices = [];
      const seen = new Set();
      const request = store.openCursor(null, 'prev');
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return result(notices);
        const { candidate, label, labelSource, sessionId, analysis } = cursor.value;
        if (candidate && Number.isFinite(analysis?.segment) && sessionId) {
          const event = storedEvent(cursor.value);
          const id = noticeId(event);
          if (!seen.has(id)) notices.push({ event, label, labelSource });
          seen.add(id);
        }
        if (notices.length === recentNoticeLimit) result(notices);
        else cursor.continue();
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
