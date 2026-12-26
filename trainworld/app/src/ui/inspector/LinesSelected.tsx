// Two rows or more chosen in the Lines tab (Ctrl/Cmd-click, Shift-click: `ui/lineSelection.ts`) take the inspector's place:
// which rows they are, and their figures added up as a group's are (`GroupFigures`), so what Ctrl/Cmd+G would group is
// there to read and not only tinted. A row is a line or a line group; a group's lines count whole, each line once.

import { untracked } from "@preact/signals";
import { useMemo } from "preact/hooks";
import { lineSeconds } from "../../game/clock";
import { groupName, lineGroups } from "../../game/lineGroups";
import { listWorld } from "../../game/listScope";
import { panelFields } from "../../game/pending";
import { PERIODS, periodAt } from "../../game/periods";
import { today } from "../../game/today";
import type { LineInput } from "../../game/types";
import { t } from "../../i18n";
import { GroupPill } from "../GroupPill";
import { figuresOf, GroupFigures } from "../LinesTab";
import { Chip } from "../widgets";

/** Rows named in the list; the figures below cover them all. */
const NAMED = 8;

/** The rows the keys name and the lines in them. Not rebuilt on each tick of `today`: the groups and the id table
 * cover every line, and only an edit to the lines (or one waiting to show) changes what the keys name. */
function chosenRows(lines: readonly LineInput[], keys: readonly string[]) {
  const groups = lineGroups(lines), byId = new Map(lines.map((l) => [l.id, l]));
  const rows: { key: string; ls: readonly LineInput[]; g: number; name: string }[] = [];
  const chosen = new Map<string, LineInput>();
  for (const key of keys) {
    const g = key.startsWith("g:") ? Number(key.slice(2)) : 0;
    const ls = g ? groups.get(g) ?? [] : [byId.get(key.slice(2))].filter((l): l is LineInput => !!l);
    if (!ls.length) continue;
    rows.push({ key, ls, g, name: g ? groupName(ls, g) : ls[0].name });
    for (const l of ls) chosen.set(l.id, l);
  }
  return { rows, all: [...chosen.values()] };
}

export function LinesSelected({ keys }: { keys: readonly string[] }) {
  const w = listWorld.value, tod = today.value, pending = panelFields.value;
  const picked = useMemo(() => (w ? chosenRows(w.save.lines, keys) : null), [w?.save.lines, keys, pending]);
  if (!w || !picked || picked.rows.length < 2) return null;
  const { rows, all } = picked, figures = new Map<string, ReturnType<typeof figuresOf>>();
  const figure = (l: LineInput) => {
    let f = figures.get(l.id);
    if (!f) figures.set(l.id, f = untracked(() => figuresOf(l, w.lineStats[l.id], tod.get(l.id))));
    return f;
  };
  const period = PERIODS[periodAt(lineSeconds(w.lineStats[all[0].id]))]?.name ?? "";
  return (
    <div class="lines-selected">
      <h3 class="h">{t("linesTab.selectedTitle", { count: rows.length })}</h3>
      {all.length !== rows.length && <p class="muted">{t("linesTab.selectedLines", { count: all.length })}</p>}
      <ul class="selected-rows">
        {rows.slice(0, NAMED).map((r) => (
          <li key={r.key}>
            {r.g ? <GroupPill ls={r.ls} g={r.g} /> : <Chip line={r.ls[0]} plain />}
            <span class="grow">{r.name}</span>
          </li>
        ))}
      </ul>
      {rows.length > NAMED && <p class="muted">{t("linesTab.selectedMore", { count: rows.length - NAMED })}</p>}
      <div class="selected-figs head">
        <span class="val w-riders">{t("linesTab.colRiders")}</span>
        <span class="val w-linemoney">{t("linesTab.colMoney")}</span>
        <span class="val w-trains">{t("linesTab.colTrains")}</span>
      </div>
      <div class="selected-figs"><GroupFigures ls={all} w={w} figure={figure} period={period} col={() => true} /></div>
      <p class="muted">{t("linesTab.selectedHint")}</p>
    </div>
  );
}
