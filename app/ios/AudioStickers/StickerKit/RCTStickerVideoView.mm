#import "RCTStickerVideoView.h"

#import <AVFoundation/AVFoundation.h>
#import <react/renderer/components/AudioStickersSpec/ComponentDescriptors.h>
#import <react/renderer/components/AudioStickersSpec/EventEmitters.h>
#import <react/renderer/components/AudioStickersSpec/Props.h>
#import <react/renderer/components/AudioStickersSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

static void *LooperStatusContext = &LooperStatusContext;

/// Reproduce en bucle solo el tramo [startMs, startMs + durationMs] con AVPlayerLooper.
/// El video se estira a la vista: JS le da la proporción del archivo y lo recorta su contenedor.
@interface RCTStickerVideoView () <RCTStickerVideoViewViewProtocol>
@end

@implementation RCTStickerVideoView {
  AVQueuePlayer *_player;
  AVPlayerLayer *_playerLayer;
  AVPlayerLooper *_looper;
  NSString *_uri;
  int _startMs;
  int _durationMs;
  BOOL _paused;
  BOOL _muted;
  BOOL _needsReload;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<StickerVideoViewComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const StickerVideoViewProps>();
    _props = defaultProps;
    _player = [AVQueuePlayer new];
    _playerLayer = [AVPlayerLayer playerLayerWithPlayer:_player];
    _playerLayer.videoGravity = AVLayerVideoGravityResize;
    [self.layer addSublayer:_playerLayer];
    _uri = @"";
    _paused = YES;
  }
  return self;
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  _playerLayer.frame = self.bounds;
  [CATransaction commit];
}

- (void)updateProps:(Props::Shared const &)props oldProps:(Props::Shared const &)oldProps
{
  const auto &next = *std::static_pointer_cast<StickerVideoViewProps const>(props);
  NSString *uri = [NSString stringWithUTF8String:next.uri.c_str()] ?: @"";
  if (![uri isEqualToString:_uri] || next.startMs != _startMs || next.durationMs != _durationMs) {
    _uri = uri;
    _startMs = next.startMs;
    _durationMs = next.durationMs;
    _needsReload = YES;
  }
  _paused = next.paused;
  _muted = next.muted;
  [super updateProps:props oldProps:oldProps];
}

- (void)finalizeUpdates:(RNComponentViewUpdateMask)updateMask
{
  [super finalizeUpdates:updateMask];
  if (_needsReload) {
    _needsReload = NO;
    [self reload];
  }
  _player.muted = _muted;
  if (_paused) {
    [_player pause];
    return;
  }
  if (!_muted) {
    // Igual que StickerKit.playAudio: suena aunque el teléfono esté en silencio.
    [[AVAudioSession sharedInstance] setCategory:AVAudioSessionCategoryPlayback error:nil];
    [[AVAudioSession sharedInstance] setActive:YES error:nil];
  }
  [_player play];
}

- (void)reload
{
  [self stopLooping];
  if (_uri.length == 0 || _durationMs <= 0) {
    return;
  }
  NSURL *url = [_uri hasPrefix:@"file://"] ? [NSURL URLWithString:_uri] : [NSURL fileURLWithPath:_uri];
  AVPlayerItem *item = [AVPlayerItem playerItemWithURL:url];
  CMTimeRange range = CMTimeRangeMake(CMTimeMake(_startMs, 1000), CMTimeMake(_durationMs, 1000));
  _looper = [AVPlayerLooper playerLooperWithPlayer:_player templateItem:item timeRange:range];
  [_looper addObserver:self forKeyPath:@"status" options:NSKeyValueObservingOptionNew context:LooperStatusContext];
}

- (void)stopLooping
{
  if (_looper) {
    [_looper removeObserver:self forKeyPath:@"status" context:LooperStatusContext];
    [_looper disableLooping];
    _looper = nil;
  }
  [_player removeAllItems];
}

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change
                       context:(void *)context
{
  if (context != LooperStatusContext) {
    return [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
  }
  AVPlayerLooper *looper = object;
  if (looper.status != AVPlayerLooperStatusFailed) {
    return;
  }
  NSString *message = looper.error.localizedDescription ?: @"No se pudo reproducir el video";
  dispatch_async(dispatch_get_main_queue(), ^{
    if (looper != self->_looper || !self->_eventEmitter) {
      return;
    }
    std::static_pointer_cast<StickerVideoViewEventEmitter const>(self->_eventEmitter)
        ->onPlaybackError(StickerVideoViewEventEmitter::OnPlaybackError{.message = std::string(message.UTF8String)});
  });
}

- (void)prepareForRecycle
{
  [super prepareForRecycle];
  [_player pause];
  [self stopLooping];
  _uri = @"";
  _startMs = 0;
  _durationMs = 0;
  _paused = YES;
  _muted = NO;
}

- (void)dealloc
{
  [self stopLooping];
}

@end
