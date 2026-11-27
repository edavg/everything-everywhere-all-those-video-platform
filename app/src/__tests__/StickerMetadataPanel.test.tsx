import React from 'react';
import { Alert } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StickerMetadataPanel } from '../components/StickerMetadataPanel';
import { MetadataFields } from '../components/MetadataFields';
import { Button } from '../components/Controls';
import { EMPTY_METADATA } from '../metadata';
import StickerKit, { type Sticker } from '../native/NativeStickerKit';

jest.mock('../native/NativeStickerKit', () => ({
  __esModule: true,
  default: { updateStickerMetadata: jest.fn(), copyMetadata: jest.fn(), shareMetadata: jest.fn() },
}));

const sticker: Sticker = {
  ...EMPTY_METADATA, id: 'sticker-1', packId: 'pack-1', packName: 'Original',
  webpUri: 'file:///sticker.webp', previewAudioUri: 'file:///preview.wav',
  webpBytes: 1500, oggBytes: 2000, audioMs: 3000, fps: 15, quality: 80,
  createdAt: 1700000000000, updatedAt: 1700000000000, soundSha256: 'hash', metadataJson: '{}',
};

let renderer: ReactTestRenderer;
let updated: jest.Mock;
let busy: jest.Mock;
const button = (title: string) => renderer.root.findAllByType(Button).find((node) => node.props.title === title)!;

beforeEach(async () => {
  jest.clearAllMocks();
  updated = jest.fn(); busy = jest.fn();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => { renderer = create(<StickerMetadataPanel sticker={sticker} onUpdated={updated} onBusyChange={busy} />); });
});

afterEach(async () => {
  await act(async () => { renderer.unmount(); });
  jest.restoreAllMocks();
});

test('guarda la edición y entrega el sticker actualizado al resto de la pantalla', async () => {
  const result = { ...sticker, packName: 'Nuevo', webpBytes: 1600, updatedAt: 1700000001000 };
  jest.mocked(StickerKit.updateStickerMetadata).mockResolvedValue(result);
  await act(async () => { button('Editar metadatos').props.onPress(); });
  await act(async () => { renderer.root.findByType(MetadataFields).props.onChange({ ...sticker, packName: ' Nuevo ' }); });
  await act(async () => { await button('Guardar cambios').props.onPress(); });
  expect(StickerKit.updateStickerMetadata).toHaveBeenCalledWith('sticker-1', expect.objectContaining({ packName: 'Nuevo', packId: 'pack-1' }));
  expect(updated).toHaveBeenCalledWith(result);
  expect(renderer.root.findAllByType(MetadataFields)).toHaveLength(0);
  expect(busy.mock.calls.map(([value]) => value)).toEqual([true, false]);
});

test('un error conserva el formulario y permite reintentar sin cambiar el sticker', async () => {
  jest.mocked(StickerKit.updateStickerMetadata).mockRejectedValue(new Error('Sin espacio'));
  await act(async () => { button('Editar metadatos').props.onPress(); });
  await act(async () => { await button('Guardar cambios').props.onPress(); });
  expect(updated).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType(MetadataFields)).toHaveLength(1);
  expect(button('Guardar cambios').props.disabled).toBe(false);
  expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), 'Sin espacio');
});

test('cancelar no escribe datos y exportar usa el archivo del sticker actual', async () => {
  await act(async () => { button('Editar metadatos').props.onPress(); });
  await act(async () => { button('Cancelar').props.onPress(); });
  expect(StickerKit.updateStickerMetadata).not.toHaveBeenCalled();
  await act(async () => { await button('Exportar archivo JSON').props.onPress(); });
  expect(StickerKit.shareMetadata).toHaveBeenCalledWith('sticker-1');
});
