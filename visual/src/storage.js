import { fresh, recover } from './workspace.js';

export const storageKey = 'spectra.visual.workspace.v1';

export function load(storage) {
  try {
    return recover(JSON.parse(storage.getItem(storageKey)));
  } catch {
    return fresh();
  }
}

export function save(storage, data) {
  try {
    storage.setItem(storageKey, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
