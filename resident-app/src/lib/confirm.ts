import type { IconName } from '@/components/Icon';

/* Every "are you sure?" in the app goes through here and is drawn by <Dialog /> (components/Dialog.tsx),
   the app's own dialog — never the phone's system alert, which ignores the app's type and colours. */

export type DialogTone = 'danger' | 'primary';
export type DialogAsk = {
  title: string; body: string; ok: string; cancel: string; onOk: () => void;
  /** runs when the person declines: the cancel button, the backdrop or the back gesture */
  onCancel?: () => void;
  /** danger = removing, cancelling, signing out, raising an alarm; primary = going ahead with something */
  tone: DialogTone;
  icon?: IconName;
};

let show: ((ask: DialogAsk) => void) | null = null;
/** <Dialog /> registers itself here when the app starts */
export function bindDialog(fn: ((ask: DialogAsk) => void) | null) { show = fn; }

/** Two-button confirm in the app's own dialog. `onOk` runs only when the person taps the confirm button. */
export function confirm(title: string, body: string, ok: string, cancel: string, onOk: () => void, opts: { tone?: DialogTone; icon?: IconName; onCancel?: () => void } = {}) {
  show?.({ title, body, ok, cancel, onOk, onCancel: opts.onCancel, tone: opts.tone ?? 'danger', icon: opts.icon });
}

/* whether the dialog is up: the floating quick menu steps aside while it is (test report B03) */
let dialogUp = false;
const watchers = new Set<(up: boolean) => void>();
export function setDialogUp(up: boolean) { dialogUp = up; watchers.forEach(w => w(up)); }
export function watchDialog(fn: (up: boolean) => void) { watchers.add(fn); fn(dialogUp); return () => { watchers.delete(fn); }; }
