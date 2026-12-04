/* Foodle — 2.5D isometric kopitiam diorama.
 *
 * Dependency free browser ES module. three.js comes from the local esbuild
 * bundle at ./cafe-vendor.js (no bare specifiers, no network requests).
 *
 * Public API: mountCafe(container) -> { destroy() } | null
 */

import {
  Scene,
  OrthographicCamera,
  WebGLRenderer,
  Group,
  Mesh,
  BoxGeometry,
  CylinderGeometry,
  SphereGeometry,
  PlaneGeometry,
  MeshStandardMaterial,
  MeshBasicMaterial,
  HemisphereLight,
  DirectionalLight,
  PointLight,
  Vector3,
  Quaternion,
  Color,
  Box3,
  MathUtils,
  DoubleSide,
  PCFSoftShadowMap,
  PCFShadowMap,
  REVISION,
  ACESFilmicToneMapping,
} from './cafe-vendor.js';

// PCFSoftShadowMap was removed in r187 (it warns and downgrades to PCF), so
// request it only on versions that still implement it. Keeps the console clean.
const SOFT_SHADOW_TYPE = Number(REVISION) >= 187 ? PCFShadowMap : PCFSoftShadowMap;

const PALETTE = {
  paper: '#f7f5f2',
  red: '#9c3b2f',
  rust: '#c0613f',
  amber: '#e0a15b',
  green: '#7c8f6a',
  greenDark: '#5f7352',
  wood: '#b08050',
  woodLight: '#c79a6b',
  woodDark: '#8a6136',
  tile: '#efe6d8',
  tileAlt: '#ddcdb6',
  grout: '#b7a08a',
  cream: '#f6efe4',
  ink: '#4a3f36',
  steel: '#c9c1b6',
  coffee: '#4a2e20',
  soil: '#4a3a2c',
  chalk: '#faf6ef',
};

const SPIN_PERIOD = 90; // seconds per revolution
const MAX_PIXEL_RATIO = 2;
const MOUNTED = new WeakMap();

/* ---------------------------------------------------------------- helpers */

function makePalette(materials) {
  function mat(color, opts) {
    const options = opts || {};
    const key = color + '|' + JSON.stringify(options);
    const cached = materials.get(key);
    if (cached) return cached;
    const material = new MeshStandardMaterial(
      Object.assign({ color: new Color(color), roughness: 0.94, metalness: 0 }, options)
    );
    materials.set(key, material);
    return material;
  }

  function add(parent, geometry, material, x, y, z, opts) {
    const o = opts || {};
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x || 0, y || 0, z || 0);
    if (o.rx) mesh.rotation.x = o.rx;
    if (o.ry) mesh.rotation.y = o.ry;
    if (o.rz) mesh.rotation.z = o.rz;
    if (o.sx || o.sy || o.sz) mesh.scale.set(o.sx || 1, o.sy || 1, o.sz || 1);
    mesh.castShadow = o.cast !== false;
    mesh.receiveShadow = o.receive !== false;
    parent.add(mesh);
    return mesh;
  }

  function box(parent, w, h, d, color, x, y, z, opts) {
    return add(parent, new BoxGeometry(w, h, d), mat(color, opts && opts.mat), x, y, z, opts);
  }

  function cyl(parent, rTop, rBottom, h, seg, color, x, y, z, opts) {
    return add(
      parent,
      new CylinderGeometry(rTop, rBottom, h, seg || 24),
      mat(color, opts && opts.mat),
      x,
      y,
      z,
      opts
    );
  }

  function ball(parent, r, color, x, y, z, opts) {
    return add(
      parent,
      new SphereGeometry(r, opts && opts.seg ? opts.seg : 18, opts && opts.seg ? opts.seg : 14),
      mat(color, opts && opts.mat),
      x,
      y,
      z,
      opts
    );
  }

  function plane(parent, w, h, color, x, y, z, opts) {
    return add(parent, new PlaneGeometry(w, h), mat(color, opts && opts.mat), x, y, z, opts);
  }

  return { mat, add, box, cyl, ball, plane };
}

/* ------------------------------------------------------------------ build */

function buildScene() {
  const materials = new Map();
  const P = makePalette(materials);
  const group = new Group();
  const world = new Group(); // static content
  group.add(world);

  /* --- plinth ------------------------------------------------------- */
  // wood rim top sits fractionally below the tile tops so the tiled floor
  // stays visible and the diorama reads as a slab on a plinth
  P.box(world, 13.6, 0.62, 13.6, PALETTE.woodDark, 0, -0.72, 0, { cast: false });
  P.box(world, 12.95, 0.5, 12.95, PALETTE.wood, 0, -0.16, 0);
  // grout bed, below the tile tops, so the joints read as darker lines
  P.box(world, 12.2, 0.2, 12.2, PALETTE.grout, 0, -0.01, 0, { cast: false });

  /* --- tiled floor -------------------------------------------------- */
  const tile = 1.3;
  const pitch = 1.5;
  const half = 4;
  for (let ix = 0; ix < half * 2; ix++) {
    for (let iz = 0; iz < half * 2; iz++) {
      const shade = (ix + iz) % 2 === 0 ? PALETTE.tile : PALETTE.tileAlt;
      P.box(
        world,
        tile,
        0.12,
        tile,
        shade,
        (ix - (half - 0.5)) * pitch,
        0.05,
        (iz - (half - 0.5)) * pitch,
        { cast: false }
      );
    }
  }

  /* --- service counter ---------------------------------------------- */
  // body
  const CZ = -4.16; // counter centre, in front of the back bar
  P.box(world, 4.5, 1.0, 1.0, PALETTE.cream, -3.0, 0.55, CZ);
  // cabinet doors / panels
  for (let i = 0; i < 3; i++) {
    P.box(world, 1.24, 0.62, 0.05, PALETTE.paper, -4.28 + i * 1.35, 0.5, CZ + 0.5, { cast: false });
    P.box(world, 0.1, 0.1, 0.06, PALETTE.wood, -3.7 + i * 1.35, 0.62, CZ + 0.54, { cast: false });
  }
  // timber kick + worktop slab
  P.box(world, 4.5, 0.16, 1.02, PALETTE.woodDark, -3.0, 0.09, CZ, { cast: false });
  P.box(world, 4.86, 0.13, 1.34, PALETTE.wood, -3.0, 1.11, CZ);
  P.box(world, 4.86, 0.03, 0.06, PALETTE.amber, -3.0, 1.19, CZ + 0.64, { cast: false });

  /* --- espresso machine --------------------------------------------- */
  const machine = new Group();
  machine.position.set(-4.35, 1.18, CZ - 0.05);
  world.add(machine);
  // drip tray reaching forward, so the cups have somewhere to stand
  P.box(machine, 1.62, 0.06, 0.5, PALETTE.steel, 0, 0.03, 0.36, {
    mat: { metalness: 0.5, roughness: 0.4 },
  });
  // main body, set back, with a chrome crown and an amber badge
  P.box(machine, 1.5, 0.62, 0.6, PALETTE.red, 0, 0.37, -0.02);
  P.box(machine, 1.56, 0.09, 0.66, PALETTE.steel, 0, 0.72, -0.02, {
    mat: { metalness: 0.6, roughness: 0.3 },
  });
  P.box(machine, 1.04, 0.07, 0.04, PALETTE.amber, 0, 0.52, 0.29, { cast: false });
  P.box(machine, 0.34, 0.16, 0.03, PALETTE.chalk, 0, 0.36, 0.29, { cast: false });
  // two group heads on the front face, each with a portafilter spout and a cup
  [-0.34, 0.34].forEach(function (dx) {
    P.cyl(machine, 0.1, 0.1, 0.14, 16, PALETTE.steel, dx, 0.24, 0.33, {
      rx: Math.PI / 2,
      mat: { metalness: 0.65, roughness: 0.28 },
    });
    P.box(machine, 0.07, 0.05, 0.2, PALETTE.ink, dx, 0.19, 0.42, { cast: false });
    P.cyl(machine, 0.1, 0.075, 0.13, 16, PALETTE.chalk, dx, 0.1, 0.45);
    P.cyl(machine, 0.085, 0.085, 0.01, 16, PALETTE.coffee, dx, 0.165, 0.45, { cast: false });
  });
  // steam wand on the right, and a cup of milk on the tray
  P.cyl(machine, 0.035, 0.035, 0.34, 10, PALETTE.steel, 0.72, 0.32, 0.22, {
    mat: { metalness: 0.7, roughness: 0.25 },
  });
  P.cyl(machine, 0.08, 0.08, 0.02, 12, PALETTE.ink, 0.72, 0.5, 0.22, { cast: false });
  P.cyl(machine, 0.12, 0.1, 0.16, 16, PALETTE.chalk, -0.62, 0.12, 0.42);

  /* --- pastry display case ------------------------------------------ */
  const display = new Group();
  display.position.set(-1.55, 1.18, CZ - 0.05);
  world.add(display);
  P.box(display, 1.45, 0.1, 0.92, PALETTE.woodDark, 0, 0.05, 0);
  const glass = P.mat(PALETTE.paper, {
    transparent: true,
    opacity: 0.22,
    roughness: 0.1,
    metalness: 0.05,
    depthWrite: false,
    side: DoubleSide,
  });
  P.add(display, new BoxGeometry(1.4, 0.86, 0.88), glass, 0, 0.54, 0, { cast: false, receive: false });
  // frame
  [-0.68, 0.68].forEach(function (dx) {
    [-0.42, 0.42].forEach(function (dz) {
      P.box(display, 0.05, 0.88, 0.05, PALETTE.steel, dx, 0.54, dz, { cast: false });
    });
  });
  P.box(display, 1.46, 0.05, 0.94, PALETTE.steel, 0, 0.99, 0, { cast: false });
  P.box(display, 1.44, 0.04, 0.86, PALETTE.chalk, 0, 0.34, 0, { cast: false });
  P.box(display, 1.44, 0.04, 0.86, PALETTE.chalk, 0, 0.66, 0, { cast: false });
  // pastries on two shelves, each in a small paper case
  [-0.5, -0.16, 0.18, 0.52].forEach(function (dx, i) {
    P.cyl(display, 0.115, 0.09, 0.05, 14, PALETTE.rust, dx, 0.38, 0.06);
    P.ball(display, 0.115, i % 2 ? PALETTE.amber : '#c9793a', dx, 0.45, 0.06, {
      sy: 0.7,
      sx: 1.05,
      seg: 14,
    });
  });
  [-0.44, -0.04, 0.4].forEach(function (dx, i) {
    P.cyl(display, 0.11, 0.085, 0.05, 14, PALETTE.rust, dx, 0.7, -0.06);
    P.ball(display, 0.11, i === 1 ? PALETTE.greenDark : PALETTE.amber, dx, 0.76, -0.06, {
      sy: 0.62,
      seg: 14,
    });
  });
  // a little folded card stand in the case
  P.box(display, 0.3, 0.16, 0.02, PALETTE.red, 0.02, 0.86, 0.14, { rx: -0.3, cast: false });

  /* --- condiment shelf on the counter -------------------------------- */
  P.cyl(world, 0.09, 0.09, 0.3, 12, PALETTE.amber, -1.05, 1.33, CZ + 0.34);
  P.cyl(world, 0.07, 0.07, 0.26, 12, PALETTE.greenDark, -0.86, 1.31, CZ + 0.32);
  P.cyl(world, 0.08, 0.08, 0.22, 12, PALETTE.red, -0.7, 1.29, CZ + 0.36);

  /* --- back bar, cup shelf and pendant rail -------------------------- */
  // No full walls: the diorama turns a full revolution, so anything tall on
  // one side would end up between the camera and the room. A low back bar
  // plus two slim posts gives depth and a place to hang the lamps.
  const wallZ = -4.92;
  const backBar = new Group();
  world.add(backBar);
  P.box(backBar, 8.5, 0.92, 0.52, PALETTE.cream, -0.65, 0.46, wallZ);
  P.box(backBar, 8.7, 0.1, 0.7, PALETTE.wood, -0.65, 0.97, wallZ);
  P.box(backBar, 8.5, 0.18, 0.56, PALETTE.woodDark, -0.65, 0.09, wallZ, { cast: false });
  // cupboard doors along the back bar
  for (let i2 = 0; i2 < 5; i2++) {
    P.box(backBar, 1.34, 0.6, 0.05, PALETTE.paper, -3.9 + i2 * 1.62, 0.5, wallZ + 0.26, {
      cast: false,
    });
    P.box(backBar, 0.09, 0.09, 0.06, PALETTE.wood, -3.3 + i2 * 1.62, 0.62, wallZ + 0.3, {
      cast: false,
    });
  }
  // One continuous timber frame: two full-height stiles carry the cup
  // shelves and the pendant rail, so nothing floats.
  const frameX = [-4.42, 3.12];
  const FRAME_TOP = 4.32;
  const RAIL_Z = CZ + 0.62; // rail cantilevers out over the counter front
  const POST_BASE = 1.02; // the back bar top slab — posts stand on it, clear of it
  frameX.forEach(function (x) {
    P.box(backBar, 0.11, FRAME_TOP - POST_BASE, 0.11, PALETTE.woodDark, x, (FRAME_TOP + POST_BASE) / 2, wallZ + 0.06);
    P.box(backBar, 0.26, 0.08, 0.26, PALETTE.woodDark, x, POST_BASE + 0.04, wallZ + 0.06, {
      cast: false,
    });
    // short arm carrying the pendant rail forward over the counter
    P.box(backBar, 0.07, 0.07, RAIL_Z - wallZ - 0.06, PALETTE.woodDark, x, FRAME_TOP - 0.05, (RAIL_Z + wallZ + 0.06) / 2);
  });
  // two cup shelves between the stiles
  [2.5, 1.98].forEach(function (y) {
    P.box(backBar, 7.54, 0.1, 0.5, PALETTE.wood, -0.65, y, wallZ + 0.08);
    P.box(backBar, 7.54, 0.04, 0.06, PALETTE.woodDark, -0.65, y + 0.07, wallZ + 0.31, {
      cast: false,
    });
  });
  // cups and jars on the shelves
  for (let u = 0; u < 12; u++) {
    const sx = -3.95 + u * 0.62;
    const topShelf = u % 2 === 0;
    const y = topShelf ? 2.64 : 2.12;
    P.cyl(backBar, 0.1, 0.085, 0.16, 14, PALETTE.chalk, sx, y, wallZ + 0.08);
    P.cyl(backBar, 0.085, 0.085, 0.012, 14, PALETTE.coffee, sx, y + 0.08, wallZ + 0.08, {
      cast: false,
    });
  }

  /* --- pendant rail over the counter --------------------------------- */
  const gantry = new Group();
  world.add(gantry);
  P.box(gantry, 7.6, 0.1, 0.12, PALETTE.woodDark, -0.65, FRAME_TOP, RAIL_Z);
  // a small hanging menu board on the rail, the kopitiam way
  const hangSign = new Group();
  hangSign.position.set(1.95, FRAME_TOP - 0.06, RAIL_Z);
  hangSign.rotation.y = -0.3;
  gantry.add(hangSign);
  [-0.4, 0.4].forEach(function (dx) {
    P.cyl(hangSign, 0.012, 0.012, 0.26, 6, PALETTE.ink, dx, -0.13, 0, { cast: false });
  });
  P.box(hangSign, 1.14, 0.6, 0.05, PALETTE.red, 0, -0.56, 0);
  P.box(hangSign, 0.96, 0.44, 0.03, PALETTE.chalk, 0, -0.56, 0.031, { cast: false });
  P.box(hangSign, 0.56, 0.05, 0.02, PALETTE.ink, 0, -0.44, 0.037, { cast: false });
  P.box(hangSign, 0.42, 0.04, 0.02, PALETTE.ink, -0.06, -0.54, 0.037, { cast: false });
  P.box(hangSign, 0.34, 0.04, 0.02, PALETTE.ink, -0.08, -0.63, 0.037, { cast: false });

  const lamps = [];
  [-3.3, 0.25].forEach(function (x, i) {
    const lamp = new Group();
    lamp.position.set(x, FRAME_TOP, RAIL_Z);
    gantry.add(lamp);
    // flex, a cone shade that widens downward, and a small glow disc sitting
    // INSIDE the mouth of the shade (a wider disc here reads as a hat brim)
    P.cyl(lamp, 0.02, 0.02, 0.9, 8, PALETTE.ink, 0, -0.45, 0, { cast: false });
    P.cyl(lamp, 0.3, 0.12, 0.36, 22, PALETTE.red, 0, -1.08, 0, { cast: false });
    P.cyl(lamp, 0.115, 0.115, 0.02, 20, PALETTE.amber, 0, -1.255, 0, { cast: false });
    const bulbMat = new MeshBasicMaterial({ color: new Color('#ffd9a8') });
    materials.set('bulb' + i, bulbMat);
    P.add(lamp, new SphereGeometry(0.075, 12, 10), bulbMat, 0, -1.2, 0, {
      cast: false,
      receive: false,
    });
    const light = new PointLight(new Color('#ffb470'), 11, 8.5, 2);
    light.position.set(x, 2.35, RAIL_Z);
    world.add(light);
    lamps.push({ light: light, base: 11, bulb: bulbMat });
  });

  /* --- tables, stools, table numbers --------------------------------- */
  const tables = [
    { x: -2.35, z: 1.5, rot: 0.5 },
    { x: 2.1, z: -0.55, rot: -0.3 },
    { x: 0.35, z: 3.85, rot: 1.1 },
  ];

  function tableCard(parent, x, y, z, number, rotY) {
    const card = new Group();
    card.position.set(x, y, z);
    card.rotation.y = rotY || 0;
    parent.add(card);
    const lean = 0.22;
    P.box(card, 0.26, 0.34, 0.02, PALETTE.chalk, 0, 0.16, 0.05, { rx: -lean, cast: false });
    P.box(card, 0.26, 0.34, 0.02, PALETTE.chalk, 0, 0.16, -0.05, { rx: lean, cast: false });
    P.box(card, 0.24, 0.1, 0.012, PALETTE.red, 0, 0.21, 0.062, { rx: -lean, cast: false });
    P.box(card, 0.2, 0.02, 0.012, PALETTE.ink, 0, 0.13, 0.063, { rx: -lean, cast: false });
    P.box(card, 0.14, 0.02, 0.012, PALETTE.ink, 0, 0.09, 0.062, { rx: -lean, cast: false });
    // tiny numeral block: number of marks equals the table number
    for (let n = 0; n < number; n++) {
      P.box(card, 0.022, 0.022, 0.012, PALETTE.red, -0.05 + n * 0.05, 0.05, 0.063, {
        rx: -lean,
        cast: false,
      });
    }
  }

  tables.forEach(function (t, i) {
    const table = new Group();
    table.position.set(t.x, 0, t.z);
    table.rotation.y = t.rot;
    world.add(table);

    P.cyl(table, 0.36, 0.4, 0.07, 24, PALETTE.woodDark, 0, 0.06, 0);
    P.cyl(table, 0.085, 0.11, 0.66, 16, PALETTE.ink, 0, 0.42, 0);
    P.cyl(table, 0.86, 0.86, 0.07, 36, PALETTE.woodDark, 0, 0.78, 0);
    P.cyl(table, 0.82, 0.82, 0.06, 36, PALETTE.woodLight, 0, 0.835, 0);

    // stools
    const angles = [0.6, 2.9, 4.6 + i * 0.2];
    angles.forEach(function (a, k) {
      if (k === 2 && i !== 1) return;
      const sx = Math.cos(a) * 1.28;
      const sz = Math.sin(a) * 1.28;
      P.cyl(table, 0.27, 0.27, 0.09, 22, k % 2 ? PALETTE.red : PALETTE.rust, sx, 0.56, sz);
      P.cyl(table, 0.055, 0.07, 0.5, 12, PALETTE.ink, sx, 0.28, sz);
      P.cyl(table, 0.17, 0.2, 0.05, 16, PALETTE.ink, sx, 0.04, sz);
    });

    // cups / plates
    P.cyl(table, 0.19, 0.19, 0.02, 20, PALETTE.chalk, -0.24, 0.875, 0.18);
    P.cyl(table, 0.115, 0.085, 0.15, 18, PALETTE.chalk, -0.24, 0.95, 0.18);
    P.cyl(table, 0.1, 0.1, 0.012, 18, PALETTE.coffee, -0.24, 1.02, 0.18);
    if (i === 1) {
      P.cyl(table, 0.16, 0.16, 0.02, 20, PALETTE.chalk, 0.28, 0.875, -0.14);
      P.ball(table, 0.13, PALETTE.amber, 0.28, 0.92, -0.14, { sy: 0.5, seg: 14 });
    }
    if (i === 2) {
      P.cyl(table, 0.2, 0.2, 0.03, 20, PALETTE.rust, 0.3, 0.88, 0.12);
      P.cyl(table, 0.17, 0.17, 0.03, 20, PALETTE.chalk, -0.3, 0.88, -0.14);
      P.ball(table, 0.11, PALETTE.greenDark, -0.3, 0.93, -0.14, { sy: 0.6, seg: 12 });
    }

    tableCard(table, 0.28, 0.865, 0.36, i + 1, -0.5);
  });

  /* --- plant --------------------------------------------------------- */
  const plant = new Group();
  plant.position.set(4.55, 0, -1.85);
  world.add(plant);
  P.cyl(plant, 0.44, 0.32, 0.55, 22, PALETTE.rust, 0, 0.3, 0);
  P.cyl(plant, 0.47, 0.47, 0.09, 22, PALETTE.rust, 0, 0.6, 0);
  P.cyl(plant, 0.4, 0.4, 0.04, 22, PALETTE.soil, 0, 0.63, 0);
  const leafAngles = [0.2, 1.1, 2.0, 2.9, 3.8, 4.7, 5.6];
  leafAngles.forEach(function (a, i) {
    const r = 0.1 + (i % 3) * 0.16;
    const h = 0.95 + (i % 4) * 0.18;
    P.cyl(plant, 0.025, 0.03, h - 0.5, 8, PALETTE.greenDark, Math.cos(a) * 0.12, 0.5 + (h - 0.5) / 2, Math.sin(a) * 0.12, {
      rx: Math.sin(a) * 0.18,
      rz: -Math.cos(a) * 0.18,
      cast: false,
    });
    P.ball(plant, 0.34, i % 2 ? PALETTE.green : PALETTE.greenDark, Math.cos(a) * r, h + 0.12, Math.sin(a) * r, {
      sx: 1.15,
      sy: 0.42,
      sz: 0.95,
      ry: a,
      rx: Math.sin(a) * 0.35,
      rz: -Math.cos(a) * 0.35,
    });
  });

  /* --- A-frame menu board -------------------------------------------- */
  // two panels hinged at the apex, splayed at the feet: reads as an A
  const sign = new Group();
  sign.position.set(4.05, 0.11, 2.5);
  sign.rotation.y = -0.78;
  world.add(sign);
  const SIGN_H = 1.12;
  const SIGN_LEAN = 0.2;
  [-1, 1].forEach(function (side) {
    const board = new Group();
    board.position.y = SIGN_H; // hinge at the top
    board.rotation.x = -side * SIGN_LEAN; // feet splay outward
    sign.add(board);
    P.box(board, 0.98, SIGN_H, 0.05, PALETTE.woodDark, 0, -SIGN_H / 2, 0);
    const faceZ = side * 0.031;
    P.plane(board, 0.82, 0.88, PALETTE.chalk, 0, -SIGN_H / 2 + 0.04, faceZ, {
      cast: false,
      ry: side > 0 ? 0 : Math.PI,
    });
    P.box(board, 0.56, 0.06, 0.012, PALETTE.red, 0, -0.24, faceZ + side * 0.006, { cast: false });
    [0.4, 0.28, 0.16].forEach(function (depth, i) {
      const y = -SIGN_H + 0.22 + depth * 2.0;
      P.box(board, 0.6 - i * 0.05, 0.022, 0.012, PALETTE.ink, -0.02, y, faceZ + side * 0.006, {
        cast: false,
      });
    });
    // little coffee cup glyph at the foot of the board
    P.cyl(board, 0.055, 0.045, 0.07, 12, PALETTE.rust, 0.26, -SIGN_H + 0.2, faceZ + side * 0.006, {
      rx: Math.PI / 2,
      cast: false,
    });
  });
  // feet + apex cap
  [-1, 1].forEach(function (side) {
    P.box(sign, 1.02, 0.05, 0.07, PALETTE.woodDark, 0, 0.03, side * Math.sin(SIGN_LEAN) * SIGN_H);
  });
  P.box(sign, 0.06, 0.06, 0.1, PALETTE.wood, 0, SIGN_H + 0.02, 0, { cast: false });

  /* --- rug under the far table -------------------------------------- */
  P.box(world, 2.9, 0.02, 2.2, PALETTE.green, 0.3, 0.115, 3.8, { cast: false, ry: 0.2 });

  /* --- planted bench along the right wall ---------------------------- */
  P.box(world, 0.72, 0.46, 2.6, PALETTE.woodLight, 4.95, 0.33, -2.35);
  P.box(world, 0.86, 0.1, 2.72, PALETTE.wood, 4.95, 0.6, -2.35);
  P.box(world, 0.6, 0.06, 2.5, PALETTE.cream, 4.95, 0.68, -2.35);
  // jar row + napkin holder on the sideboard
  [-0.85, -0.3, 0.25, 0.8].forEach(function (dz, i) {
    P.cyl(world, 0.11, 0.11, 0.26, 14, i % 2 ? PALETTE.amber : PALETTE.chalk, 4.95, 0.84, -2.35 + dz);
    P.cyl(world, 0.12, 0.12, 0.04, 14, PALETTE.wood, 4.95, 0.99, -2.35 + dz, { cast: false });
  });
  P.box(world, 0.26, 0.3, 0.34, PALETTE.red, 4.95, 0.86, -0.75);

  /* --- steam above the cup ------------------------------------------ */
  const steamGroup = new Group();
  steamGroup.position.set(-2.474, 0, 1.773); // above the cup on the first table
  world.add(steamGroup);
  const steam = [];
  for (let i = 0; i < 5; i++) {
    const steamMat = new MeshBasicMaterial({
      color: new Color('#fffaf2'),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    materials.set('steam' + i, steamMat);
    const blob = new Mesh(new SphereGeometry(0.115, 14, 12), steamMat);
    blob.position.set((i % 3 - 1) * 0.07, 1.06 + i * 0.04, (i % 2) * 0.05);
    blob.castShadow = false;
    blob.receiveShadow = false;
    steamGroup.add(blob);
    steam.push({ mesh: blob, phase: i / 5, drift: (i % 3 - 1) * 0.035 });
  }

  /* --- lighting ------------------------------------------------------ */
  const hemi = new HemisphereLight(new Color('#fff3df'), new Color('#cbb197'), 0.85);
  world.parent.add(hemi);

  const sun = new DirectionalLight(new Color('#ffeccd'), 2.7);
  sun.position.set(7.5, 13, 6.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -11;
  sun.shadow.camera.right = 11;
  sun.shadow.camera.top = 11;
  sun.shadow.camera.bottom = -11;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 46;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.022;
  sun.shadow.radius = 3;
  world.parent.add(sun);
  world.parent.add(sun.target);

  const fill = new DirectionalLight(new Color('#ffe4c2'), 0.5);
  fill.position.set(-9, 6, -7);
  world.parent.add(fill);

  /* --- bounds -------------------------------------------------------- */
  group.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(group);

  return { group, materials, bounds, steam, lamps, glass };
}

/* ------------------------------------------------------------------ mount */

export function mountCafe(container) {
  if (!container || typeof container.appendChild !== 'function') return null;
  const already = MOUNTED.get(container);
  if (already) return already;

  const media =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  let reduced = !!(media && media.matches);

  // Guard: no WebGL at all -> CSS fallback.
  let probe = null;
  try {
    probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) {
      container.classList.add('cafe-fallback');
      return null;
    }
  } catch (err) {
    container.classList.add('cafe-fallback');
    return null;
  }

  let renderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (err) {
    container.classList.add('cafe-fallback');
    return null;
  }

  if (probe) {
    const lose = probe.getContext('webgl2') || probe.getContext('webgl');
    if (lose && lose.getExtension) {
      const ext = lose.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
    probe = null;
  }

  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.cursor = 'grab';
  canvas.style.touchAction = 'pan-y';
  canvas.style.outline = 'none';

  container.setAttribute('role', 'img');
  container.setAttribute('aria-label', 'Illustrated 3D cafe interior');
  container.classList.remove('cafe-fallback');
  container.appendChild(canvas);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  renderer.setClearAlpha(0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = SOFT_SHADOW_TYPE;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;

  const scene = new Scene();
  const built = buildScene();
  const diorama = built.group;
  diorama.rotation.y = -0.62;
  scene.add(diorama);

  const camera = new OrthographicCamera(-10, 10, 10, -10, 0.1, 80);
  camera.position.set(10, 10, 10);
  const target = new Vector3(0, 1.3, 0);
  const targetNow = target.clone();
  const tiltGoal = new Vector3(0, 0, 0);
  const tiltNow = new Vector3(0, 0, 0);
  camera.lookAt(target);
  camera.updateMatrixWorld();

  /* -------------------------------------------------- fit / resize ---- */
  const size = { w: 1, h: 1 };
  let forcedHeight = false;
  const corner = [0, 1, 2, 3, 4, 5, 6, 7].map(function () {
    return new Vector3();
  });
  const bMin = built.bounds.min;
  const bMax = built.bounds.max;
  for (let i = 0; i < 8; i++) {
    corner[i].set(i & 1 ? bMax.x : bMin.x, i & 2 ? bMax.y : bMin.y, i & 4 ? bMax.z : bMin.z);
  }

  const probeVec = new Vector3();
  const invQuat = new Quaternion();

  function fitCamera() {
    const aspect = size.w / size.h;
    camera.updateMatrixWorld();
    invQuat.copy(camera.quaternion).invert();
    let maxX = 0.001;
    let maxY = 0.001;
    for (let c = 0; c < 8; c++) {
      const p = corner[c];
      for (let a = 0; a < 12; a++) {
        const ang = (a * Math.PI) / 6;
        const cs = Math.cos(ang);
        const sn = Math.sin(ang);
        probeVec.set(p.x * cs + p.z * sn, p.y, -p.x * sn + p.z * cs);
        probeVec.sub(camera.position).applyQuaternion(invQuat);
        if (Math.abs(probeVec.x) > maxX) maxX = Math.abs(probeVec.x);
        if (Math.abs(probeVec.y) > maxY) maxY = Math.abs(probeVec.y);
      }
    }
    const pad = 1.06;
    let hw = maxX * pad;
    let hh = maxY * pad;
    if (hw / hh < aspect) hw = hh * aspect;
    else hh = hw / aspect;
    camera.left = -hw;
    camera.right = hw;
    camera.top = hh;
    camera.bottom = -hh;
    camera.updateProjectionMatrix();
  }

  function resize() {
    const rect = container.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    let h = Math.max(1, Math.round(rect.height));
    if (rect.height < 2) {
      h = Math.max(180, Math.round(w * 0.72));
      canvas.style.height = h + 'px';
      forcedHeight = true;
    } else if (forcedHeight) {
      canvas.style.height = '100%';
      forcedHeight = false;
    }
    size.w = w;
    size.h = h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    renderer.setSize(w, h, false);
    canvas.style.width = '100%';
    canvas.style.height = forcedHeight ? h + 'px' : '100%';
    fitCamera();
    render();
  }

  /* --------------------------------------------------- interaction ---- */
  let yaw = diorama.rotation.y;
  let dragging = false;
  let hovering = false;
  let dragId = null;
  let lastX = 0;
  let pointerX = 0;
  let pointerY = 0;
  let pointerActive = false;

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    dragging = true;
    dragId = e.pointerId;
    lastX = e.clientX;
    pointerX = e.clientX;
    pointerY = e.clientY;
    pointerActive = true;
    canvas.style.cursor = 'grabbing';
    if (canvas.setPointerCapture && e.pointerId !== undefined) {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (err) {
        /* ignore */
      }
    }
    evaluate();
  }

  function onPointerMove(e) {
    const rect = container.getBoundingClientRect();
    pointerX = e.clientX;
    pointerY = e.clientY;
    pointerActive = true;
    if (rect.width > 0 && rect.height > 0) {
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      const clamp = MathUtils.clamp;
      // ~3 degrees of swing at the diorama distance
      tiltGoal.set(clamp(nx, -1, 1) * 0.82, -clamp(ny, -1, 1) * 0.42, 0);
    }
    if (dragging && e.pointerId === dragId) {
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      yaw += dx * 0.0075;
      diorama.rotation.y = yaw;
      render();
    }
  }

  function onPointerUp(e) {
    if (!dragging) return;
    dragging = false;
    dragId = null;
    canvas.style.cursor = 'grab';
    if (canvas.releasePointerCapture && e.pointerId !== undefined) {
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch (err) {
        /* ignore */
      }
    }
    evaluate();
  }

  function onPointerEnter() {
    hovering = true;
    evaluate();
  }

  function onPointerLeave() {
    hovering = false;
    pointerActive = false;
    tiltGoal.set(0, 0, 0);
    evaluate();
  }

  function onContextMenu(e) {
    e.preventDefault();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('pointerenter', onPointerEnter);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('contextmenu', onContextMenu);

  /* ------------------------------------------------------ observers --- */
  let inView = true;
  let raf = 0;
  let clock = 0;
  let last = 0;
  let disposed = false;

  const io =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          function (entries) {
            inView = entries.some(function (en) {
              return en.isIntersecting;
            });
            evaluate();
          },
          { threshold: 0 }
        )
      : null;
  if (io) io.observe(container);

  const ro =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(function () {
          resize();
        })
      : null;
  if (ro) ro.observe(container);

  function onVisibility() {
    evaluate();
  }
  document.addEventListener('visibilitychange', onVisibility);

  function onMediaChange() {
    reduced = !!media.matches;
    evaluate();
    if (reduced) render();
  }
  if (media) {
    if (media.addEventListener) media.addEventListener('change', onMediaChange);
    else if (media.addListener) media.addListener(onMediaChange);
  }

  function onWindowResize() {
    resize();
  }
  window.addEventListener('resize', onWindowResize);

  /* --------------------------------------------------------- render --- */
  const speed = (Math.PI * 2) / SPIN_PERIOD;

  function animateMotion(dt) {
    if (!dragging && !hovering) {
      yaw += speed * dt;
      diorama.rotation.y = yaw;
    }
    // eased parallax tilt of the camera target (max ~3 degrees)
    tiltNow.lerp(tiltGoal, 1 - Math.pow(0.0015, dt));
    targetNow.set(target.x + tiltNow.x, target.y + tiltNow.y * 0.4, target.z - tiltNow.x * 0.55);
    camera.lookAt(targetNow);
    camera.updateMatrixWorld();

    // steam
    for (let i = 0; i < built.steam.length; i++) {
      const s = built.steam[i];
      const t = (clock * 0.26 + s.phase) % 1;
      s.mesh.position.y = 1.04 + t * 0.62;
      s.mesh.position.x = s.drift * t * 2.4;
      s.mesh.position.z = 0.03 + Math.sin((t + s.phase) * Math.PI * 2) * 0.03;
      const fade = Math.min(1, t * 5) * (1 - t) * (1 - t);
      s.mesh.material.opacity = 0.52 * fade;
      const sc = 0.7 + t * 1.0;
      s.mesh.scale.set(sc, sc, sc);
    }

    // pendant lamp pulse — very slight
    for (let i = 0; i < built.lamps.length; i++) {
      const L = built.lamps[i];
      const p = Math.sin(clock * 0.75 + i * 1.7);
      L.light.intensity = L.base * (1 + p * 0.055);
      L.bulb.color.setRGB(1, 0.85 + p * 0.03, 0.66 + p * 0.02);
    }
  }

  function render() {
    renderer.render(scene, camera);
  }

  // While hovering, the loop parks as soon as the parallax has settled, so the
  // diorama is genuinely paused but the eased tilt still finishes.
  function parked() {
    if (dragging) return false;
    if (!hovering) return false;
    return (
      Math.abs(tiltNow.x - tiltGoal.x) < 0.0015 && Math.abs(tiltNow.y - tiltGoal.y) < 0.0015
    );
  }

  function frame(now) {
    raf = 0;
    if (disposed) return;
    const t = now || 0;
    let dt = last ? (t - last) / 1000 : 0;
    last = t;
    if (dt > 0.1) dt = 0.1;
    clock += dt;
    animateMotion(dt);
    render();
    if (!parked()) schedule();
  }

  function schedule() {
    if (disposed || raf || reduced) return;
    if (!inView || document.hidden) return;
    if (parked()) return;
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    last = 0;
  }

  function evaluate() {
    if (disposed) return;
    if (reduced) {
      stop();
      return;
    }
    if (!inView || document.hidden) {
      stop();
      return;
    }
    schedule();
  }

  /* ------------------------------------------------------------ go ---- */
  resize();
  // a couple of warm-up frames so shadows settle without a visible pop
  render();
  animateMotion(0);
  render();
  if (!reduced) {
    last = 0;
    schedule();
  }

  const handle = {
    destroy: function () {
      if (disposed) return;
      disposed = true;
      stop();
      if (io) io.disconnect();
      if (ro) ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerenter', onPointerEnter);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('contextmenu', onContextMenu);
      if (media) {
        if (media.removeEventListener) media.removeEventListener('change', onMediaChange);
        else if (media.removeListener) media.removeListener(onMediaChange);
      }
      scene.traverse(function (obj) {
        if (obj.isMesh) {
          if (obj.geometry && obj.geometry.dispose) obj.geometry.dispose();
          const m = obj.material;
          if (Array.isArray(m)) m.forEach(disposeMaterial);
          else disposeMaterial(m);
        }
      });
      built.materials.forEach(function (m) {
        disposeMaterial(m);
      });
      built.materials.clear();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      renderer.dispose();
      if (renderer.forceContextLoss) {
        try {
          renderer.forceContextLoss();
        } catch (err) {
          /* ignore */
        }
      }
      container.removeAttribute('role');
      container.removeAttribute('aria-label');
      MOUNTED.delete(container);
    },
  };

  function disposeMaterial(m) {
    if (!m) return;
    if (m.map && m.map.dispose) m.map.dispose();
    if (m.dispose) m.dispose();
  }

  MOUNTED.set(container, handle);
  return handle;
}

export default mountCafe;
