import { Redirect } from 'expo-router';

/** Expo Router's built-in sitemap is a developer page (and crashed the release build, QA A-03): this replaces it. */
export default function Sitemap() {
  return <Redirect href="/" />;
}
