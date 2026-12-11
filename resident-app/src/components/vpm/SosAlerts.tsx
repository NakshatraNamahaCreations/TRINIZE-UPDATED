import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useUI } from '@/components/Overlay';
import { Btn, FadeIn, Icon, Input, Meta, Pill, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { ackIncident, closeIncident, incidents, type Incident } from '@/lib/vpm';
import { C } from '@/theme';
import { ago } from './Kit';

type Row = Incident & { aid: string; society: string };
/** a new SOS shows up on its own while Home is open, without pulling to refresh */
const EVERY_MS = 30_000;

/**
 * The SOS alerts residents and guards have raised in the manager's societies that aren't closed yet — at the top of
 * Home, not only as a notification. The manager says they're on it, or closes it with what happened.
 */
export function SosAlerts({ societies }: { societies: { id: string; name: string }[] }) {
  const { t, tx } = useT();
  const { toast } = useUI();
  const [list, setList] = useState<Row[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const [what, setWhat] = useState('');
  // the societies array is new on every render of Home: key on its contents, so the list reloads only when they change
  const key = JSON.stringify(societies.map(so => [so.id, so.name]));
  const load = useCallback(async () => {
    const mine = (JSON.parse(key) as [string, string][]).map(([id, name]) => ({ id, name }));
    if (!mine.length) { setList([]); return; }
    const all = await Promise.all(mine.map(async so =>
      (await incidents(so.id).catch(() => [] as Incident[])).filter(i => i.status !== 'Resolved').map(i => ({ ...i, aid: so.id, society: so.name }))));
    // not yet answered first, then the newest
    setList(all.flat().sort((a, b) => (a.status === 'Open' ? 0 : 1) - (b.status === 'Open' ? 0 : 1) || Date.parse(b.createdAt) - Date.parse(a.createdAt)));
  }, [key]);
  useFocusEffect(useCallback(() => {
    void load();
    const timer = setInterval(() => void load(), EVERY_MS);
    return () => clearInterval(timer);
  }, [load]));

  const act = async (r: Row, verb: 'ack' | 'close') => {
    setBusy(r.id);
    try {
      if (verb === 'ack') { await ackIncident(r.aid, r.id); toast(t('vpm.sos.acked'), 'checkmark-circle'); }
      else { await closeIncident(r.aid, r.id, what.trim()); setClosing(null); setWhat(''); toast(t('vpm.sos.closed'), 'checkmark-circle'); }
      await load();
    } catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); } finally { setBusy(null); }
  };

  if (!list.length) return null;
  return (
    <FadeIn>
      <View style={s.box}>
        <View style={s.head}>
          <Icon name="alert-circle" size={20} color="#fff" />
          <Txt w={800} style={{ fontSize: 15, color: '#fff', flex: 1 }}>{t(list.length === 1 ? 'vpm.sos.title.one' : 'vpm.sos.title', { n: list.length })}</Txt>
        </View>
        {list.map(r => (
          <View key={r.id} style={s.card}>
            <View style={s.row}>
              <Txt w={800} style={{ fontSize: 15, flex: 1, color: C.bad }} numberOfLines={1}>{t('vpm.sos.kind', { kind: tx('sos.k', r.kind) })}</Txt>
              {r.status === 'Open' ? <Pill tone="bad">{t('vpm.sos.new')}</Pill> : <Pill tone="warn">{t('vpm.sos.responding')}</Pill>}
            </View>
            <Txt w={700} style={{ fontSize: 13.5, marginTop: 4 }} numberOfLines={2}>
              {[r.by, r.unit || r.place, r.society].filter(Boolean).join(' · ')}
            </Txt>
            {!!r.note && <Meta style={{ marginTop: 2 }} numberOfLines={3}>“{r.note}”</Meta>}
            <Meta style={{ marginTop: 4, fontSize: 12 }}>
              {ago(r.createdAt, t)}{r.status === 'Acknowledged' && r.ackByName ? ' · ' + t('vpm.sos.ackBy', { name: r.ackByName }) : ''}
            </Meta>
            {closing === r.id ? (
              <View style={{ marginTop: 10, gap: 8 }}>
                <Input value={what} onChangeText={setWhat} placeholder={t('vpm.sos.whatPh')} multiline maxLength={500} autoFocus />
                <View style={s.row}>
                  <Btn variant="ghost" label={t('common.cancel')} onPress={() => { setClosing(null); setWhat(''); }} style={{ flex: 1 }} />
                  <Btn variant="danger" label={t('vpm.sos.close')} disabled={busy === r.id || what.trim().length < 3} onPress={() => void act(r, 'close')} style={{ flex: 1 }} />
                </View>
              </View>
            ) : (
              <View style={[s.row, { marginTop: 10 }]}>
                {r.status === 'Open' && <Btn icon="hand-left-outline" label={t('vpm.sos.ack')} disabled={busy === r.id} onPress={() => void act(r, 'ack')} style={{ flex: 1 }} />}
                <Btn variant="ghost" label={t('vpm.sos.closeOpen')} disabled={busy === r.id} onPress={() => { setClosing(r.id); setWhat(''); }} style={{ flex: 1 }} />
              </View>
            )}
          </View>
        ))}
      </View>
    </FadeIn>
  );
}

const s = StyleSheet.create({
  box: { marginHorizontal: 16, marginTop: 14, borderRadius: 18, backgroundColor: C.bad, padding: 10, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingTop: 2 },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
