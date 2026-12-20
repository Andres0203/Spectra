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
