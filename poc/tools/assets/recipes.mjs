// Dimensions and positions are in meters. Each input is placed by its base center.
export const palette = {
  white: '#e8edec',
  frame: '#658196',
  dark: '#40596b',
  window: '#254d5b',
  clear: '#9cc7cc',
  mint: '#519e93',
  amber: '#d9ad63',
};

const part = (model, at, scale, yaw = 0, pose) => ({ model, at, scale, yaw, pose });
const box = (name, color, size, at) => ({ shape: 'box', name, color, size, at });
const drum = (name, color, size, at, pitch = 0) => ({ shape: 'drum', name, color, size, at, pitch });

export const recipes = {
  'office-chair': [part('station/chair-armrest', [0, 0, 0], 1.55)],
  receiving: [
    part('station/table-large', [-0.43, 0, 0], [1.38, 2.75, 1.28]),
    box('Upper stock shelf', 'frame', [1.9, 0.10, 0.78], [-0.43, 1.11, -0.18]),
    part('factory/box-small', [-1.02, 1.16, -0.19], 0.73),
    box('FOUP shell', 'white', [0.62, 0.55, 0.57], [-0.33, 1.435, -0.16]),
    box('FOUP door', 'window', [0.46, 0.38, 0.04], [-0.33, 1.44, 0.132]),
    box('FOUP handle', 'frame', [0.23, 0.06, 0.14], [-0.33, 1.74, -0.16]),
    part('station/computer', [0.33, 1.16, -0.10], 0.9),
    part('factory/conveyor-bars-high', [0.94, 0, 0.47], [0.86, 1.45, 0.9]),
    part('factory/box-small', [0.94, 0.61, 0.46], 0.65),
  ],
  aoi: [
    part('factory/conveyor-long-sides', [-0.12, 0, 0], [1.32, 1.55, 1.25]),
    part('factory/scanner-low', [-0.39, 0, 0], [1.75, 1.72, 1.03]),
    box('AOI inspection window', 'window', [0.88, 0.50, 0.07], [-0.39, 1.21, 0.67]),
    box('Camera head', 'dark', [0.27, 0.18, 0.27], [-0.39, 1.15, 0.39]),
    drum('Wafer stage', 'frame', [0.31, 0.08], [0.51, 0.64, 0]),
    drum('Silicon wafer', 'clear', [0.23, 0.035], [0.51, 0.695, 0]),
    part('factory/screen-small', [0.81, 0.55, -0.49], 0.85, Math.PI),
  ],
  equip: [
    box('Robot cell plinth', 'frame', [2.36, 0.20, 1.37], [-0.18, 0.10, -0.11]),
    box('Robot cell deck', 'white', [2.24, 0.09, 1.27], [-0.18, 0.235, -0.11]),
    part('factory/robot-arm-a', [-0.35, 0.28, -0.08], 0.63, -Math.PI / 2, {
      'element-b': 1.08, 'element-d': -1.65, 'element-f': 0.95,
    }),
    box('Rear guard', 'clear', [2.25, 1.21, 0.035], [-0.18, 0.865, -0.77]),
    box('Side guard', 'clear', [0.035, 1.21, 1.28], [-1.31, 0.865, -0.12]),
    box('Rear guard rail', 'frame', [2.32, 0.09, 0.08], [-0.18, 1.51, -0.77]),
    box('Side guard rail', 'frame', [0.08, 0.09, 1.37], [-1.31, 1.51, -0.09]),
    box('Docking pad', 'dark', [0.55, 0.07, 0.48], [-0.34, 0.315, 0.33]),
    part('station/computer', [0.86, 0.29, 0.35], 1.17),
  ],
  'wire-bond': [
    part('factory/machine-window', [-0.31, 0, -0.17], [1.46, 1.55, 1.14]),
    part('factory/screen-panel-flat', [0.83, 0, 0.32], [0.82, 1.23, 0.87], Math.PI),
    box('XY stage', 'frame', [0.84, 0.16, 0.53], [-0.31, 0.80, 0.61]),
    box('Bonding head', 'dark', [0.27, 0.33, 0.25], [-0.31, 1.28, 0.64]),
    drum('Bonding tip', 'amber', [0.047, 0.17], [-0.31, 1.04, 0.68]),
    drum('Wire spool', 'amber', [0.14, 0.10], [0.2, 1.24, 0.72], Math.PI / 2),
  ],
  mold: [
    part('factory/piston-square', [-0.55, 0, -0.14], [1.42, 1.05, 1.25]),
    part('factory/conveyor-bars-high', [0.74, 0, 0.25], [1.24, 1.12, 1.24]),
    box('Press header', 'white', [1.42, 0.28, 1.18], [-0.55, 2.19, -0.14]),
    box('Left press column', 'frame', [0.13, 2.12, 0.13], [-1.22, 1.07, -0.68]),
    box('Right press column', 'frame', [0.13, 2.12, 0.13], [0.12, 1.07, -0.68]),
    box('Upper mold', 'dark', [0.71, 0.22, 0.70], [-0.55, 1.95, -0.14]),
    box('Package strip', 'amber', [0.70, 0.034, 0.37], [0.75, 0.492, 0.25]),
    part('station/computer', [0.84, 0, -0.62], 1.25),
  ],
  'final-test': [
    part('factory/machine-fortified', [-0.43, 0, -0.21], [1.48, 1.53, 1.24], Math.PI),
    part('station/table', [0.48, 0, 0.38], [1.38, 2.01, 1.41]),
    part('station/computer-wide', [0.76, 0.81, 0.07], 0.94),
    box('Test handler head', 'dark', [0.68, 0.26, 0.32], [-0.43, 1.23, 0.81]),
    box('PASS tray', 'mint', [0.36, 0.085, 0.39], [0.26, 0.85, 0.55]),
    box('FAIL tray', 'amber', [0.36, 0.085, 0.39], [0.72, 0.85, 0.55]),
    ...[0.26, 0.72].flatMap(x => [-0.1, 0, 0.1].map(offset =>
      box('Tray slot', 'dark', [0.026, 0.012, 0.30], [x + offset, 0.898, 0.55]))),
  ],
  shipping: [
    part('station/table-large', [-0.62, 0, -0.35], [1.05, 2, 1.12]),
    part('factory/box-large', [-0.62, 0.81, -0.45], 0.81),
    part('factory/conveyor-long-sides', [0.27, 0, 0.49], [1.19, 1.39, 1.1]),
    part('factory/box-small', [-0.34, 0.55, 0.49], 0.76),
    part('factory/box-long', [0.58, 0.55, 0.50], 0.61),
    drum('Reel', 'frame', [0.24, 0.10], [-1.08, 0.92, -0.15], Math.PI / 2),
    drum('Reel hub', 'white', [0.10, 0.13], [-1.08, 0.92, -0.15], Math.PI / 2),
    part('station/wall-door-wide', [0.87, 0, -0.90], [1.17, 2.10, 1.6]),
  ],
  'idle-bay': [
    part('station/table', [-0.28, 0, 0], [1.12, 1.64, 1.05]),
    part('station/computer-wide', [-0.47, 0.66, -0.03], 0.79),
    part('station/chair', [-1.03, 0, 0.20], 1.17, -Math.PI / 2),
    part('station/container-wide', [0.66, 0, -0.13], 0.77),
  ],
  'cleanroom-shell': [
    ...Array.from({ length: 8 }, (_, x) => Array.from({ length: 3 }, (_, z) =>
      part('modular/template-floor', [(x - 3.5) * 3.91, 0, (z - 1) * 3.40], [0.976, 1, 0.848]))).flat(),
    ...Array.from({ length: 7 }, (_, x) =>
      part('modular/template-wall', [(x - 2.53) * 3.91, 0, -4.67], [0.975, 0.55, 0.55])),
    ...Array.from({ length: 8 }, (_, x) =>
      part('space/monorail_trackStraight', [(x - 3.5) * 3.66, 3.16, -4.65], [1, 1, 3.66], Math.PI / 2)),
    ...Array.from({ length: 5 }, (_, x) =>
      part('space/monorail_trackSupport', [(x - 2) * 6.6, 2.30, -4.65], [1.2, 1.8, 1.2])),
    box('OHT hoist carriage', 'frame', [0.96, 0.23, 0.45], [1.7, 3.13, -4.65]),
    box('OHT hoist post', 'dark', [0.15, 0.30, 0.14], [1.7, 2.90, -4.65]),
    box('OHT enclosure', 'white', [0.65, 0.29, 0.42], [1.7, 2.64, -4.65]),
    box('OHT status strip', 'window', [0.44, 0.10, 0.025], [1.7, 2.65, -4.43]),
  ],
};
