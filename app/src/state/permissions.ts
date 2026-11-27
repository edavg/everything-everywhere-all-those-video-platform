import { PermissionsAndroid, Platform } from 'react-native';
import StickerKit from '../native/NativeStickerKit';

export async function ensureMicrophone(): Promise<boolean> {
  if (Platform.OS === 'android') {
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    return result === PermissionsAndroid.RESULTS.GRANTED;
  }
  return StickerKit.requestMicrophone();
}
