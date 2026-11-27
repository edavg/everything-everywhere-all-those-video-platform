import type { CodegenTypes, HostComponent, ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';

/**
 * Reproductor nativo del tramo elegido, en bucle: AVPlayerLooper en iOS
 * (`ios/AudioStickers/StickerKit/RCTStickerVideoView.mm`) y MediaPlayer sobre un
 * TextureView en Android (`stickerkit/StickerVideoView.kt`, se recorta con su contenedor).
 * El video se estira al tamaño de la vista: quien la usa le da la proporción del archivo.
 */
export interface NativeProps extends ViewProps {
  /** file:// del video. */
  uri: string;
  startMs: CodegenTypes.Int32;
  durationMs: CodegenTypes.Int32;
  paused?: CodegenTypes.WithDefault<boolean, true>;
  muted?: CodegenTypes.WithDefault<boolean, false>;
  onPlaybackError?: CodegenTypes.DirectEventHandler<Readonly<{ message: string }>>;
}

export default codegenNativeComponent<NativeProps>('StickerVideoView') as HostComponent<NativeProps>;
