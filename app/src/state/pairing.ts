import { useEffect, useSyncExternalStore } from 'react';
import StickerKit from '../native/NativeStickerKit';
import { parsePairing, type Pairing } from '../pairing';

/** Vinculación con WhatsApp Web, guardada en el Keychain / almacenamiento privado del sistema. */
let current: Pairing | null | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

async function load() {
  current = parsePairing(await StickerKit.getPairing());
  emit();
}

export async function savePairing(uri: string): Promise<boolean> {
  const pairing = parsePairing(uri);
  if (!pairing) return false;
  await StickerKit.setPairing(uri);
  current = pairing;
  emit();
  return true;
}

export async function clearPairing() {
  await StickerKit.setPairing('');
  current = null;
  emit();
}

/** undefined mientras carga; null si no hay vinculación. */
export function usePairing(): Pairing | null | undefined {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  useEffect(() => {
    if (current === undefined) load().catch(() => {});
  }, []);
  return value;
}
