import { Blocks, Building2, CalendarClock, Cpu, CreditCard, Handshake, Hourglass, IndianRupee, LayoutDashboard, LifeBuoy, Radar, ShieldCheck, Timer, Users } from 'lucide-react';

/** Sidebar order and badges. `k` is the page key used by go(); Association 360 takes an account id.
    `sec`: shown only to a team member whose role holds that module (data/portal.js can()). */
export const NAV = [
  { grp: 'Run the business' },
  { k: 'command', ic: LayoutDashboard, l: 'Command centre' },
  { k: 'renewals', ic: Hourglass, l: 'Renewals & risk', cnt: 3, hot: true },
  { k: 'collections', ic: IndianRupee, l: 'Collections', cnt: 4 },
  { grp: 'Sales', live: true },
  { k: 'pipeline', ic: Handshake, l: 'Sales pipeline', live: true, sec: 'pipeline' },
  { grp: 'Accounts' },
  { k: 'associations', ic: Building2, l: 'Associations' },
  { k: 'a360', ic: Radar, l: 'Association 360' },
  { k: 'subscriptions', ic: CreditCard, l: 'Subscriptions' },
  { grp: 'Delivery' },
  { k: 'issues', ic: LifeBuoy, l: 'Support issues', cnt: 6 },
  { k: 'complaints-tat', ic: Timer, l: 'Complaints TAT', live: true },
  { k: 'managers', ic: Users, l: 'Property managers' },
  { k: 'visits', ic: CalendarClock, l: 'Visits & planning', live: true },
  { k: 'modules', ic: Blocks, l: 'Modules & plans' },
  { grp: 'Administration', live: true },
  { k: 'team', ic: ShieldCheck, l: 'Team', live: true, sec: 'team' },
  { k: 'aiusage', ic: Cpu, l: 'AI usage', live: true, sec: 'aiusage' },
];

/** page key → route */
export const PATHS = {
  command: '/', renewals: '/renewals', collections: '/collections', associations: '/associations', subscriptions: '/subscriptions',
  issues: '/issues', managers: '/managers', modules: '/modules', team: '/team', aiusage: '/ai-usage', pipeline: '/pipeline',
  'complaints-tat': '/complaints-tat', visits: '/visits',
};
