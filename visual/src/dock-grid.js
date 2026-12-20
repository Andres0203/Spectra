export const dockColumns = 12;

export function dockSize(module, columns) {
  return { span: Math.min(module.span, columns), rows: module.rows };
}

export function fitsDock(box, layout, columns, ignore = []) {
  if (!Number.isInteger(box.column) || !Number.isInteger(box.row) ||
      box.column < 0 || box.row < 0 || box.row > 2048 || box.column + box.span > columns) return false;
  return [...layout].every(([id, other]) => ignore.includes(id) ||
    box.column + box.span <= other.column || other.column + other.span <= box.column ||
    box.row + box.rows <= other.row || other.row + other.rows <= box.row);
}

function firstFree(size, layout, columns) {
  for (let row = 0; ; row++) {
    for (let column = 0; column <= columns - size.span; column++) {
      const box = { column, row, ...size };
      if (fitsDock(box, layout, columns)) return box;
    }
  }
}

export function dockKey(columns) {
  return columns === dockColumns ? 'dock' : 'narrowDock';
}

export function dockLayout(modules, columns = dockColumns, compact = false) {
  const docked = modules.filter(module => !module.floating);
  const layout = new Map();
  const key = dockKey(columns);
  if (!compact) {
    for (const module of docked) {
      if (!module[key]) continue;
      const box = { ...module[key], ...dockSize(module, columns) };
      if (fitsDock(box, layout, columns)) layout.set(module.id, box);
    }
  }
  for (const module of docked) {
    if (!layout.has(module.id)) layout.set(module.id, firstFree(dockSize(module, columns), layout, columns));
  }
  return layout;
}

export function inDockOrder(a, b) {
  return a.row - b.row || a.column - b.column;
}

export const compactionModes = ['vertical', 'horizontal', 'auto'];

export function compactDock(modules, layout, columns, mode) {
  const ordered = [...layout].sort(([, a], [, b]) => mode === 'horizontal'
    ? a.column - b.column || a.row - b.row : inDockOrder(a, b));
  if (mode === 'auto') {
    const byId = new Map(modules.map(module => [module.id, module]));
    return dockLayout(ordered.map(([id]) => byId.get(id)), columns, true);
  }
  const axis = mode === 'vertical' ? 'row' : 'column';
  const result = new Map(layout);
  for (const [id, box] of ordered) {
    let position = box[axis];
    while (position > 0 && fitsDock({ ...box, [axis]: position - 1 }, result, columns, [id])) position--;
    result.set(id, { ...box, [axis]: position });
  }
  return result;
}

export function validCompactionUndo(record, modules) {
  if (!record || ![1, dockColumns].includes(record.columns) || !Array.isArray(record.placements)) return false;
  const docked = new Map(modules.filter(module => !module.floating).map(module => [module.id, module]));
  if (record.placements.length !== docked.size) return false;
  const layout = new Map();
  for (const item of record.placements) {
    const module = docked.get(item?.id);
    if (!module || layout.has(item.id)) return false;
    const box = { column: item.column, row: item.row, ...dockSize(module, record.columns) };
    if (!fitsDock(box, layout, record.columns)) return false;
    layout.set(item.id, box);
  }
  return true;
}
