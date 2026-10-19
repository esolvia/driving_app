import { Redirect, Stack } from 'expo-router';
import { ActivityIndicator, View, StyleSheet } from 'react-native';
import colors from '@/constants/colors';
import { useRageAuth } from '@/context/AuthContext';

export default function AuthLayout() {
  const { isSignedIn, isLoaded } = useRageAuth();

  if (!isLoaded) {
    return (
      <View style={styles.root}>
        <ActivityIndicator color={colors.light.primary} />
      </View>
    );
  }

  if (isSignedIn) {
    return <Redirect href="/" />;
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="onboard" />
      <Stack.Screen name="mic-permission" />
      <Stack.Screen name="sign-in" />
      <Stack.Screen name="sign-up" />
    </Stack>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0a0a0a',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
