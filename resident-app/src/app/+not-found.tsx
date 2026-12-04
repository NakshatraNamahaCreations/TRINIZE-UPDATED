import { Redirect } from 'expo-router';
import { useAuth } from '@/store/auth';

/**
 * Any address the app doesn't have — an old link, a notification for a screen since removed, the moment after
 * signing out — goes to where this person starts, instead of Expo Router's developer "Unmatched Route" page (QA A-03).
 */
export default function NotFound() {
  const { signedIn, role } = useAuth();
  return <Redirect href={!signedIn ? '/login' : role === 'vpm' ? '/manage' : role === 'guard' ? '/post' : '/'} />;
}
