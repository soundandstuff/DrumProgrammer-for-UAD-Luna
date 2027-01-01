export interface RowLayout {
  grouped: boolean;
  flatOrder: string[];
  groupOrder: string[];
  childOrder: Record<string, string[]>;
  collapsed: string[];
}

export function parseRowLayout(raw: unknown): RowLayout {
  const keys = (value: unknown) => Array.isArray(value) && value.every(key => typeof key === 'string');
  if (typeof raw === 'string') {
    try {
      const layout = JSON.parse(raw);
      if (typeof layout?.grouped === 'boolean' && keys(layout.flatOrder) && keys(layout.groupOrder)
          && keys(layout.collapsed) && layout.childOrder && typeof layout.childOrder === 'object'
          && !Array.isArray(layout.childOrder) && Object.values(layout.childOrder).every(keys)) return layout;
    } catch { /* Ignore malformed session data. */ }
  }
  return { grouped: false, flatOrder: [], groupOrder: [], childOrder: {}, collapsed: [] };
}
