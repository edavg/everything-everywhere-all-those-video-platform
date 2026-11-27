import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, fonts } from '../theme';

/** Botón neutro (blanco y negro) para acciones que no crean ni envían. */
export function Button({ title, onPress, kind = 'outline', disabled, style, danger, accessibilityLabel, accessibilityHint }: {
  title: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  onPress: () => void;
  kind?: 'outline' | 'text';
  disabled?: boolean;
  danger?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        kind === 'outline' ? styles.outline : styles.text,
        pressed && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
    >
      <Text style={[styles.label, danger && { color: colors.danger }]}>{title}</Text>
    </Pressable>
  );
}

/** Selector de una opción entre varias. */
export function Segmented<T extends string>({ value, options, onChange }: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.segmented} accessibilityRole="radiogroup">
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, selected && styles.segmentOn]}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  outline: {
    height: 52,
    borderRadius: 26,
    borderWidth: 1.5,
    borderColor: colors.text,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  text: { height: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.35 },
  label: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
  segmented: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 14, padding: 4, gap: 4 },
  segment: { flex: 1, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: colors.text },
  segmentText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
  segmentTextOn: { color: '#fff' },
});
