import React from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export const palette = {
  green: '#123b35',
  ink: '#203a33',
  muted: '#53675c',
  canvas: '#f4f6f3',
  line: '#dfe7dd',
  brass: '#d6b97c',
  white: '#ffffff',
  warning: '#80581f',
  red: '#9e3e32',
};

// Material 3 baseline metrics, with the native platform typeface. Text and
// TextInput retain React Native's system font scaling; these are not size caps.
export const typography = StyleSheet.create({
  headlineLarge: { fontSize: 32, lineHeight: 40, fontWeight: '500', letterSpacing: 0 },
  headlineMedium: { fontSize: 28, lineHeight: 36, fontWeight: '500', letterSpacing: 0 },
  titleLarge: { fontSize: 22, lineHeight: 28, fontWeight: '500', letterSpacing: 0 },
  titleMedium: { fontSize: 16, lineHeight: 24, fontWeight: '500', letterSpacing: 0.15 },
  bodyLarge: { fontSize: 16, lineHeight: 24, fontWeight: '400', letterSpacing: 0.5 },
  bodyMedium: { fontSize: 14, lineHeight: 20, fontWeight: '400', letterSpacing: 0.25 },
  bodySmall: { fontSize: 12, lineHeight: 16, fontWeight: '400', letterSpacing: 0.4 },
  labelLarge: { fontSize: 14, lineHeight: 20, fontWeight: '500', letterSpacing: 0.1 },
  labelMedium: { fontSize: 12, lineHeight: 16, fontWeight: '500', letterSpacing: 0.5 },
});

export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: palette.canvas },
  content: { padding: 20, paddingBottom: 34, gap: 16 },
  h1: {
    ...typography.headlineLarge,
    color: palette.ink,
    flexShrink: 1,
  },
  h2: {
    ...typography.titleLarge,
    color: palette.ink,
    flexShrink: 1,
  },
  h3: { ...typography.titleMedium, color: palette.ink, flexShrink: 1 },
  body: { ...typography.bodyLarge, color: palette.ink, flexShrink: 1 },
  muted: { ...typography.bodyMedium, color: palette.muted, flexShrink: 1 },
  eyebrow: {
    ...typography.labelMedium,
    color: palette.muted,
    flexShrink: 1,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  between: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stack: { gap: 12 },
  card: {
    backgroundColor: palette.white,
    borderWidth: 1,
    borderColor: palette.line,
    borderRadius: 17,
    padding: 18,
    gap: 13,
  },
  hero: {
    backgroundColor: palette.green,
    borderRadius: 20,
    padding: 22,
    gap: 12,
  },
  white: { color: palette.white },
  heroMuted: { ...typography.bodyMedium, color: '#ccd9cf', flexShrink: 1 },
  smallNumber: {
    ...typography.headlineLarge,
    color: palette.ink,
    flexShrink: 1,
  },
  separator: { height: 1, backgroundColor: palette.line },
  grow: { flex: 1, minWidth: 0 },
  pill: {
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 7,
    backgroundColor: '#edf2eb',
    alignSelf: 'flex-start',
    flexShrink: 1,
    maxWidth: '100%',
  },
  pillText: {
    ...typography.labelMedium,
    color: palette.ink,
    textTransform: 'capitalize',
    flexShrink: 1,
  },
  button: {
    minHeight: 48,
    borderRadius: 10,
    paddingHorizontal: 15,
    paddingVertical: 11,
    backgroundColor: palette.green,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    maxWidth: '100%',
    flexShrink: 1,
  },
  buttonText: {
    ...typography.labelLarge,
    color: palette.white,
    textAlign: 'center',
    flexShrink: 1,
  },
  secondaryButton: {
    backgroundColor: '#edf2eb',
    borderWidth: 1,
    borderColor: palette.line,
  },
  secondaryText: { color: palette.ink },
  disabled: { opacity: 0.45 },
  field: { gap: 6 },
  input: {
    ...typography.bodyLarge,
    minHeight: 48,
    padding: 12,
    borderWidth: 1,
    borderColor: '#c7d4c8',
    borderRadius: 10,
    backgroundColor: palette.white,
    color: palette.ink,
    flexShrink: 1,
  },
  label: { ...typography.labelLarge, color: palette.ink, flexShrink: 1 },
  chip: {
    minHeight: 48,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 22,
    backgroundColor: palette.white,
    borderWidth: 1,
    borderColor: palette.line,
    justifyContent: 'center',
    maxWidth: '100%',
    flexShrink: 1,
  },
  chipActive: { backgroundColor: palette.green, borderColor: palette.green },
  chipText: { ...typography.labelLarge, color: palette.ink, flexShrink: 1 },
  danger: { color: palette.red },
  notice: { backgroundColor: '#f7ecd9', padding: 12, borderRadius: 11 },
  modalHeader: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: palette.line,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 14,
  },
});

export function Button({
  label,
  onPress,
  secondary = false,
  disabled = false,
  busy = false,
}: {
  label: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.button,
        secondary && styles.secondaryButton,
        (disabled || busy) && styles.disabled,
        pressed && { opacity: 0.8 },
      ]}
    >
      {busy && <ActivityIndicator color={secondary ? palette.green : palette.white} size="small" />}
      <Text style={[styles.buttonText, secondary && styles.secondaryText]}>{label}</Text>
    </Pressable>
  );
}
export function Card({ children }: React.PropsWithChildren) {
  return <View style={styles.card}>{children}</View>;
}
export function Badge({ text, warning = false }: { text: string; warning?: boolean }) {
  return (
    <View style={[styles.pill, warning && { backgroundColor: '#fff0d7' }]}>
      <Text style={[styles.pillText, warning && { color: palette.warning }]}>
        {text.replaceAll('_', ' ')}
      </Text>
    </View>
  );
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={palette.muted}
        {...props}
        allowFontScaling
        style={[
          styles.input,
          props.multiline && { minHeight: 110, textAlignVertical: 'top' },
          props.style,
        ]}
      />
    </View>
  );
}
export function Chips<T extends string>({
  values,
  value,
  onChange,
}: {
  values: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.wrap}>
      {values.map((item) => (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: item.value === value }}
          key={item.value}
          onPress={() => onChange(item.value)}
          style={[styles.chip, item.value === value && styles.chipActive]}
        >
          <Text style={[styles.chipText, item.value === value && styles.white]}>{item.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
export function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <Card>
      <Text style={styles.h3}>{title}</Text>
      <Text style={styles.muted}>{detail}</Text>
    </Card>
  );
}
export function Sheet({
  title,
  visible,
  close,
  children,
}: React.PropsWithChildren<{
  title: string;
  visible: boolean;
  close: () => void;
}>) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
    >
      <SafeAreaView style={styles.safe}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalHeader}>
            <Text accessibilityRole="header" style={[styles.h2, styles.grow]}>
              {title}
            </Text>
            <Button label="Close" secondary onPress={close} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
