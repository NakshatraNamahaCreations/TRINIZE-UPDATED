import { api } from './api';
import { association } from './live';

/* Residents' cars at the parking gate, from the office: inside now, the log, and fixing or removing a car. */

const A = () => `/v1/admin/${association()}`;

export type Car = { id: string; unitId: string; number: string; unit: string; unitLabel: string; inside: boolean; since: string | null };
export type Inside = { id: string; logId: string; number: string; unit: string | null; inAt: string; inGuardName: string };
export type Removed = { id: string; number: string; unit: string };
export type LogRow = { id: string; number: string; unit: string | null; gate: string | null; inAt: string; inGuardName: string; outAt: string | null; outGuardName: string | null };

export const parking = () => api<{ inside: Inside[]; cars: Car[]; removed: Removed[] }>('GET', `${A()}/parking`);
export const parkingLog = (f: { from?: string; to?: string; q?: string } = {}) => {
  const p = new URLSearchParams(Object.entries(f).filter(([, v]) => !!v) as [string, string][]);
  return api<LogRow[]>('GET', `${A()}/parking/log${p.size ? '?' + p : ''}`);
};
export const saveCar = (id: string, c: { number?: string; unitId?: string; active?: boolean }) => api<{ id: string }>('PUT', `${A()}/vehicles/${id}`, c);

/** KA01AB1234 → KA 01 AB 1234 */
export const showPlate = (p: string) => p.match(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/)?.slice(1).filter(Boolean).join(' ') ?? p;
/** how long a car has been in or out, roughly */
export function stay(from: string, to?: string | null) {
  const m = Math.max(0, Math.round(((to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()) / 60000));
  return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + ' min' : ''}`.trim() : `${Math.floor(m / 1440)} days`;
}
