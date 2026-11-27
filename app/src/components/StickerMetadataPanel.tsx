import React, { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import StickerKit, { type Sticker } from '../native/NativeStickerKit';
import { metadataError, metadataFrom, metadataReport, prepareMetadata } from '../metadata';
import { colors, fonts } from '../theme';
import { Button } from './Controls';
import { MetadataFields } from './MetadataFields';
import { Body, Label, Title } from './Text';

const size = (bytes: number) => `${(bytes / 1024).toFixed(1).replace('.', ',')} KB (${bytes.toLocaleString('es')} bytes)`;

function Detail({ label, value }: { label: string; value?: string }) {
  if (!value) return null;
  return <View style={styles.detail}><Label>{label}</Label><Body selectable style={styles.value}>{value}</Body></View>;
}

export function StickerMetadataPanel({ sticker, onUpdated, onBusyChange, disabled = false }: {
  sticker: Sticker;
  onUpdated: (sticker: Sticker) => void;
  onBusyChange: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => metadataFrom(sticker));
  const [busy, setBusy] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [notice, setNotice] = useState('');
  const run = async (action: () => Promise<void>) => {
    if (busy || disabled) return;
    setBusy(true);
    onBusyChange(true);
    try { await action(); }
    catch (e) { Alert.alert('No se pudieron guardar o compartir los metadatos', String((e as Error).message)); }
    finally { setBusy(false); onBusyChange(false); }
  };
  const save = () => run(async () => {
    if (metadataError(draft)) return;
    const updated = await StickerKit.updateStickerMetadata(sticker.id, prepareMetadata(draft));
    onUpdated(updated);
    setEditing(false);
    setNotice('Metadatos actualizados. Los próximos envíos incluyen estos cambios.');
  });

  return (
    <View style={styles.panel}>
      <Title size="m">Metadatos</Title>
      {editing ? (
        <>
          <MetadataFields value={draft} onChange={setDraft} disabled={busy || disabled} />
          <Button title={busy ? 'Guardando…' : 'Guardar cambios'} onPress={save} disabled={busy || disabled || !!metadataError(draft)} />
          <Button title="Cancelar" kind="text" onPress={() => setEditing(false)} disabled={busy || disabled} />
        </>
      ) : (
        <>
          <Detail label="Paquete" value={sticker.packName || 'Sin nombre'} />
          <Detail label="Autor" value={sticker.publisher || 'Sin autor'} />
          <Detail label="Emojis" value={sticker.emojis?.join(' ') || 'Sin etiquetas'} />
          <Detail label="Descripción accesible" value={sticker.accessibilityText} />
          <Detail label="Identificador del paquete" value={sticker.packId} />
          <Detail label="Correo del autor" value={sticker.publisherEmail} />
          <Detail label="Sitio del autor" value={sticker.publisherWebsite} />
          <Detail label="Privacidad" value={sticker.privacyPolicyWebsite} />
          <Detail label="Licencia" value={sticker.licenseAgreementWebsite} />
          <Button title="Editar metadatos" disabled={busy || disabled} onPress={() => { setDraft(metadataFrom(sticker)); setNotice(''); setEditing(true); }} />
          <View style={styles.technical}>
            <Title size="m">Ficha técnica</Title>
            <Detail label="Imagen" value={`WebP · 512 × 512 px · ${size(sticker.webpBytes)}`} />
            <Detail label="Animación" value={`${sticker.fps ? `${sticker.fps} fps` : 'Imagen fija'} · calidad ${sticker.quality}`} />
            <Detail label="Sonido" value={`Ogg / Opus · 48 kHz · mono · ${(sticker.audioMs / 1000).toFixed(2).replace('.', ',')} s\n${size(sticker.oggBytes)}`} />
            <Detail label="Creado" value={new Date(sticker.createdAt).toLocaleString('es')} />
            <Detail label="Actualizado" value={new Date(sticker.updatedAt || sticker.createdAt).toLocaleString('es')} />
            <Detail label="Identificador del sticker" value={sticker.id} />
            <Detail label="SHA-256 del audio (base64)" value={sticker.soundSha256} />
          </View>
          <Button title={showJson ? 'Ocultar JSON' : 'Ver JSON completo'} kind="text" onPress={() => setShowJson(!showJson)} />
          {showJson && <Body selectable style={styles.json}>{metadataReport(sticker)}</Body>}
          <Button title="Copiar JSON" disabled={busy || disabled} onPress={() => run(async () => { await StickerKit.copyMetadata(sticker.id); setNotice('JSON copiado al portapapeles.'); })} />
          <Button title="Exportar archivo JSON" disabled={busy || disabled} onPress={() => run(() => StickerKit.shareMetadata(sticker.id))} />
        </>
      )}
      {!!notice && <Body accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Body>}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 24, gap: 16 },
  detail: { gap: 4 },
  value: { fontSize: 14, lineHeight: 20 },
  technical: { padding: 16, borderRadius: 18, backgroundColor: colors.surface, gap: 14 },
  json: { fontFamily: fonts.body, fontSize: 12, lineHeight: 18, padding: 14, backgroundColor: colors.surface, borderRadius: 14 },
  notice: { fontSize: 14, lineHeight: 20, color: colors.muted },
});
