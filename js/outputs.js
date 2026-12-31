// What the app may make a controller do: shake, light up, play a tone. Nothing here is stored in the controller: it all
// ends with off(), and at the latest when the cable is pulled. Layouts and commands come from dualshock-tools (MIT,
// (c) 2024 the_al). OUTPUTS is the complete list; test/safety.test.js checks every byte.
//
// The adaptive triggers of a DS5 are never touched (flags 0x04 and 0x08 stay 0): force on both at once can kill the board.

const LIGHTS = { red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255] };
export const OUTPUTS = {
  ds4: ['off', 'heavy', 'light', 'red', 'green', 'blue', 'tone'],
  ds5: ['off', 'heavy', 'light', 'red', 'green', 'blue', 'players', 'mute', 'tone'],
};
export const OUTPUT_REPORT = { ds4: 0x05, ds5: 0x02 };
export const DS4_BLUETOOTH_REPORT = 0x11;

// The report for one output, without its id. Everything not named is off.
export function outputBytes(family, name) {
  if (!OUTPUTS[family]?.includes(name)) throw new Error(`Unknown output: ${name}`);
  const [heavy, light] = [name === 'heavy' ? 255 : 0, name === 'light' ? 255 : 0], rgb = LIGHTS[name] ?? (name === 'off' ? [0, 0, 64] : [0, 0, 0]);
  if (family === 'ds4') {
    const d = new Uint8Array(31); d[0] = 0x03; // motors and light bar
    d.set([light, heavy, ...rgb], 3); return d;
  }
  const d = new Uint8Array(47);
  d[0] = name === 'tone' ? 0xb3 : 0x03; // motors; for the tone also headphone volume, speaker volume, audio control
  d[1] = 0xf7;                          // mute light, light bar, player lights, and nothing muted to save power
  d.set([light, heavy], 2);
  if (name === 'tone') d.set([55, 85], 4);
  if (name === 'mute') d[8] = 1;
  if (name === 'players') d[43] = 0x1f;
  d.set(rgb, 44);
  return d;
}

// The fixed load of the battery rundown (DS4): both motors at one strength, and the light bar in one colour.
export const LOAD_COLORS = { white: [255, 255, 255], red: LIGHTS.red, green: LIGHTS.green, blue: LIGHTS.blue };
export function loadBytes({ motors, color }) {
  if (!Number.isInteger(motors) || motors < 0 || motors > 255) throw new Error('The motor strength must be a whole number from 0 to 255.');
  if (!Object.hasOwn(LOAD_COLORS, color)) throw new Error(`The light bar colour must be one of: ${Object.keys(LOAD_COLORS).join(', ')}.`);
  const d = new Uint8Array(31); d[0] = 0x03; d.set([motors, motors, ...LOAD_COLORS[color]], 3); return d;
}

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// The same DS4 output for Bluetooth, without the report id: 2 bytes in front, the 10 bytes that mean something, zeros, and a
// checksum over 0xA2, the report id and all of it. As in the Linux drivers hid-sony and hid-playstation, and in Chromium.
export function ds4Bluetooth(usb) {
  const d = new Uint8Array(77);
  d[0] = 0xc4; // 0x80 this is a HID report, 0x40 it has a checksum, 4: send input every 4 ms, the same as over USB
  d.set(usb.subarray(0, 10), 2);
  new DataView(d.buffer).setUint32(73, crc32([0xa2, DS4_BLUETOOTH_REPORT, ...d.subarray(0, 73)]), true);
  return d;
}

// Report id and bytes, ready to be sent.
export const packed = (family, bus, bytes) => family === 'ds4' && bus === 'Bluetooth' ? [DS4_BLUETOOTH_REPORT, ds4Bluetooth(bytes)] : [OUTPUT_REPORT[family], bytes];

// The DS5 makes its own test tone. Questions of the same kind as in ds5.js, but these start and stop something.
export const TONE = { route: [6, 4, 0, 0, 0, 0, 4, 0, 6], start: [6, 2, 1, 1, 0], stop: [6, 2, 0, 1, 0] };

// A DS4 V2 is a USB sound card (a V1 is not, see hasUsbAudio in analysis.js). Chrome only names sound devices to a page that may use the microphone, so it asks for that;
// the microphone is closed again at once. Returns a function that stops the tone.
// Its errors have a short form for the report.
const problem = (short, text) => Object.assign(new Error(text), { short });
export async function ds4Tone() {
  let mic; try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { throw problem('microphone not allowed', 'Allow the microphone, so that Chrome shows the sound output of the controller. Nothing is recorded.'); }
  mic.getTracks().forEach(t => t.stop());
  const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput' && d.deviceId !== 'default');
  const out = outs.find(d => /wireless controller|dualshock|sony/i.test(d.label));
  if (!out) throw problem('no sound output found', `The computer does not list the controller as a sound output. It lists: ${outs.map(d => d.label || 'one without a name').join(', ') || 'none'}.`);
  const ctx = new AudioContext(), osc = ctx.createOscillator(), gain = ctx.createGain(), dest = ctx.createMediaStreamDestination(), audio = new Audio();
  const stop = () => { audio.pause(); audio.srcObject = null; if (ctx.state !== 'closed') ctx.close(); };
  try {
    osc.frequency.value = 880; gain.gain.value = 0.3; osc.connect(gain).connect(dest);
    await audio.setSinkId(out.deviceId); audio.srcObject = dest.stream;
    await ctx.resume(); osc.start(); await audio.play();
  } catch (e) { stop(); throw problem(`the tone could not be played: ${e.message.slice(0, 60)}`, `No sound on the controller: ${e.message}`); }
  return stop;
}
