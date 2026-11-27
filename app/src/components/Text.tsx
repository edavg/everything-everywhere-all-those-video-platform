import React from 'react';
import { StyleSheet, Text, type TextProps } from 'react-native';
import { colors, fonts } from '../theme';

/** Títulos en Montserrat. */
export function Title({ style, size = 'l', ...props }: TextProps & { size?: 'xl' | 'l' | 'm' }) {
  return <Text accessibilityRole="header" {...props} style={[styles.title, styles[size], style]} />;
}

/** Texto en Lato. */
export function Body({ style, muted, bold, ...props }: TextProps & { muted?: boolean; bold?: boolean }) {
  return <Text {...props} style={[styles.body, bold && styles.bold, muted && styles.muted, style]} />;
}

/** Etiqueta de sección (Montserrat, mayúsculas chicas). */
export function Label({ style, ...props }: TextProps) {
  return <Text {...props} style={[styles.label, style]} />;
}

const styles = StyleSheet.create({
  title: { fontFamily: fonts.title, color: colors.text, letterSpacing: -0.4 },
  xl: { fontFamily: fonts.display, fontSize: 34, lineHeight: 38, letterSpacing: -1 },
  l: { fontSize: 24, lineHeight: 30 },
  m: { fontSize: 18, lineHeight: 24 },
  body: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23, color: colors.text },
  bold: { fontFamily: fonts.bodyBold },
  muted: { color: colors.muted },
  label: {
    fontFamily: fonts.label,
    fontSize: 12,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    color: colors.muted,
  },
});
