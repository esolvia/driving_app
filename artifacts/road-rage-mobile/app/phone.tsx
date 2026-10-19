import { Redirect } from 'expo-router';

/** Legacy route kept for old deep links — the gate screen no longer exists. */
export default function Phone() {
  return <Redirect href="/" />;
}
