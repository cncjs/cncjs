/* eslint-disable */
// Regenerates packages/shared/src/machine/__tests__/fixtures/grbl.json by feeding raw Grbl
// lines through the real server-side GrblRunner. Run: npx babel-node scripts/gen-machine-fixtures.js
const fs = require('fs');
const path = require('path');
const GrblRunner = require('../apps/server/src/controllers/Grbl/GrblRunner').default;

const SETTINGS = [
  '$0=10', '$1=25', '$2=0', '$3=0', '$4=0', '$5=0', '$6=0', '$10=1', '$11=0.010', '$12=0.002',
  '$13=0', '$20=0', '$21=0', '$22=1', '$23=0', '$24=25.000', '$25=500.000', '$26=250', '$27=1.000',
  '$30=1000', '$31=0', '$32=0', '$100=250.000', '$101=250.000', '$102=250.000',
  '$110=500.000', '$111=500.000', '$112=500.000', '$120=10.000', '$121=10.000', '$122=10.000',
  '$130=200.000', '$131=200.000', '$132=200.000',
];
const withSetting = (name, value) => SETTINGS.map(l => (l.startsWith(name + '=') ? `${name}=${value}` : l));
const GC = '[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]';

const scenarios = {
  'idle-mm': {
    description: 'Idle, MPos + WCO + FS, metric, default settings',
    lines: ['Grbl 1.1h [\'$\' for help]', ...SETTINGS, GC, '<Idle|MPos:10.000,20.000,-5.000|FS:0,0|WCO:2.000,4.000,-1.000>'],
  },
  'idle-wpos-mode': {
    description: 'Idle, status reports in WPos ($10=0), no WCO field',
    lines: [...withSetting('$10', '0'), GC, '<Idle|WPos:1.000,2.000,3.000|FS:0,0>'],
  },
  'run': {
    description: 'Running with buffer, feed/spindle, overrides, pin state and accessory state',
    lines: [...SETTINGS, '[GC:G1 G55 G18 G21 G91 G94 M3 M8 T2 F800 S12000]', '<Run|MPos:12.500,0.000,-0.500|Bf:12,120|Ln:42|FS:800,12000|Pn:XP|Ov:120,50,110|A:SFM>'],
  },
  'hold': { description: 'Feed hold in progress', lines: [...SETTINGS, GC, '<Hold:0|MPos:1.000,1.000,1.000|FS:0,0>'] },
  'door': { description: 'Door open', lines: [...SETTINGS, GC, '<Door:1|MPos:1.000,1.000,1.000|FS:0,0>'] },
  'jog': { description: 'Jogging', lines: [...SETTINGS, GC, '<Jog|MPos:5.000,0.000,0.000|FS:1000,0>'] },
  'alarm': { description: 'Alarm raised', lines: ['ALARM:1', '<Alarm|MPos:0.000,0.000,0.000|FS:0,0>'] },
  'inches': {
    description: '$13=1: positions are reported in inches',
    lines: [...withSetting('$13', '1'), '[GC:G0 G54 G17 G20 G90 G94 M5 M9 T0 F0 S0]', '<Idle|MPos:1.0000,2.0000,-0.5000|FS:0,0|WCO:0.5000,0.0000,0.0000>'],
  },
  'six-axis': {
    description: 'Six-axis machine position',
    lines: [...SETTINGS, GC, '<Idle|MPos:1.000,2.000,3.000,4.000,5.000,6.000|FS:0,0>'],
  },
};

const snap = (r) => JSON.parse(JSON.stringify({ state: r.state, settings: r.settings }));

const out = {};
for (const [name, def] of Object.entries(scenarios)) {
  const runner = new GrblRunner();
  def.lines.forEach(l => runner.parse(l));
  out[name] = { description: def.description, lines: def.lines, ...snap(runner) };
}

// Server-side WCO caching: Grbl sends WCO only every N reports.
{
  const runner = new GrblRunner();
  const lines = [...SETTINGS, GC,
    '<Idle|MPos:10.000,20.000,-5.000|FS:0,0|WCO:2.000,4.000,-1.000>',
    '<Run|MPos:11.000,21.000,-5.000|FS:100,0>',
    '<Run|MPos:12.000,22.000,-5.000|FS:100,0|Pn:Z>',
    '<Idle|MPos:12.000,22.000,-5.000|FS:0,0>'];
  const emissions = [];
  lines.forEach((l) => {
    runner.parse(l);
    if (l.startsWith('<')) { emissions.push(snap(runner).state); }
  });
  out['wco-caching'] = { description: 'Successive status reports; WCO only present in the first', lines, emissions, settings: snap(runner).settings };
}

const dest = path.resolve(__dirname, '../packages/shared/src/machine/__tests__/fixtures/grbl.json');
fs.writeFileSync(dest, JSON.stringify(out, null, 2) + '\n');
console.log('wrote', dest);
