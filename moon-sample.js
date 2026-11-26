const cream = '#f6e9c7';
const muted = '#a7b8ce';
const green = '#80dfcb';
const gold = '#ffc96c';

function text(ctx, value, x, y, options = {}) {
  ctx.fillStyle = options.color || cream;
  ctx.font = `${options.weight || 600} ${options.size || 26}px "Segoe UI", sans-serif`;
  ctx.textAlign = options.align || 'left';
  ctx.fillText(value, x, y);
}

function disk(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function moon(ctx, x, y, radius, phase) {
  disk(ctx, x, y, radius, '#23344f');
  const paths = {
    new: null,
    full: () => ctx.arc(x, y, radius, 0, Math.PI * 2),
    first: () => ctx.arc(x, y, radius, -Math.PI / 2, Math.PI / 2),
    third: () => ctx.arc(x, y, radius, Math.PI / 2, Math.PI * 1.5),
  };
  if (paths[phase]) {
    ctx.beginPath();
    paths[phase]();
    ctx.closePath();
    ctx.fillStyle = cream;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = '#8494ad';
  ctx.lineWidth = 2;
  ctx.stroke();
}

function line(ctx, fromX, fromY, toX, toY, color, width = 2) {
  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(toX, toY);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function beam(ctx, x, y, end) {
  line(ctx, x, y, end, y, gold, 2);
  line(ctx, end - 12, y - 7, end, y, gold, 2);
  line(ctx, end - 12, y + 7, end, y, gold, 2);
}

function backdrop(ctx, chapter, title, subhead) {
  const gradient = ctx.createLinearGradient(0, 0, 1280, 720);
  gradient.addColorStop(0, '#101d33');
  gradient.addColorStop(1, '#223550');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1280, 720);
  for (let i = 0; i < 55; i++) {
    disk(ctx, 15 + (i * 197) % 1250, 32 + (i * 103) % 650, i % 7 === 0 ? 2 : 1, '#536983');
  }
  text(ctx, chapter, 80, 62, { color: green, size: 20, weight: 750 });
  text(ctx, title, 80, 125, { size: 52, weight: 750 });
  text(ctx, subhead, 80, 167, { color: muted, size: 23 });
  line(ctx, 80, 196, 1200, 196, '#4d627c');
}

function lightDiagram(ctx) {
  backdrop(ctx, '01 / LIGHT', 'One half is lit', 'Sunlight illuminates the Moon from one side.');
  const glow = ctx.createRadialGradient(270, 344, 35, 270, 344, 113);
  glow.addColorStop(0, '#fff0ad');
  glow.addColorStop(0.55, gold);
  glow.addColorStop(1, '#ffc96c00');
  disk(ctx, 270, 344, 113, glow);
  disk(ctx, 270, 344, 58, gold);
  for (const y of [301, 344, 387]) beam(ctx, 364, y, 701);
  moon(ctx, 840, 344, 101, 'third');
  text(ctx, 'Sun', 270, 475, { align: 'center', size: 22 });
  text(ctx, 'Moon', 840, 475, { align: 'center', size: 22 });
}

function orbitDiagram(ctx) {
  backdrop(ctx, '02 / VIEWPOINT', 'Where we look from matters', 'View from above the orbit · schematic, not to scale');
  for (const y of [294, 340, 386]) beam(ctx, 116, y, 323);
  text(ctx, 'Sunlight', 116, 426, { color: gold, size: 22 });
  ctx.beginPath();
  ctx.ellipse(720, 357, 219, 105, 0, 0, Math.PI * 2);
  ctx.setLineDash([7, 9]);
  ctx.strokeStyle = muted;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);
  disk(ctx, 720, 357, 39, '#5ca6e3');
  disk(ctx, 712, 342, 13, '#8ae1bc');
  disk(ctx, 731, 369, 11, '#8ae1bc');
  const positions = [[501, 357], [720, 252], [939, 357], [720, 462]];
  positions.forEach(([x, y]) => moon(ctx, x, y, 26, 'third'));
  text(ctx, 'Earth', 720, 426, { align: 'center', size: 22 });
  text(ctx, 'New Moon position', 483, 420, { align: 'center', color: muted, size: 19 });
  text(ctx, 'Full Moon position', 959, 420, { align: 'center', color: muted, size: 19 });
}

function cycleDiagram(ctx) {
  backdrop(ctx, '03 / THE CYCLE', 'Four landmarks in a lunar month', 'The Moon goes through this cycle about every 29.5 days.');
  const phases = [['new', 'New Moon'], ['first', 'First quarter'], ['full', 'Full Moon'], ['third', 'Third quarter']];
  phases.forEach(([phase, label], index) => {
    const x = 192 + index * 298;
    moon(ctx, x, 337, 70, phase);
    text(ctx, label, x, 454, { align: 'center', size: 23 });
    if (index < phases.length - 1) beam(ctx, x + 95, 337, x + 203);
  });
}

const sequence = [
  {
    title: 'One half is lit',
    text: 'The Moon does not change shape. Outside a lunar eclipse, sunlight lights one half of it. The other half is in darkness.',
    visual: 'In this diagram, sunlight illuminates the left half of the Moon.',
    duration: 10,
    draw: lightDiagram,
  },
  {
    title: 'Where we look from matters',
    text: 'As the Moon orbits Earth, we get a changing view of its lit half. When the Moon is roughly between Earth and the Sun, its bright side faces away from us.',
    visual: 'Sunlight arrives from the left as the Moon orbits Earth.',
    duration: 13,
    draw: orbitDiagram,
  },
  {
    title: 'Four landmarks in a lunar month',
    text: 'We see a new Moon, a first quarter, a full Moon, and a third quarter. The pattern repeats about every twenty-nine and a half days.',
    visual: 'Four key phases shown in sequence.',
    duration: 11,
    draw: cycleDiagram,
  },
];

export function createMoonSample() {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  const scenes = sequence.map(({ draw, ...scene }) => {
    draw(ctx);
    return { ...scene, image: canvas.toDataURL('image/jpeg', 0.89) };
  });
  return { name: 'Moon Phases', style: 'midnight', script: scenes.map((scene) => scene.text).join('\n\n'), scenes };
}
