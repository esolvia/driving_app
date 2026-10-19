import { Redirect } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

// Keep legacy /(auth)/sign-in deep links inside the returning-user OTP flow.
//
// This route intentionally does not call waitForToken: it does not create or
// finalize an auth session. The OTP screen receives a valid API token and
// auth response and persists it through AuthContext before any post-auth
// navigation. This redirect stays entirely inside the auth flow.
export default function SignInRedirect() {
  return (
    <View style={styles.root}>
      <Text style={styles.brand}>Navigator from Hell</Text>
      <Redirect href="/(auth)/sign-up" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0a0a0a',
  },
  brand: {
    color: '#ef4444',
    fontFamily: 'Inter_700Bold',
    fontSize: 28,
    letterSpacing: 0.4,
  },
});
