#import "RCTStickerKit.h"

// El header generado de Swift declara SceneDelegate, que hereda de esta clase de React.
#import <React_RCTAppDelegate/RCTDefaultReactNativeFactoryDelegate.h>
#import "AudioStickers-Swift.h"

@implementation RCTStickerKit {
  StickerKitImpl *_impl;
}

+ (NSString *)moduleName
{
  return @"StickerKit";
}

- (instancetype)init
{
  if (self = [super init]) {
    _impl = [StickerKitImpl new];
    __weak RCTStickerKit *weakSelf = self;
    _impl.onProgress = ^(NSString *stage, double progress) {
      dispatch_async(dispatch_get_main_queue(), ^{
        [weakSelf emitOnProgress:@{@"stage" : stage, @"progress" : @(progress)}];
      });
    };
  }
  return self;
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeStickerKitSpecJSI>(params);
}

static void (^rejecter(RCTPromiseRejectBlock reject))(NSString *, NSString *)
{
  return ^(NSString *code, NSString *message) {
    reject(code, message, nil);
  };
}

- (void)pickMedia:(NSString *)kind resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl pickMedia:kind resolve:resolve reject:rejecter(reject)];
}

- (void)frameAt:(NSString *)uri timeMs:(double)timeMs resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl frameAt:uri timeMs:timeMs resolve:resolve reject:rejecter(reject)];
}

- (void)requestMicrophone:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl requestMicrophone:^(id granted) {
    resolve(granted);
  }];
}

- (void)startRecording:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl startRecording:resolve reject:rejecter(reject)];
}

- (void)stopRecording:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl stopRecording:resolve reject:rejecter(reject)];
}

- (void)createSticker:(JS::NativeStickerKit::StickerRequest &)request
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  NSMutableArray *emojis = [NSMutableArray new];
  for (NSString *emoji : request.emojis()) { [emojis addObject:emoji]; }
  NSDictionary *dict = @{
    @"sourceUri" : request.sourceUri() ?: @"",
    @"sourceKind" : request.sourceKind() ?: @"",
    @"startMs" : @(request.startMs()),
    @"durationMs" : @(request.durationMs()),
    @"audioUri" : request.audioUri() ?: @"",
    @"audioStartMs" : @(request.audioStartMs()),
    @"audioDurationMs" : @(request.audioDurationMs()),
    @"fit" : request.fit() ?: @"cover",
    @"zoom" : @(request.zoom()),
    @"offsetX" : @(request.offsetX()),
    @"offsetY" : @(request.offsetY()),
    @"packName" : request.packName() ?: @"",
    @"publisher" : request.publisher() ?: @"",
    @"packId" : request.packId() ?: @"",
    @"emojis" : emojis,
    @"accessibilityText" : request.accessibilityText() ?: @"",
    @"publisherEmail" : request.publisherEmail() ?: @"",
    @"publisherWebsite" : request.publisherWebsite() ?: @"",
    @"privacyPolicyWebsite" : request.privacyPolicyWebsite() ?: @"",
    @"licenseAgreementWebsite" : request.licenseAgreementWebsite() ?: @"",
  };
  [_impl createSticker:dict resolve:resolve reject:rejecter(reject)];
}

- (void)updateStickerMetadata:(NSString *)stickerId metadata:(JS::NativeStickerKit::StickerMetadata &)metadata resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  NSMutableArray *emojis = [NSMutableArray new];
  for (NSString *emoji : metadata.emojis()) { [emojis addObject:emoji]; }
  NSDictionary *dict = @{
    @"packId": metadata.packId() ?: @"", @"packName": metadata.packName() ?: @"", @"publisher": metadata.publisher() ?: @"",
    @"emojis": emojis, @"accessibilityText": metadata.accessibilityText() ?: @"", @"publisherEmail": metadata.publisherEmail() ?: @"",
    @"publisherWebsite": metadata.publisherWebsite() ?: @"", @"privacyPolicyWebsite": metadata.privacyPolicyWebsite() ?: @"",
    @"licenseAgreementWebsite": metadata.licenseAgreementWebsite() ?: @"",
  };
  [_impl updateStickerMetadata:stickerId metadata:dict resolve:resolve reject:rejecter(reject)];
}

- (void)copyMetadata:(NSString *)stickerId resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl copyMetadata:stickerId resolve:resolve reject:rejecter(reject)];
}

- (void)shareMetadata:(NSString *)stickerId resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl shareMetadata:stickerId resolve:resolve reject:rejecter(reject)];
}

- (void)getMetadataDefaults:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl getMetadataDefaults:resolve];
}

- (void)setMetadataDefaults:(NSString *)value resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl setMetadataDefaults:value resolve:resolve reject:rejecter(reject)];
}

- (void)listStickers:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl listStickers:resolve];
}

- (void)deleteSticker:(NSString *)stickerId resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl deleteSticker:stickerId resolve:resolve reject:rejecter(reject)];
}

- (void)playAudio:(NSString *)uri
{
  [_impl playAudio:uri];
}

- (void)stopAudio
{
  [_impl stopAudio];
}

- (void)copySticker:(NSString *)stickerId resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl copySticker:stickerId resolve:resolve reject:rejecter(reject)];
}

- (void)openWhatsApp:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl openWhatsApp:resolve];
}

- (void)shareSticker:(NSString *)stickerId resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl shareSticker:stickerId resolve:resolve reject:rejecter(reject)];
}

- (void)scanCode:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl scanCode:resolve reject:rejecter(reject)];
}

- (void)getPairing:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl getPairing:resolve];
}

- (void)setPairing:(NSString *)value resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [_impl setPairing:value resolve:resolve reject:rejecter(reject)];
}

- (void)sendToBrowser:(NSString *)stickerId
             relayUrl:(NSString *)relayUrl
                 room:(NSString *)room
                  key:(NSString *)key
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  [_impl sendToBrowser:stickerId relayUrl:relayUrl room:room key:key resolve:resolve reject:rejecter(reject)];
}

@end
