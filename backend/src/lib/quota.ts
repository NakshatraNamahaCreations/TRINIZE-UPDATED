import { sql } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { DB } from '../db/client.js';
import { HttpError } from './http.js';

/* Each person's AI allowance: a few messages a minute (stops rapid-fire sending) and a daily cap (keeps the
   OpenAI bill bounded) that resets at midnight India time. Counted per signed-in person — not per network
   address, so neighbours on the society Wi-Fi or a mobile network that shares one address don't use up each
   other's allowance.
   The daily count is kept in the database (ai_allowance), so a restart or a second API server doesn't hand
   everyone a fresh allowance. The per-minute window is kept in memory: it only spans 60 seconds.
   0 turns a limit off. */

export type Bucket = 'chat' | 'rewrite' | 'staff';
type Allowance = { perMinute: number; perDay: number };

/** 429 that says how long to wait; the error handler turns `retryAfter` into a Retry-After header */
export class AiLimitError extends HttpError {
  constructor(message: string, public retryAfter: number, public scope: 'minute' | 'day') {
    super(429, 'ai_limit', message);
  }
}

const IST = 5.5 * 3600_000;
/** the India-time calendar day, e.g. "2026-11-24" */
const dayOf = (now: number) => new Date(now + IST).toISOString().slice(0, 10);
/** seconds until the next midnight in India */
const toMidnight = (now: number) => Math.ceil((86_400_000 - ((now + IST) % 86_400_000)) / 1000);

const WORDS: Record<Bucket, { things: string }> = {
  chat: { things: 'messages to the assistant' },
  rewrite: { things: 'rewrites' },
  staff: { things: 'assistant requests' },
};

const OFF: Allowance = { perMinute: 0, perDay: 0 };

export class AiQuota {
  private recent = new Map<string, number[]>();
  constructor(private limits: Record<Bucket, Allowance>, private db?: Pick<DB, 'execute'>) {}

  static from(c: Config, db?: Pick<DB, 'execute'>) {
    // tests send many messages from one person on purpose; a test of the limits passes its own AiQuota
    if (c.NODE_ENV === 'test') return new AiQuota({ chat: OFF, rewrite: OFF, staff: OFF });
    return new AiQuota({
      chat: { perMinute: c.AI_CHAT_PER_MINUTE, perDay: c.AI_CHAT_PER_DAY },
      rewrite: { perMinute: c.AI_REWRITE_PER_MINUTE, perDay: c.AI_REWRITE_PER_DAY },
      staff: { perMinute: c.AI_STAFF_PER_MINUTE, perDay: c.AI_STAFF_PER_DAY },
    }, db);
  }

  /** count one use, or throw AiLimitError when this person has used up their allowance */
  async take(bucket: Bucket, userId: string, now = Date.now()) {
    const lim = this.limits[bucket];
    const key = bucket + ':' + userId;
    const times = (this.recent.get(key) ?? []).filter(t => now - t < 60_000);
    const w = WORDS[bucket];
    // the minute first: a refused burst never touches the database
    if (lim.perMinute > 0 && times.length >= lim.perMinute) {
      const wait = Math.max(1, Math.ceil((60_000 - (now - times[0]!)) / 1000));
      throw new AiLimitError(`That’s a lot of ${w.things} in a short time — please wait ${wait} second${wait === 1 ? '' : 's'} and try again.`, wait, 'minute');
    }
    if (lim.perDay > 0 && this.db && !(await this.countToday(bucket, userId, dayOf(now), lim.perDay))) {
      const extra = bucket === 'chat' ? ' You can still report an issue, or contact the society office for anything urgent.' : '';
      throw new AiLimitError(`You’ve reached today’s limit of ${lim.perDay} ${w.things}. It resets at midnight.${extra}`, toMidnight(now), 'day');
    }
    times.push(now);
    this.recent.set(key, times);
    if (this.recent.size > 5_000) for (const [k, v] of this.recent) if (!v.some(t => now - t < 60_000)) this.recent.delete(k);
  }

  /** add one to today's count unless it is already at the cap — in one statement, so two requests at once can't both slip past */
  private async countToday(bucket: Bucket, userId: string, day: string, perDay: number): Promise<boolean> {
    try {
      const res = await this.db!.execute(sql`
        insert into ai_allowance (user_id, bucket, day, count) values (${userId}, ${bucket}, ${day}, 1)
        on conflict (user_id, bucket, day) do update set count = ai_allowance.count + 1 where ai_allowance.count < ${perDay}
        returning count`);
      return ((res as unknown as { rows: unknown[] }).rows ?? []).length > 0;
    } catch (e) {
      // the database is unreachable: let the request through rather than block everyone; the minute limit still holds
      console.error('[quota] could not read the daily allowance', e);
      return true;
    }
  }
}
