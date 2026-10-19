import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSubscription } from '@/lib/revenuecat';
import colors from '@/constants/colors';

const c = colors.light;

interface PaywallModalProps {
  visible: boolean;
  onClose: () => void;
  /** Called after a successful purchase so the caller can proceed */
  onSuccess?: () => void;
}

export default function PaywallModal({ visible, onClose, onSuccess }: PaywallModalProps) {
  const { offerings, isSubscribed, purchase, restore, isPurchasing, isRestoring, isLoading } =
    useSubscription();

  const [restoreMsg, setRestoreMsg] = useState('');
  const [purchaseError, setPurchaseError] = useState('');

  const currentOffering = offerings?.current;
  const pkg = currentOffering?.availablePackages.find(
    (availablePackage) => availablePackage.identifier === '$rc_monthly',
  );
  const priceString = pkg?.product?.priceString;

  const handlePurchase = async () => {
    if (!pkg) return;
    setPurchaseError('');
    try {
      const customerInfo = await purchase(pkg);
      if (!customerInfo.entitlements.active?.premium) {
        setPurchaseError('Purchase completed, but premium access is still syncing. Please try Restore purchases.');
        return;
      }
      onSuccess?.();
      onClose();
    } catch (e: any) {
      if (e?.userCancelled) return;
      setPurchaseError(e?.message ?? 'Purchase failed. Please try again.');
    }
  };

  const handleRestore = async () => {
    setRestoreMsg('');
    setPurchaseError('');
    try {
      const customerInfo = await restore();
      if (customerInfo.entitlements.active?.premium) {
        setRestoreMsg('Subscription restored! ✅');
        setTimeout(() => { onSuccess?.(); onClose(); }, 800);
      } else {
        setRestoreMsg('No active subscription found.');
      }
    } catch {
      setRestoreMsg('Restore failed. Please try again.');
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable style={styles.panel} onPress={(e) => e.stopPropagation()}>
          <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={10}>
            <Feather name="x" size={20} color={c.mutedForeground} />
          </Pressable>

          <Text style={styles.emoji}>🔥</Text>
          <Text style={styles.title}>Upgrade to Premium</Text>
          <Text style={styles.subtitle}>
            Unlock all characters, unlimited memory, and more.
          </Text>

          <View style={styles.features}>
            {[
              '🎭 All characters (not just Karen)',
              '🧠 Unlimited trip memory',
              '🌪️ Current events & real-time rage',
              '⭐ Premium badge in Settings',
            ].map((f) => (
              <Text key={f} style={styles.feature}>{f}</Text>
            ))}
          </View>

          {isLoading ? (
            <ActivityIndicator color={c.primary} style={{ marginVertical: 24 }} />
          ) : (
            <Pressable
              style={[styles.subscribeBtn, isPurchasing && { opacity: 0.5 }]}
              onPress={handlePurchase}
              disabled={isPurchasing || !pkg}
            >
              {isPurchasing ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.subscribeBtnText}>
                  {priceString ? `Subscribe — ${priceString}/mo` : 'Monthly plan unavailable'}
                </Text>
              )}
            </Pressable>
          )}

          {!!purchaseError && (
            <Text style={styles.errorText}>{purchaseError}</Text>
          )}

          <Pressable
            style={[styles.restoreBtn, isRestoring && { opacity: 0.5 }]}
            onPress={handleRestore}
            disabled={isRestoring}
          >
            <Text style={styles.restoreBtnText}>
              {isRestoring ? 'Restoring…' : 'Restore purchases'}
            </Text>
          </Pressable>

          {!!restoreMsg && (
            <Text style={[styles.errorText, { color: '#22c55e' }]}>{restoreMsg}</Text>
          )}

          <Text style={styles.legal}>
            Cancel anytime. Subscription managed by Apple or Google.
          </Text>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  panel: {
    backgroundColor: c.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 28,
    paddingTop: 28,
    paddingBottom: 40,
    alignItems: 'center',
  },
  closeBtn: {
    position: 'absolute',
    top: 16,
    right: 20,
  },
  emoji: { fontSize: 40, marginBottom: 8 },
  title: {
    fontFamily: 'Inter_700Bold',
    fontSize: 22,
    color: c.foreground,
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.mutedForeground,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  features: {
    width: '100%',
    marginBottom: 24,
    gap: 8,
  },
  feature: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: c.foreground,
    lineHeight: 22,
  },
  subscribeBtn: {
    width: '100%',
    backgroundColor: c.primary,
    borderRadius: 12,
    paddingVertical: 17,
    alignItems: 'center',
    marginBottom: 12,
  },
  subscribeBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: '#fff',
    letterSpacing: 0.5,
  },
  restoreBtn: {
    paddingVertical: 10,
    marginBottom: 8,
  },
  restoreBtnText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: c.mutedForeground,
    textDecorationLine: 'underline',
  },
  errorText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: '#ef4444',
    textAlign: 'center',
    marginBottom: 8,
  },
  legal: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: '#444',
    textAlign: 'center',
    marginTop: 4,
  },
});
