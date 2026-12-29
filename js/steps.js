// The guided test steps. Each recorded sample carries a 16-bit marker: step code in the low byte, attempt number
// in the high byte. 0 means "not in a step". A redone step gets a new attempt, so the analysis can use the last one.

export const STEPS = [
  { id: 'A', code: 1, title: 'Hands off', todo: 'hands off 5 s' },
  { id: 'B-left', code: 2, side: 'left', title: 'Left stick: 8 flicks', todo: 'left stick: 8 flicks with a 1 s pause after each' },
  { id: 'B-right', code: 3, side: 'right', title: 'Right stick: 8 flicks', todo: 'right stick: 8 flicks with a 1 s pause after each' },
  { id: 'C-left', code: 4, side: 'left', title: 'Left stick: slow circles', todo: 'left stick: 2 slow circles each way' },
  { id: 'C-right', code: 5, side: 'right', title: 'Right stick: slow circles', todo: 'right stick: 2 slow circles each way' },
  { id: 'D-left', code: 6, side: 'left', title: 'Left stick: edge sweeps', todo: 'left stick: edge sweeps, 10 s or more pushed out' },
  { id: 'D-right', code: 7, side: 'right', title: 'Right stick: edge sweeps', todo: 'right stick: edge sweeps, 10 s or more pushed out' },
  { id: 'E-left', code: 8, side: 'left', title: 'L3: 10 slow clicks', todo: 'L3: 10 slow clicks' },
  { id: 'E-right', code: 9, side: 'right', title: 'R3: 10 slow clicks', todo: 'R3: 10 slow clicks' },
  { id: 'F-buttons', code: 10, title: 'Buttons, 3 times each', todo: 'press every button 3 times' },
  { id: 'F-triggers', code: 11, title: 'L2 and R2, full presses', todo: 'L2 and R2: 3 full presses each' },
  { id: 'F-release', code: 12, title: 'Fingers off the triggers', todo: 'fingers off the triggers for 3 s' },
  { id: 'G', code: 13, title: 'Touchpad', todo: 'touchpad: drag to all 4 edges, one 2-finger touch' },
  // rest: false keeps these out of the rest checks: the controller is shaken, turned and handled.
  { id: 'H', code: 14, rest: false, title: 'Motion sensors', todo: 'turn the controller every way' },
  { id: 'I', code: 15, rest: false, title: 'Vibration', todo: 'feel both vibration motors' },
  { id: 'J', code: 16, rest: false, title: 'Lights', todo: 'watch the lights' },
  { id: 'K', code: 17, rest: false, title: 'Headphone jack', todo: 'headphones in, listen for the tone' },
];
export const OLD_STEPS = 13; // recordings without motion data come from before H to K

export const stepById = id => STEPS.find(s => s.id === id);
export const marker = (code, attempt) => code | (Math.min(attempt, 255) << 8);
export const markerStep = m => STEPS.find(s => s.code === (m & 0xff));
export const markerName = m => { const s = markerStep(m); return s ? `${s.id}#${(m >> 8) + 1}` : ''; };
