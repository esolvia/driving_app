/**
 * Cross-platform dialog helpers.
 *
 * React Native's Alert.alert is a NO-OP on react-native-web, so any confirm /
 * alert flow silently does nothing in the browser. These helpers branch on
 * Platform.OS so the same call works on native (Alert) and web (window.alert /
 * window.confirm).
 */
import { Alert, Platform } from 'react-native';

/** Show a simple informational alert with an optional message. */
export function showAlert(title: string, message?: string): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert([title, message].filter(Boolean).join('\n'));
    }
    return;
  }
  Alert.alert(title, message);
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmText: string;
  cancelText: string;
  onConfirm: () => void;
  onCancel?: () => void;
}

export interface PromptOptions {
  title: string;
  message?: string;
  defaultValue?: string;
  onSubmit: (text: string) => void;
  onCancel?: () => void;
}

/**
 * Show a text-input prompt.
 *
 * Web uses window.prompt; iOS uses Alert.prompt. Android's Alert has no
 * prompt variant — callers there should keep using their own TextInput
 * dialog (this helper is a no-op on Android and calls onCancel).
 */
export function showPrompt({ title, message, defaultValue, onSubmit, onCancel }: PromptOptions): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.prompt === 'function') {
      const result = window.prompt([title, message].filter(Boolean).join('\n'), defaultValue ?? '');
      if (result === null) {
        onCancel?.();
      } else {
        onSubmit(result);
      }
    }
    return;
  }
  if (Platform.OS === 'ios') {
    Alert.prompt(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: onCancel },
        { text: 'OK', onPress: (text?: string) => onSubmit(text ?? '') },
      ],
      'plain-text',
      defaultValue,
    );
    return;
  }
  // Android: Alert.prompt does not exist — caller must provide its own dialog.
  onCancel?.();
}

/** Show a confirm dialog with confirm / cancel actions. */
export function showConfirm({
  title,
  message,
  confirmText,
  cancelText,
  onConfirm,
  onCancel,
}: ConfirmOptions): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (window.confirm([title, message].filter(Boolean).join('\n'))) {
        onConfirm();
      } else {
        onCancel?.();
      }
    }
    return;
  }
  Alert.alert(title, message, [
    { text: cancelText, style: 'cancel', onPress: onCancel },
    { text: confirmText, onPress: onConfirm },
  ]);
}
