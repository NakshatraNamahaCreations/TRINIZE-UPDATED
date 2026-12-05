/* Mobile numbers from India and abroad — the same rule as the server (backend/src/lib/phone.ts).
   An Indian number travels and is kept as 10 digits ("9876543210"); any other with its country code and a
   leading + ("+447700900123"). */

export type Country = { cc: string; name: string; flag: string };

/** India first; then where residents' families most often live */
export const COUNTRIES: Country[] = [
  { cc: '91', name: 'India', flag: '🇮🇳' },
  { cc: '971', name: 'United Arab Emirates', flag: '🇦🇪' },
  { cc: '1', name: 'USA / Canada', flag: '🇺🇸' },
  { cc: '44', name: 'United Kingdom', flag: '🇬🇧' },
  { cc: '65', name: 'Singapore', flag: '🇸🇬' },
  { cc: '966', name: 'Saudi Arabia', flag: '🇸🇦' },
  { cc: '974', name: 'Qatar', flag: '🇶🇦' },
  { cc: '965', name: 'Kuwait', flag: '🇰🇼' },
  { cc: '968', name: 'Oman', flag: '🇴🇲' },
  { cc: '973', name: 'Bahrain', flag: '🇧🇭' },
  { cc: '61', name: 'Australia', flag: '🇦🇺' },
  { cc: '64', name: 'New Zealand', flag: '🇳🇿' },
  { cc: '60', name: 'Malaysia', flag: '🇲🇾' },
  { cc: '49', name: 'Germany', flag: '🇩🇪' },
  { cc: '33', name: 'France', flag: '🇫🇷' },
  { cc: '31', name: 'Netherlands', flag: '🇳🇱' },
  { cc: '353', name: 'Ireland', flag: '🇮🇪' },
  { cc: '81', name: 'Japan', flag: '🇯🇵' },
  { cc: '852', name: 'Hong Kong', flag: '🇭🇰' },
  { cc: '94', name: 'Sri Lanka', flag: '🇱🇰' },
  { cc: '977', name: 'Nepal', flag: '🇳🇵' },
  { cc: '880', name: 'Bangladesh', flag: '🇧🇩' },
  { cc: '27', name: 'South Africa', flag: '🇿🇦' },
  { cc: '254', name: 'Kenya', flag: '🇰🇪' },
];
export const INDIA = '91';
export const countryOf = (cc: string) => COUNTRIES.find(c => c.cc === cc) ?? COUNTRIES[0]!;

/** what the person typed, cleaned: digits only; abroad, a leading 0 (the trunk prefix, as in "07700…") is dropped */
export const cleanLocal = (cc: string, typed: string) => {
  const d = typed.replace(/\D/g, '');
  return cc === INDIA ? d.slice(0, 10) : d.replace(/^0+/, '').slice(0, 12);
};
/** is this a mobile number for that country? India: 10 digits from 6–9; elsewhere 6–12 digits */
export const localValid = (cc: string, local: string) => (cc === INDIA ? /^[6-9]\d{9}$/.test(local) : /^[1-9]\d{5,11}$/.test(local));
/** the form the server keeps: "9876543210" or "+447700900123" */
export const toStored = (cc: string, local: string) => (cc === INDIA ? local : '+' + cc + local);

/**
 * the number after the country code, in groups people can read: USA/Canada 3-3-4 ("847 431 9155"), others a lead
 * group then threes ("7700 900 123") — like Indian numbers, which read "98765 43210", never one long run of digits
 * (test report B23: "+1 8474319155" beside "+91 98765 43210")
 */
function grouped(cc: string, n: string) {
  if (n.length <= 6) return n;
  if (cc === '1' && n.length === 10) return `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`;
  const lead = n.length - (n.length >= 9 ? 6 : 3);
  return [n.slice(0, lead), ...(n.slice(lead).match(/\d{1,3}/g) ?? [])].join(' ');
}

/** a stored number for people to read: "+91 98765 43210", "+44 7700 900 123", "+1 847 431 9155" */
export function showPhone(stored: string | null | undefined): string {
  if (!stored) return '';
  if (stored.startsWith('+')) {
    const digits = stored.slice(1);
    // the longest country code that fits ("+1…" must not swallow "+971…")
    const c = [...COUNTRIES].sort((a, b) => b.cc.length - a.cc.length).find(x => digits.startsWith(x.cc));
    if (c?.cc === INDIA) return showPhone(digits.slice(2));
    return c ? `+${c.cc} ${grouped(c.cc, digits.slice(c.cc.length))}` : stored;
  }
  const d = stored.replace(/\D/g, '');
  return `+91 ${d.slice(0, 5)} ${d.slice(5)}`.trim();
}
