/** List selection is separate from the map inspector. It holds row keys ("l:<line>", "g:<group>"), and ranges run over the rows as drawn. */
export interface LineSelection { ids: string[]; anchor: string | null }
export const emptyLineSelection = (): LineSelection => ({ ids: [], anchor: null });
export type Modifiers = { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };
export const selectionGesture = (e: Modifiers) => e.ctrlKey || e.metaKey || e.shiftKey;
export function keepLineSelection(s: LineSelection, existing: ReadonlySet<string>): LineSelection {
  const ids = s.ids.filter((id) => existing.has(id));
  const anchor = s.anchor !== null && existing.has(s.anchor) ? s.anchor : null;
  return ids.length === s.ids.length && anchor === s.anchor ? s : { ids, anchor };
}
/** `parent` maps a row key to the key of the group it is directly in. With it, a range that takes a group's row takes the
 * group whole: the members drawn under it are not added on their own, or the group would be taken apart. */
export function selectLine(s: LineSelection, id: string, visible: readonly string[], e: Modifiers, parent?: ReadonlyMap<string, string>): LineSelection {
  const toggle = e.ctrlKey || e.metaKey;
  const a = s.anchor === null ? -1 : visible.indexOf(s.anchor), b = visible.indexOf(id);
  if (e.shiftKey && a >= 0 && b >= 0) {
    const span = visible.slice(Math.min(a, b), Math.max(a, b) + 1), inSpan = new Set(span);
    const inside = (key: string) => {
      const seen = new Set([key]);
      for (let p = parent?.get(key); p && !seen.has(p); p = parent?.get(p)) { if (inSpan.has(p)) return true; seen.add(p); }
      return false;
    };
    const range = parent ? span.filter((key) => !inside(key)) : span;
    return { ids: toggle ? [...new Set([...s.ids, ...range])] : range, anchor: s.anchor };
  }
  return { ids: toggle ? s.ids.includes(id) ? s.ids.filter((v) => v !== id) : [...s.ids, id] : [id], anchor: id };
}
export interface GroupEdit { op: "groupMembers"; lines: number[]; groups: number[]; group: number | "new"; parent: number }
/** What Ctrl/Cmd+G does: one new top-level group with every selected row straight in it, in one edit, or null while fewer
 * than two rows are selected. Only the selected rows leave their old places. A selected group goes in with what was not
 * selected of it, and a line or group selected from inside a selected group comes out of it, to sit beside it. */
export function selectedEdit(s: LineSelection): GroupEdit | null {
  const ids = [...new Set(s.ids)];
  const nums = (p: string) => ids.filter((id) => id.startsWith(p)).map((id) => Number(id.slice(2)));
  return ids.length < 2 ? null : { op: "groupMembers", lines: nums("l:"), groups: nums("g:"), group: "new", parent: 0 };
}
