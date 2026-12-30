// All five gauges share one atlas and one update. This worker never owns
// the vehicle simulation, terrain sampler, input or playback controls.
import { RoverDisplays } from './displays.js';

const display = new RoverDisplays(new OffscreenCanvas(1024,1024));
self.onmessage = ({ data }) => {
  const { state, station, samples, centre, track, spare, revision } = data;
  const { map } = display;
  if (station) {
    state.radio = {
      muted: station.muted, isAudible: () => station.playing, getTrack: () => station.track,
      getSpectrum: () => station.bars, getDuration: () => station.length, getCurrentTime: () => station.at,
    };
  }
  if (!centre) map.ready = false;
  else if (samples) {
    map.fresh = samples;
    map.drawn = -1;
    while (!display.contours()) {}
    [map.image,map.back] = [map.back,map.image];
    map.step = map.level;
    map.centre = centre;
    map.ready = true;
  }
  display.track = track;
  display.paint(state);
  const image = display.canvas.transferToImageBitmap().data();
  const pixels = spare ?? new Uint8Array(image.byteLength);
  pixels.set(image);
  self.postMessage({ pixels, revision }, [pixels.buffer]);
};
