import { api } from './api';

/* Residents' cars at the parking gate: the guard taps IN / OUT, the resident sees their own flat's cars. */

export type ParkCar = { id: string; number: string; inside: boolean; since: string | null };
export type ParkFlat = { id: string; code: string; label: string; residents: string[]; cars: ParkCar[] };
export type InsideCar = { id: string; logId: string; number: string; unit: string | null; inAt: string; inGuardName: string };
export type ParkLog = { id: string; number: string; gate: string | null; inAt: string; outAt: string | null };
type Done = { logId: string; vehicleId: string; number: string };

/** capitals and digits only, as the server stores it */
export const tidyPlate = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const plateOk = (p: string) => p.length >= 4 && p.length <= 12 && /\d/.test(p) && /[A-Z]/.test(p);
/** KA01AB1234 → KA 01 AB 1234 */
export const showPlate = (p: string) => p.match(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/)?.slice(1).filter(Boolean).join(' ') ?? p;

/* the guard */
export const findParking = (q: string) => api<ParkFlat[]>('GET', '/v1/gate/parking/find?q=' + encodeURIComponent(q));
export const carsInside = () => api<InsideCar[]>('GET', '/v1/gate/parking/inside');
export const carIn = (car: { vehicleId: string } | { unitId: string; number: string }) => api<Done>('POST', '/v1/gate/parking/in', car);
export const carOut = (vehicleId: string) => api<Done>('POST', '/v1/gate/parking/out', { vehicleId });
export const undoPark = (logId: string, action: 'in' | 'out') => api<{ undone: true }>('POST', '/v1/gate/parking/undo', { logId, action });

/* the resident */
export const myParking = () => api<{ cars: ParkCar[]; log: ParkLog[] }>('GET', '/v1/parking');
