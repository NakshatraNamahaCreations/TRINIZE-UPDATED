import { useMemo } from 'react';
import { useWs } from '../auth/Workspace';
import { across, scopeKey, useData, type In } from './cache';
import { ymd } from './format';
import { siteBoard, tickets, type SiteBoard, type Society } from './vpm';

/** every request in the societies being looked at, each marked with its society */
export function useTickets(socs?: Society[]) {
  const { scope } = useWs();
  const list = socs ?? scope;
  return useData(list.length ? scopeKey('issues', list) : null, () => across(list, 'issues', tickets));
}

/** a society's visit board: the last two weeks (for reports still to send), the next four, and any visit still open */
export const boardOf = async (aid: string) => {
  const from = new Date();
  from.setDate(from.getDate() - 14);
  return [await siteBoard(aid, ymd(from), 42)];
};
export function useBoards(socs?: Society[]) {
  const { scope } = useWs();
  const list = socs ?? scope;
  return useData(list.length ? scopeKey('board', list) : null, () => across(list, 'board', boardOf));
}
/** one society's board, shared with the read across societies */
export const useBoard = (aid: string | undefined) => useData(aid ? `board:${aid}` : null, () => boardOf(aid!));

/** request ref → the visit day it is planned for ("aid:ISS-12" → "2026-11-27") */
export function usePlanned(boards: In<SiteBoard>[] | undefined) {
  return useMemo(() => {
    const m = new Map<string, string>();
    for (const b of boards ?? []) for (const d of b.days) {
      if (d.status === 'Cancelled' || d.checkedOutAt || (d.date < b.today && !d.checkedInAt)) continue;
      for (const it of d.items) if (it.ref && it.status !== 'Done' && it.status !== 'Declined') m.set(`${b.aid}:${it.ref}`, d.date);
    }
    return m;
  }, [boards]);
}
