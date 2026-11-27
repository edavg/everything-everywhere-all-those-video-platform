import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { Sticker } from './native/NativeStickerKit';

export type RootStack = {
  Home: undefined;
  Create: undefined;
  Sticker: { sticker: Sticker; fresh?: boolean };
  Pair: undefined;
};

export type ScreenProps<T extends keyof RootStack> = NativeStackScreenProps<RootStack, T>;
