import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TextureGenerator } from './TextureGenerator.js';
import { LandmarkModels } from './LandmarkModels.js';
import { JAKARTA_LANDMARKS, CITY_CORRIDOR_CONFIG } from '../config/landmarks.js';
import { VOID_B_OSM } from '../data/void_b_osm.js';
import { VOID_C_OSM } from '../data/void_c_osm.js';
import { VOID_D_OSM } from '../data/void_d_osm.js';
import { VOID_E_OSM } from '../data/void_e_osm.js';
import { VOID_F_OSM } from '../data/void_f_osm.js';
import { VOID_G_OSM } from '../data/void_g_osm.js';
import { VOID_H_OSM } from '../data/void_h_osm.js';
import { VOID_I_OSM } from '../data/void_i_osm.js';
import { VOID_J_OSM } from '../data/void_j_osm.js';
import { VOID_K_OSM } from '../data/void_k_osm.js';
import { VOID_L_OSM } from '../data/void_l_osm.js';
import { VOID_M_OSM } from '../data/void_m_osm.js';
import { VOID_N_OSM } from '../data/void_n_osm.js';
import { VOID_O_OSM } from '../data/void_o_osm.js';
import { VOID_P_OSM } from '../data/void_p_osm.js';
import { VOID_Q_OSM } from '../data/void_q_osm.js';
import { VOID_R_OSM } from '../data/void_r_osm.js';
import { VOID_S_OSM } from '../data/void_s_osm.js';
import { VOID_T_OSM } from '../data/void_t_osm.js';
import { VOID_U_OSM } from '../data/void_u_osm.js';
import { VOID_V_OSM } from '../data/void_v_osm.js';
import { JAKARTA_COASTLINE_OSM } from '../data/jakarta_coastline.js';

const VOID_C_CONNECTOR_PATHS = [
  [[-1043.2, -422.7], [-1030, -414.5], [-1000, -412.5], [-975, -412.5], [-955, -413.5]],
  [[-971.8, 169.1], [-962, 168.4], [-950, 168]]
];

const INFILL_ROOF_EAVE = 0.6;
const INFILL_ROOF_TOLERANCE = 0.05;

// Air malam: metalness tinggi tanpa environment map membuat badan air nyaris
// hitam, jadi glow teal tipis ditambahkan lewat registerNightMaterial (siang 0).
const WATER_NIGHT_EMISSIVE = 0x0e7490;
const WATER_NIGHT_INTENSITY = 0.34;
const SEA_NIGHT_INTENSITY = 0.22;

// Kanal Banjir Timur: satu definisi untuk jaringan prosedural Jakarta Timur dan
// waterway OSM Void E agar warna air tidak berubah di titik temu
// (2.088,6; -478,4). Opak + DoubleSide tetap satu pass render.
const createCanalWaterMaterial = () => new THREE.MeshStandardMaterial({
  color: 0x0369a1,
  roughness: 0.15,
  metalness: 0.85,
  side: THREE.DoubleSide
});

// Satu sumber jalur Cikarang: dipakai rel, kereta, dan pembersihan pohon KBT
// agar tidak ada vegetasi yang berdiri di badan rel.
const CIKARANG_RAIL_CORRIDOR = [
  [420, 200],     // Arah Manggarai / Matraman
  [540, 240],     // Tikungan Pisangan Baru
  [666.1, 282.6], // Stasiun Jatinegara 1910 (Meester Cornelis)
  [1081, 261],    // Stasiun Klender
  [1411, 291],    // Stasiun Buaran
  [1586, 312],    // Stasiun Klender Baru
  [1824, 341]     // Terminal Pulo Gebang / Cakung ke Bekasi
];

const distanceToCikarangRail = (x, z) => {
  let best = Infinity;
  for (let i = 0; i < CIKARANG_RAIL_CORRIDOR.length - 1; i++) {
    const [x1, z1] = CIKARANG_RAIL_CORRIDOR[i];
    const [x2, z2] = CIKARANG_RAIL_CORRIDOR[i + 1];
    const dx = x2 - x1;
    const dz = z2 - z1;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - (x1 + dx * t), z - (z1 + dz * t)));
  }
  return best;
};

const nearestPointOnFeatures = (features, x, z) => {
  let best = { d: Infinity, x, z, width: 6, name: null };
  for (const feature of features) {
    const points = feature.points;
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i];
      const [bx, bz] = points[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const length2 = dx * dx + dz * dz;
      let t = length2 === 0 ? 0 : ((x - ax) * dx + (z - az) * dz) / length2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + dx * t;
      const pz = az + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.d) best = { d, x: px, z: pz, width: feature.width || 6, name: feature.name || null };
    }
  }
  return best;
};

const isOnSeamLine = (x, z, seam) =>
  Math.abs((seam.axis === 'x' ? x : z) - seam.value) <= SEAM_STITCH_BAND &&
  (seam.axis === 'x' ? z : x) >= seam.min &&
  (seam.axis === 'x' ? z : x) <= seam.max;

const collectSeamConnectors = (sideA, sideB, seam, maxGap, skipNames = []) => {
  if (!Array.isArray(sideA) || !Array.isArray(sideB) || sideA.length === 0 || sideB.length === 0) return [];
  const connectors = [];
  const seen = new Set();
  const visit = (features, neighbours) => {
    for (const feature of features) {
      if (skipNames.includes(feature.name)) continue;
      for (const endpoint of [feature.points[0], feature.points[feature.points.length - 1]]) {
        if (!isOnSeamLine(endpoint[0], endpoint[1], seam)) continue;
        let joined = false;
        for (const other of features) {
          if (other === feature) continue;
          if (nearestPointOnFeatures([other], endpoint[0], endpoint[1]).d <= SEAM_SELF_JOIN_EPS) {
            joined = true;
            break;
          }
        }
        if (joined) continue;
        const near = nearestPointOnFeatures(neighbours, endpoint[0], endpoint[1]);
        if (near.d < SEAM_STITCH_MIN || near.d > maxGap) continue;
        const key = [[endpoint[0], endpoint[1]], [near.x, near.z]]
          .map(([px, pz]) => `${Math.round(px * 2)},${Math.round(pz * 2)}`)
          .sort()
          .join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        connectors.push({
          from: [endpoint[0], endpoint[1]],
          to: [near.x, near.z],
          width: Math.max(6, Math.min(feature.width || 8, near.width || 8)),
          name: feature.name || null
        });
      }
    }
  };
  visit(sideA, sideB);
  visit(sideB, sideA);
  return connectors;
};

// Proyeksi deterministik: pada jarak sama, pilih kandidat x/z terkecil supaya
// geometri seam tidak bergantung urutan titik polyline.
const nearestPointOnRoadFeature = (feature, x, z) => {
  const points = feature.points;
  let best = null;
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const length2 = dx * dx + dz * dz;
    let t = length2 === 0 ? 0 : ((x - ax) * dx + (z - az) * dz) / length2;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t;
    const pz = az + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (!best || d < best.d - 1e-9 ||
      (Math.abs(d - best.d) <= 1e-9 && (px < best.x - 1e-9 ||
        (Math.abs(px - best.x) <= 1e-9 && pz < best.z - 1e-9)))) {
      best = { d, x: px, z: pz };
    }
  }
  return best || { d: Infinity, x, z };
};

// Konektor tidak boleh melompati jalan lain di antara kedua ujung: pita trotoar
// seam akan melintang di atas badan jalan yang sudah ada.
const crossesIntermediateRoad = (from, to, features) => {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  if (Math.hypot(dx, dz) < 1e-6) return false;
  const clear = 1.5; // Ujung konektor memang menempel pada jalan; abaikan pertemuan di sana.
  return features.some(feature => {
    const points = feature.points;
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i];
      const [bx, bz] = points[i + 1];
      const ex = bx - ax;
      const ez = bz - az;
      const den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((ax - from[0]) * ez - (az - from[1]) * ex) / den;
      const u = ((ax - from[0]) * dz - (az - from[1]) * dx) / den;
      if (t <= 1e-6 || t >= 1 - 1e-6 || u < -1e-9 || u > 1 + 1e-9) continue;
      const px = from[0] + dx * t;
      const pz = from[1] + dz * t;
      if (Math.hypot(px - from[0], pz - from[1]) < clear) continue;
      if (Math.hypot(px - to[0], pz - to[1]) < clear) continue;
      return true;
    }
    return false;
  });
};

// Jalan dipasangkan menurut kelanjutan tangen, bukan kedekatan lajur paralel.
// Waterway tetap memakai collectSeamConnectors tanpa aturan arah/ownership ini.
const collectRoadSeamConnectors = (sideA, sideB, seam, maxGap) => {
  if (!Array.isArray(sideA) || !Array.isArray(sideB) || sideA.length === 0 || sideB.length === 0) return [];
  const minForwardDot = Math.SQRT1_2; // Maksimal belokan 45 derajat pada setiap ujung.
  const angleEpsilon = 1e-9; // Batas 45 derajat inklusif; selisih pembulatan dot tidak menolak.
  const pointKey = (p) => p.map(v => Math.round(v * 1e6)).join(',');
  const linkKey = (a, b) => [pointKey(a), pointKey(b)].sort().join('|');
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const endpoints = (features, neighbours) => features.flatMap(feature => {
    const points = feature.points;
    if (points.length < 2) return [];
    return [0, points.length - 1].flatMap(index => {
      const point = points[index];
      const step = index === 0 ? 1 : -1;
      for (let i = index + step; i >= 0 && i < points.length; i += step) {
        const length = distance(point, points[i]);
        if (length < 1e-6) continue;
        return [{ feature, point, features, neighbours,
          dx: (point[0] - points[i][0]) / length,
          dz: (point[1] - points[i][1]) / length }];
      }
      return [];
    });
  });
  const left = endpoints(sideA, sideB);
  const right = endpoints(sideB, sideA);
  const all = [...left, ...right];
  const byFeature = new Map();
  all.forEach(end => {
    if (!byFeature.has(end.feature)) byFeature.set(end.feature, []);
    byFeature.get(end.feature).push(end);
  });
  const isJoined = (end) => {
    if (end.joined === undefined) {
      end.joined = end.features.some(other => other !== end.feature &&
        nearestPointOnFeatures([other], ...end.point).d <= SEAM_SELF_JOIN_EPS);
    }
    return end.joined;
  };
  const active = new Set(all.filter(end => isOnSeamLine(...end.point, seam) && !isJoined(end)));
  const used = new Set();
  const connectors = [];
  const seen = new Set();
  const emit = (from, to, feature) => {
    const key = linkKey(from.point, to);
    if (seen.has(key)) return;
    seen.add(key);
    connectors.push({ from: from.point, to,
      width: Math.max(6, Math.min(from.feature.width || 8, feature.width || 8)),
      name: from.feature.name || null });
  };
  // Celah pendek berarti sudah terhubung, termasuk simpang-T. Reservasi dilakukan
  // sebelum pasangan baru dicari supaya kunjungan balik tidak menarik stub lain.
  // Semua endpoint diperiksa: ujung di luar band pun bisa sudah menempel ke
  // jaringan seberang dan tidak boleh menerima sambungan kedua.
  for (const end of all) {
    const opposite = end.features === sideA ? right : left;
    let connected = false;
    for (const feature of end.neighbours) {
      const near = nearestPointOnRoadFeature(feature, ...end.point);
      if (near.d >= SEAM_STITCH_MIN) continue;
      connected = true;
      opposite.forEach(target => {
        // Simpang bersama boleh menerima lengan lain; hanya ujung bebas dimiliki satu sambungan.
        if (!isJoined(target) && distance(target.point, [near.x, near.z]) <= SEAM_SELF_JOIN_EPS) used.add(target);
      });
    }
    if (connected && !isJoined(end)) used.add(end);
  }
  const rank = (a, b) => a.score - b.score || a.key.localeCompare(b.key);
  const pairs = [];
  for (const a of left) {
    for (const b of right) {
      if ((!active.has(a) && !active.has(b)) || used.has(a) || used.has(b)) continue;
      const gap = distance(a.point, b.point);
      if (gap < SEAM_STITCH_MIN || gap > maxGap || isJoined(a) || isJoined(b)) continue;
      const dx = (b.point[0] - a.point[0]) / gap;
      const dz = (b.point[1] - a.point[1]) / gap;
      const forwardA = a.dx * dx + a.dz * dz;
      const forwardB = -b.dx * dx - b.dz * dz;
      if (forwardA < minForwardDot - angleEpsilon || forwardB < minForwardDot - angleEpsilon) continue;
      if (crossesIntermediateRoad(a.point, b.point, sideA) ||
        crossesIntermediateRoad(a.point, b.point, sideB)) continue;
      pairs.push({ a, b, key: linkKey(a.point, b.point),
        score: Math.round((gap + maxGap * (2 - forwardA - forwardB)) * 1e6) });
    }
  }
  const candidates = pairs.map(({ a, b, score, key }) => {
    const end = active.has(a) && (!active.has(b) || pointKey(a.point) < pointKey(b.point)) ? a : b;
    const partner = end === a ? b : a;
    return { end, partner, feature: partner.feature, to: partner.point,
      targetEnds: byFeature.get(partner.feature), score, key };
  });
  // Interior jalan/simpang juga kandidat: jangan melompati simpang-T dekat demi
  // ujung jalan yang lebih jauh. Tangen target 90 derajat tetap sah untuk simpang.
  for (const end of active) {
    if (used.has(end)) continue;
    for (const feature of end.neighbours) {
      const targetEnds = byFeature.get(feature);
      if (!targetEnds) continue;
      const near = nearestPointOnRoadFeature(feature, ...end.point);
      if (near.d < SEAM_STITCH_MIN || near.d > maxGap) continue;
      const to = [near.x, near.z];
      const forward = (end.dx * (to[0] - end.point[0]) + end.dz * (to[1] - end.point[1])) / near.d;
      if (forward < minForwardDot - angleEpsilon) continue;
      if (crossesIntermediateRoad(end.point, to, sideA) ||
        crossesIntermediateRoad(end.point, to, sideB)) continue;
      const target = targetEnds.find(other => distance(other.point, to) < 1e-6);
      if (target && !isJoined(target)) continue; // Ujung bebas ditangani fase pasangan.
      candidates.push({ end, feature, to, targetEnds,
        key: `${linkKey(end.point, to)}|${pointKey(end.point)}`,
        score: Math.round((near.d + maxGap * (1 - forward)) * 1e6) });
    }
  }
  // Kedua arah dan jenis kandidat berbagi urutan stabil serta reservasi ujung.
  for (const { end, partner, feature, to, targetEnds } of candidates.sort(rank)) {
    if (used.has(end) || targetEnds.some(target => used.has(target) && distance(target.point, to) <= SEAM_SELF_JOIN_EPS)) continue;
    used.add(end);
    if (partner) used.add(partner);
    emit(end, to, feature);
  }
  return connectors;
};

// Kanal Banjir Timur tetap prosedural; koridor dipakai bersama oleh dek
// jembatan Tahap 2 dan mask infill Tahap 3. Lima titik terakhir melanjutkan
// kanal ke kepala badan air OSM Void E di (2088.6, -478.4).
const VOID_F_KBT_CORRIDOR = [
  [850, 580], [1150, 350], [1320, 100], [1500, -250],
  [1620, -300], [1760, -330], [1900, -390], [2000, -430], [2088.6, -478.4]
];

// Titik potong rel Cikarang dengan KBT dihitung dari kurva Catmull-Rom yang
// sama dengan ballast. Gap dinding 23 unit menutup dek jembatan 48 x 24 pada
// skew ~60 derajat sehingga tidak ada dinding kanal yang menembus dek.
const CIKARANG_RAIL_KBT_CROSSING = { x: 1203.85, z: 270.81, angle: 1.4784 };
const KBT_RAIL_BRIDGE_GAP = 23;

// Lahan Park and Ride Klender dipakai bersama oleh reservasi infill Tahap 3
// dan plaza transit Tahap 4 agar keduanya tidak bergeser.
const VOID_F_PR_PLOT = { x: 1000, z: 190, w: 38, d: 20 };

// Lahan Park and Ride Void G dipakai bersama oleh reservasi infill Tahap 3
// dan plaza transit Tahap 4 di sisi timur Stasiun LRT Ciracas.
const VOID_G_PR_PLOT = { x: 980, z: 1823, w: 40, d: 22 };

// Akses masuk plaza dari Jalam Beringin Raya; juga dipesan pada infill
// supaya deret rumah tidak menutup koridor driveway Tahap 4.
const VOID_G_PR_DRIVEWAY = { x: 991, z: 1800.5, w: 14, d: 23 };

// Lahan Park and Ride Pasar Minggu dipakai bersama oleh reservasi infill
// Tahap 3 dan plaza transit Tahap 4 di sisi barat Stasiun Pasar Minggu.
const VOID_H_PR_PLOT = { x: 256, z: 1256, w: 30, d: 18 };

// Akses plaza ke Jalan Raya Ragunan; ikut dipesan agar ruko tidak menutup
// koridor driveway Tahap 4.
const VOID_H_PR_DRIVEWAY = { x: 257, z: 1271, w: 12, d: 10 };

// Satu sumber jalur LRT Cibubur: dek viaduk dan animasi kereta harus
// memakai titik yang sama agar kereta tidak melayang tanpa jalur layang.
const LRT_CIBUBUR_CORRIDOR = [
  [712.3, 723.8], // Stasiun Hub Cawang
  [640, 900],     // Cililitan / PGC
  [660, 1150],    // Kramat Jati
  [798, 1385],    // Stasiun TMII
  [864, 1625],    // Stasiun Kampung Rambutan
  [896, 1828],    // Stasiun Ciracas
  [1003, 2477],   // Pendekatan Cibubur
  [1022, 2539]    // Stasiun Harjamukti
];

const distanceToVoidFKbt = (x, z) => {
  let best = Infinity;
  for (let i = 0; i < VOID_F_KBT_CORRIDOR.length - 1; i++) {
    const [x1, z1] = VOID_F_KBT_CORRIDOR[i];
    const [x2, z2] = VOID_F_KBT_CORRIDOR[i + 1];
    const dx = x2 - x1;
    const dz = z2 - z1;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - (x1 + dx * t), z - (z1 + dz * t)));
  }
  return best;
};

const distanceToLrtCibubur = (x, z) => {
  let best = Infinity;
  for (let i = 0; i < LRT_CIBUBUR_CORRIDOR.length - 1; i++) {
    const [x1, z1] = LRT_CIBUBUR_CORRIDOR[i];
    const [x2, z2] = LRT_CIBUBUR_CORRIDOR[i + 1];
    const dx = x2 - x1;
    const dz = z2 - z1;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - (x1 + dx * t), z - (z1 + dz * t)));
  }
  return best;
};

// Tapak enam anchor Void F diperluas ke AABB pelat yang berotasi.
const VOID_F_ANCHOR_SITES = [
  [1021, 1141, 226, 296],  // Klender
  [1355, 1467, 254, 328],  // Buaran
  [1524, 1648, 271, 353],  // Klender Baru
  [1728, 1922, 172, 306],  // Pulo Gebang
  [1149, 1333, -74, 70],   // JIEP
  [1435, 1543, 357, 413]   // Rusun Klender
];

// Tapak enam anchor Void G; jalan tetap digambar utuh di bawah pelat tapak.
const VOID_G_ANCHOR_SITES = [
  [772, 948, 1576, 1692],   // Terminal Kampung Rambutan
  [479, 625, 1486, 1596],   // RSUD Pasar Rebo
  [844, 948, 1794, 1860],   // Stasiun LRT Ciracas
  [564, 714, 1804, 1916],   // Rusun Ciracas
  [1193, 1359, 1831, 1951], // Mabes TNI Cilangkap
  [935, 1105, 2452, 2564]   // Cibubur Junction
];

// Tapak enam anchor Void H; jalan tetap digambar utuh di bawah pelat tapak.
const VOID_H_ANCHOR_SITES = [
  [276, 327, 1236, 1294], // Stasiun Pasar Minggu
  [299, 362, 1434, 1489], // TMP Kalibata
  [-89, 3, 1620, 1690],   // Taman Margasatwa Ragunan
  [122, 167, 1960, 2011], // Stasiun Lenteng Agung
  [85, 144, 2034, 2085],  // Universitas Pancasila
  [-23, 47, 2021, 2076]   // Setu Babakan
];

// Tapak enam anchor Void I; jalan dan rel tetap digambar utuh di bawah pelat tapak.
const VOID_I_ANCHOR_SITES = [
  [-1402, -1302, 1194, 1294], // Bintaro Jaya Xchange
  [-1360, -1288, 1298, 1358], // Stasiun Jurangmangu
  [-1114, -1022, 544, 626],   // Universitas Budi Luhur
  [-872, -798, 576, 644],     // Pasar Ulujami
  [-602, -504, 658, 748],     // Gandaria City
  [-400, -344, 856, 916]      // Stasiun MRT Haji Nawi
];

// Tapak lima anchor Void J; jalan dan rel tetap digambar utuh di bawah pelat tapak.
const VOID_J_ANCHOR_SITES = [
  [150, 272, -985, -905],    // Stasiun Ancol x=211 z=-951
  [586, 710, -797, -705],    // Rusunawa Sunter x=648 z=-751
  [1018, 1170, -1001, -883], // RSUD Koja x=1094 z=-942
  [200, 284, -879, -823],    // Pasar Pademangan Barat x=242,2 z=-851,2
  [470, 590, -612, -540]     // Wisma Atlet Kemayoran x=520,7 z=-608,4, di utara kali
];

// Tapak tiga anchor Void K; jalan tetap digambar utuh di bawah pelat tapak.
const VOID_K_ANCHOR_SITES = [
  [1529, 1613, -197, -139], // Pasar Cakung
  [1583, 1695, 13, 95],     // Rusun Pinus Elok
  [1990, 2066, -95, -43]    // Pasar Ujung Menteng
];

// Kotak klip Void L (Cipinang Melayu–Pondok Kelapa) untuk jaringan OSM tahap 2.
const VOID_L_CLIP_BOX = { minX: 960, maxX: 1800, minZ: 560, maxZ: 960 };

// Tapak enam anchor Void L; jalan OSM tetap digambar utuh di bawah pelat tapak.
const VOID_L_ANCHOR_SITES = [
  [1000, 1106, 652, 738],   // Universitas Borobudur
  [1176, 1264, 722, 786],   // RS Harum Sisma Medika
  [1200, 1284, 638, 698],   // Puskesmas Duren Sawit
  [1274, 1360, 786, 846],   // Pasar Tradisional Kodam
  [1534, 1616, 606, 660],   // Kantor Kelurahan Pondok Kelapa
  [1616, 1712, 572, 646]    // Nuansa Pondok Kelapa
];

// Lahan Park-and-Ride Cipinang Melayu untuk Void L Tahap 4. Plot duduk di
// kantong bebas antara Jalan Pondok Kelapa Timur dan Jalan Haji Naman,
// sehingga deret ruko Tahap 3 tidak menutup lahan transit.
const VOID_L_PR_PLOT = { x: 1660, z: 700, w: 30, d: 18 };
const VOID_L_PR_DRIVEWAY = { x: 1677, z: 700, w: 6, d: 6 };

// Kotak klip Void M (Jatiwaringin–Pondok Gede) untuk jaringan OSM tahap 2.
// minX 960 menjaga landasan Bandara Halim (tepi timur ±948) tetap di luar klip.
const VOID_M_CLIP_BOX = { minX: 960, maxX: 1800, minZ: 960, maxZ: 1375 };

// Tapak enam anchor Void M; jalan OSM tetap digambar utuh di bawah pelat tapak.
const VOID_M_ANCHOR_SITES = [
  [1150, 1230, 936, 1004],   // Universitas Krisnadwipayana
  [850, 920, 1332, 1374],    // Terminal Pinang Ranti
  [952, 1026, 1318, 1372],   // Pasar Gardu Lubang Buaya
  [1236, 1314, 1190, 1254],  // Kantor Kecamatan Pondok Gede
  [1404, 1480, 1108, 1168],  // Puskesmas Jati Makmur
  [1482, 1562, 1184, 1250]   // Kantor Kelurahan Jatimakmur
];

// Akses Terminal Pinang Ranti: terminal berada di barat klip, sehingga
// konektor menarik jalan dari tepi klip ke apron terminal di (885,9; 1366,0).
const VOID_M_TERMINAL_LINK = [
  [885.9, 1366.0],
  [960.0, 1349.3]
];

// Lahan Park-and-Ride Pinang Ranti untuk Void M Tahap 4. Plot duduk di
// kantong antara Jalan Gatotkaca Dirgantara II dan Jalan Pondok Gede, dengan
// driveway pendek ke Jalan Gatotkaca Dirgantara II agar deret ruko Tahap 3
// tidak menutup akses.
const VOID_M_PR_PLOT = { x: 1046, z: 1264, w: 30, d: 18 };
const VOID_M_PR_DRIVEWAY = { x: 1063, z: 1275, w: 12, d: 6 };

// Kotak klip Void N (Cempaka Putih-Rawasari-Pulomas-Jatinegara): lubang internal
// antara core OSM (barat), Void J (utara), Void F (timur), dan Void L (tenggara).
const VOID_N_CLIP_BOX = { minX: 317, maxX: 960, minZ: -615, maxZ: 560 };

// Tapak empat anchor lama yang duduk di dalam band N; PJU, pohon, dan jembatan
// dijauhkan dari tapak agar massa anchor tidak tertimpa fabric baru.
const VOID_N_ANCHOR_SITES = [
  [300, 340, 486, 526],      // Menara Saidah
  [620, 712, 250, 315],      // Stasiun Jatinegara
  [900, 960, -100, -15],     // Jakarta International Velodrome
  [470, 575, -615, -565]     // Wisma Atlet Kemayoran
];

// Empat blok infill eastjakarta lama yang duduk di dalam band N (comm
// Rawamangun, comm Jatinegara, comm Otista, res Cipinang). Rect sudah
// dilebihkan setengah lebar bangunan agar rumah N2 tidak menimpa atap lama.
const VOID_N_LEGACY_RECTS = [
  [850, 1050, -130, 30],
  [590, 730, 210, 370],
  [610, 750, 530, 690],
  [730, 890, 270, 490]
];

// Kotak klip Void O (Depok utara: Kampus UI-Pondok Cina-Margonda-Depok Lama):
// perpanjangan selatan Void H. Tanpa anchor baru; utara menempel H (z=2230),
// timur menempel G (x=380, z 2230-2710), barat/selatan tepi dunia terbuka.
const VOID_O_CLIP_BOX = { minX: -240, maxX: 380, minZ: 2230, maxZ: 2790 };

// Kampus UI + lima danaunya disisihkan dari infill: union jalan kampus
// x -22..129 / z 2230..2505 plus danau sampai z 2513, diberi margin.
const VOID_O_CAMPUS_RECT = [-32, 142, 2230, 2556];

// Strip seam di tepi timur clip Void F. Infill K berhenti sebelum x=2012 agar
// deret ruko dua tahap tidak saling menimpa di sekitar x=1995.
const VOID_K_LEGACY_INFILL_RECTS = [
  [1978, 2012, -150, 560]
];

// Lahan Park-and-Ride Ujung Menteng untuk Tahap 4. Plot menempel Jalan Satria
// Raya di utara dan tetap berjarak dari Jalan Menteng Niaga di barat daya.
const VOID_K_PR_PLOT = { x: 2050, z: -160, w: 30, d: 18 };
const VOID_K_PR_DRIVEWAY = { x: 2050, z: -148, w: 6, d: 6 };

// Jahitan tepi dataset: dataset dikurasi terpisah, jadi jalan/air sering
// berhenti beberapa puluh unit di dalam garis seam. Endpoint yang benar-benar
// buntu (tidak tersambung way lain di dataset yang sama) disambung ke geometri
// tetangga supaya tidak tampil sebagai jalan/pulau air buntu di batas void.
const SEAM_STITCH_BAND = 14;
const SEAM_STITCH_MIN = 8;
const SEAM_SELF_JOIN_EPS = 4;
const SEAM_ROAD_STITCH_MAX = 70;
const SEAM_WATER_STITCH_MAX = 80;
const SEAM_EJ = { axis: 'x', value: 1330, min: -1105, max: -615 };
const SEAM_EK = { axis: 'z', value: -470, min: 1330, max: 2145 };
const SEAM_KF_HORIZONTAL = { axis: 'z', value: -150, min: 1330, max: 1995 };
const SEAM_KF_VERTICAL = { axis: 'x', value: 1995, min: -150, max: 560 };
const SEAM_FL = { axis: 'z', value: 560, min: 960, max: 1800 };
const SEAM_LM = { axis: 'z', value: 960, min: 960, max: 1800 };
const SEAM_MG = { axis: 'z', value: 1375, min: 960, max: 1450 };
const SEAM_N_CORE = { axis: 'x', value: 317, min: -493, max: 560 };
const SEAM_N_J = { axis: 'z', value: -615, min: 317, max: 960 };
const SEAM_N_F = { axis: 'x', value: 960, min: -150, max: 560 };
const VOID_P_CLIP_BOX = { minX: -240, maxX: 380, minZ: 560, maxZ: 1120 };
const VOID_P_ANCHOR_SITES = [
  [-135, -55, 735, 815],   // Kemang Village
  [-225, -135, 1065, 1110], // Arkadia Green Park
  [-140, -90, 1015, 1055]   // Alamanda / 18 Office Park
];
const VOID_P_LEGACY_RECTS = [
  [-138, -52, 715, 835] // Klaster butik Kemang legacy di buildSouthJakartaInfillAndParks
];

const VOID_Q_CLIP_BOX = { minX: 380, maxX: 960, minZ: 560, maxZ: 1375 };
const VOID_Q_ANCHOR_SITES = [
  [835, 960, 940, 1105],  // Bandara Halim Perdanakusuma (apron & landasan)
  [675, 755, 685, 765],   // Simpang Susun Cawang
  [850, 925, 1330, 1375]  // Terminal Pinang Ranti
];
const VOID_Q_LEGACY_RECTS = [
  [610, 750, 560, 700],   // Blok komersial Otista-Cawang legacy
  [790, 960, 870, 1130]   // Kompleks aviasi & barak militer Halim legacy
];

const SEAM_O_H = { axis: 'z', value: 2230, min: -240, max: 380 };
const SEAM_O_G = { axis: 'x', value: 380, min: 2230, max: 2710 };
const SEAM_HG = { axis: 'x', value: 380, min: 1375, max: 2230 };
const SEAM_HI = { axis: 'x', value: -240, min: 1120, max: 1460 };
const SEAM_P_CORE = { axis: 'z', value: 560, min: -240, max: 317 };
const SEAM_P_N = { axis: 'z', value: 560, min: 317, max: 380 };
const SEAM_PI = { axis: 'x', value: -240, min: 560, max: 1120 };
const SEAM_PH = { axis: 'z', value: 1120, min: -240, max: 380 };
const SEAM_PQ = { axis: 'x', value: 380, min: 560, max: 1120 };
const SEAM_QN = { axis: 'z', value: 560, min: 380, max: 960 };
const SEAM_QH = { axis: 'x', value: 380, min: 1120, max: 1375 };
const SEAM_QG = { axis: 'z', value: 1375, min: 380, max: 960 };
const SEAM_QL = { axis: 'x', value: 960, min: 560, max: 960 };
const SEAM_QM = { axis: 'x', value: 960, min: 960, max: 1375 };

const VOID_R_CLIP_BOX = { minX: -860, maxX: 317, minZ: -1050, maxZ: -493 };
const VOID_R_CLIP_BOXES = [
  { minX: -860, maxX: -360, minZ: -740, maxZ: -560 },
  { minX: -650, maxX: -360, minZ: -560, maxZ: -493 },
  { minX: -360, maxX: 60, minZ: -1050, maxZ: -493 },
  { minX: 60, maxX: 317, minZ: -615, maxZ: -493 }
];
const VOID_R_ANCHOR_SITES = [
  [-160, -80, -720, -640],   // Glodok Chinatown
  [-190, -116, -900, -828],  // Jembatan Kota Intan
  [-255, -155, -1020, -920], // Pelabuhan Sunda Kelapa
  [232, 302, -552, -493],    // Menara ATC Kemayoran
  [-360, -290, -1050, -980]  // Tepian timur Waduk Pluit
];
const VOID_R_LEGACY_RECTS = [
  [-205, -50, -755, -605],   // Ruko Peranakan Glodok & Petak Sembilan
  [-290, -240, -1050, -935]  // Townhouse Penjaringan-Pluit timur legacy
];
const SEAM_R_CORE = { axis: 'z', value: -493, min: -650, max: 317 };
const SEAM_R_D_VERT = { axis: 'x', value: -360, min: -1050, max: -740 };
const SEAM_R_D_HORIZ = { axis: 'z', value: -740, min: -860, max: -360 };
const SEAM_R_J_VERT = { axis: 'x', value: 60, min: -1050, max: -615 };
const SEAM_R_J_HORIZ = { axis: 'z', value: -615, min: 60, max: 317 };
const SEAM_R_N = { axis: 'x', value: 317, min: -615, max: -493 };
const SEAM_R_T = { axis: 'z', value: -560, min: -860, max: -650 };

const VOID_S_CLIP_BOX = { minX: 960, maxX: 1330, minZ: -615, maxZ: -150 };
const VOID_S_ANCHOR_SITES = [
  [1135, 1265, -595, -468]   // Mall Kelapa Gading & La Piazza
];
const SEAM_S_N = { axis: 'x', value: 960, min: -615, max: -150 };
const SEAM_S_J = { axis: 'z', value: -615, min: 960, max: 1330 };
const SEAM_S_F = { axis: 'z', value: -150, min: 960, max: 1330 };
const SEAM_S_E = { axis: 'x', value: 1330, min: -615, max: -470 };
const SEAM_S_K = { axis: 'x', value: 1330, min: -470, max: -150 };

const VOID_T_CLIP_BOX = { minX: -860, maxX: -650, minZ: -560, maxZ: 535 };
const VOID_T_ANCHOR_SITES = [
  [-810, -740, -295, -225],  // RS Graha Kedoya
  [-825, -755, -130, -60],   // Wang Residence Kedoya
  [-745, -675, -245, -175],  // IPEKA Greenville
  [-715, -645, -195, -125],  // Sentra Kuliner Greenville
  [-820, -750, -5, 65],      // MNC Studios & Museum MACAN
  [-810, -740, 175, 245]     // Sentra Pos Pengumben
];
const SEAM_T_CORE = { axis: 'x', value: -650, min: -493, max: 535 };
const SEAM_T_C = { axis: 'x', value: -860, min: -560, max: 535 };
const SEAM_T_R = { axis: 'z', value: -560, min: -860, max: -650 };
const SEAM_T_I = { axis: 'z', value: 535, min: -860, max: -650 };

const VOID_U_CLIP_BOX = { minX: -1520, maxX: -860, minZ: -1150, maxZ: -560 };
const VOID_U_ANCHOR_SITES = [
  [-1270, -1130, -610, -560] // Cengkareng Business City (utara garis -560)
];
const SEAM_U_D_HORIZ = { axis: 'z', value: -740, min: -1340, max: -860 };
const SEAM_U_D_VERT = { axis: 'x', value: -1340, min: -1150, max: -740 };
const SEAM_U_C = { axis: 'z', value: -560, min: -1440, max: -860 };
const SEAM_U_R = { axis: 'x', value: -860, min: -740, max: -560 };

const VOID_V_CLIP_BOX = { minX: 520, maxX: 1330, minZ: -1360, maxZ: -1105 };
const VOID_V_ANCHOR_SITES = [
  [770, 890, -1290, -1175]   // Pelabuhan Tanjung Priok
];
const VOID_V_LEGACY_RECTS = [
  [715, 995, -1325, -1195],  // Terminal Peti Kemas JICT & Priok
  [730, 940, -1190, -1115]   // Kompleks Pergudangan Logistik Priok
];
const SEAM_V_J = { axis: 'z', value: -1105, min: 520, max: 1330 };
const SEAM_V_E = { axis: 'x', value: 1330, min: -1360, max: -1105 };

const getJakartaShorelineZ = (x) => {
  const pts = JAKARTA_COASTLINE_OSM.shoreline;
  let maxZ = -1050;
  let found = false;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    if ((ax <= x && x <= bx) || (bx <= x && x <= ax)) {
      const dx = bx - ax;
      const z = Math.abs(dx) < 1e-6 ? Math.max(az, bz) : az + ((bz - az) * (x - ax)) / dx;
      if (!found || z > maxZ) {
        maxZ = z;
        found = true;
      }
    }
  }
  return maxZ;
};

// Jahit ujung utara rel Senen-Kemayoran bangun-tangan (255, -670) ke ujung
// selatan dataset KRL Tanjung Priuk-Kemayoran (222,6, -615,2).
const VOID_J_RAIL_CONNECTOR = [
  [255.0, -670.0],
  [246.0, -652.0],
  [234.0, -632.0],
  [222.6, -615.2]
];

// Tapak anchor lama yang beririsan bbox Void J; massa bawaan ketiganya
// (stadion, Dufan, JIExpo) tidak boleh tertimpa infill.
const VOID_J_NEIGHBOR_SITES = [
  [440, 616, -1055, -935],   // jis-stadium x=528 z=-995
  [80, 215, -1080, -930],    // ancol-dufan x=147 z=-999
  [248, 372, -750, -638]     // jiexpo-kemayoran x=309.5 z=-691.4
];

// Massa bangun-tangan yang sudah ada di dalam bbox Void J: tiga baris Sunter
// di x=505/655/795 dan strip ruko Kelapa Gading x=1110-1285.
const VOID_J_LEGACY_INFILL_RECTS = [
  [491, 519, -866, -638],
  [641, 669, -866, -638],
  [781, 809, -866, -638],
  [1098, 1302, -775, -612]
];

// Lahan Park-and-Ride Ancol untuk Tahap 4, dijaga agar tidak ditempati infill.
// Digeser dari sisi timur Pademangan VI agar plaza tidak menimpa jalan maupun
// waterway yang melintas di depan lahan lama.
const VOID_J_PR_PLOT = { x: 299, z: -911, w: 30, d: 18 };
const VOID_J_PR_DRIVEWAY = { x: 309, z: -903, w: 6, d: 6 };

// Rect massa lama yang tidak boleh ditimpa infill Void I: blok Kebayoran/
// Pondok Indah (inti Jakarta Selatan) dan strip selatan infill Void C.
const VOID_I_LEGACY_INFILL_RECTS = [
  [-600, -50, 470, 1010],
  [-1428, -1092, 422, 583]
];

// Jahit ujung utara koridor KRL Void I (-387,4 / 271,9) ke ujung selatan
// jaringan rel inti Jakarta (-373,6 / 205,1); dataset berhenti di klip z=270.
const VOID_I_RAIL_CONNECTOR = [
  [-387.4, 271.9],
  [-382.5, 248.0],
  [-373.6, 205.1]
];

// OBB overlap untuk footprint atap infill; penetrasi di bawah toleransi
// dianggap bersentuhan agar deret ruko bertembok parti boleh menempel.
// Titik-dalam-polygon untuk situ/waduk Void G; ring dataset selalu tertutup.
const pointInPolygon = (x, z, points) => {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i][0];
    const zi = points[i][1];
    const xj = points[j][0];
    const zj = points[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
};

const roofRectsOverlap = (a, b, tolerance) => {
  const cosA = Math.cos(a.rotY || 0);
  const sinA = Math.sin(a.rotY || 0);
  const cosB = Math.cos(b.rotY || 0);
  const sinB = Math.sin(b.rotY || 0);
  const axes = [
    [cosA, -sinA],
    [sinA, cosA],
    [cosB, -sinB],
    [sinB, cosB]
  ];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const halfWa = a.rw * 0.5;
  const halfDa = a.rd * 0.5;
  const halfWb = b.rw * 0.5;
  const halfDb = b.rd * 0.5;
  for (let i = 0; i < axes.length; i++) {
    const nx = axes[i][0];
    const nz = axes[i][1];
    const distance = Math.abs(dx * nx + dz * nz);
    const reachA = halfWa * Math.abs(cosA * nx - sinA * nz) + halfDa * Math.abs(sinA * nx + cosA * nz);
    const reachB = halfWb * Math.abs(cosB * nx - sinB * nz) + halfDb * Math.abs(sinB * nx + cosB * nz);
    if (reachA + reachB - distance <= tolerance) return false;
  }
  return true;
};

export class CityScene {
  constructor(scene) {
    this.scene = scene;
    this.proceduralGroup = new THREE.Group();
    this.proceduralGroup.name = "procedural-city-group";
    this.scene.add(this.proceduralGroup);

    this.interactiveObjects = [];
    this.vehicles = [];
    this.vehicleMeshes = null;
    this.vehicleDummy = new THREE.Object3D();
    this.animatedTrains = [];
    this.voidCTransitLabels = [];
    this.voidDTransitLabels = [];
    this.voidETransitLabels = [];
    this.voidFTransitLabels = [];
    this.voidGTransitLabels = [];
    this.voidHTransitLabels = [];
    this.voidITransitLabels = [];
    this.voidJTransitLabels = [];
    this.voidKTransitLabels = [];
    this.voidLTransitLabels = [];
    this.voidMTransitLabels = [];
    this.pjuLampTransforms = [];
    this.mergedPjuLampTransforms = [];
    this.pjuLightPool = [];
    this.pjuLightPoolSize = 12;
    this.pjuLightsActive = false;
    this.currentTimePreset = 'day';
    this.lastPjuLightPosition = new THREE.Vector3(Infinity, Infinity, Infinity);
    this.nightMaterials = [];
    this.glowMaterials = [];
    this.init();
  }

  setProceduralVisible(visible) {
    this.proceduralGroup.visible = visible;
  }

  init() {
    this.buildGroundAndGrid();
    this.buildWaterways();
    this.buildRoadNetwork();
    this.buildElevatedRailway();
    this.buildLrtCibuburViaduct();
    this.buildCentralJakartaEastCorridor();
    this.buildCentralJakartaEastInfillAndDistricts();
    this.buildSouthJakartaCorridor();
    this.buildSouthJakartaInfillAndParks();
    this.buildNorthJakartaInfrastructure();
    this.buildNorthJakartaInfillAndLogistics();
    this.buildWestJakartaInfrastructure();
    this.buildWestJakartaInfillAndDistricts();
    this.buildVoidBDaanMogot();
    this.buildVoidCMeruya();
    this.buildVoidCInfill();
    this.buildVoidCTransit();
    this.buildVoidDPenjaringan();
    this.buildVoidDInfill();
    this.buildVoidDTransit();
    this.buildVoidECilincing();
    this.buildVoidEInfill();
    this.buildVoidETransit();
    this.buildVoidFCakung();
    this.buildVoidFInfill();
    this.buildVoidFTransit();
    this.buildVoidGPasarRebo();
    this.buildVoidGInfill();
    this.buildVoidGTransit();
    this.buildVoidHPasarMinggu();
    this.buildVoidHInfill();
    this.buildVoidHTransit();
    this.buildVoidIBintaro();
    this.buildVoidIInfill();
    this.buildVoidITransit();
    this.buildVoidJNorthJakarta();
    this.buildVoidJInfill();
    this.buildVoidJTransit();
    this.buildVoidK();
    this.buildVoidKInfill();
    this.buildVoidKTransit();
    this.buildVoidL();
    this.buildVoidLInfill();
    this.buildVoidLTransit();
    this.buildVoidM();
    this.buildVoidMInfill();
    this.buildVoidMTransit();
    this.buildVoidNFabric();
    this.buildVoidNInfill();
    this.buildVoidOFabric();
    this.buildVoidOInfill();
    this.buildVoidPFabric();
    this.buildVoidPInfill();
    this.buildVoidQFabric();
    this.buildVoidQInfill();
    this.buildVoidRFabric();
    this.buildVoidRInfill();
    this.buildVoidSFabric();
    this.buildVoidSInfill();
    this.buildVoidTFabric();
    this.buildVoidTInfill();
    this.buildVoidUFabric();
    this.buildVoidUInfill();
    this.buildVoidVFabric();
    this.buildVoidVInfill();
    this.buildVoidBInfillAndIndustry();
    this.buildVoidBTransit();
    this.buildEastJakartaInfrastructure();
    this.buildEastJakartaInfillAndDistricts();
    this.buildLandmarks();
    this.buildUrbanDistricts();
    this.buildDistrictPju();
    this.buildStreetVegetation();
    this.buildStreetLampInstances();
    this.buildPjuLightPool();
    this.buildTraffic();
    this.collectGlowMaterials();
  }

  /**
   * Expansive Jakarta ground plane with subtle urban coordinate grid
   */
  buildGroundAndGrid() {
    const groundGeo = new THREE.PlaneGeometry(5800, 5800);
    groundGeo.rotateX(-Math.PI / 2);
    this.groundMat = new THREE.MeshStandardMaterial({
      color: 0x283344,
      roughness: 0.92,
      metalness: 0.08
    });
    const ground = new THREE.Mesh(groundGeo, this.groundMat);
    ground.receiveShadow = true;
    ground.position.y = -0.15;
    this.proceduralGroup.add(ground);

    this.gridHelper = new THREE.GridHelper(5600, 280, 0x3e4c63, 0x334155);
    this.gridHelper.material.transparent = true;
    this.gridHelper.material.opacity = 0.4;
    this.gridHelper.position.y = -0.08;
    this.proceduralGroup.add(this.gridHelper);
  }

  /**
   * Helper to place a flat road or canal strip between two (x, z) points
   */
  addLinearStrip(x1, z1, x2, z2, width, y, material, receiveShadow = true) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.sqrt(dx * dx + dz * dz);
    const angle = Math.atan2(dx, dz);

    const geo = new THREE.PlaneGeometry(width, len);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set((x1 + x2) / 2, y, (z1 + z2) / 2);
    mesh.rotation.y = angle;
    mesh.receiveShadow = receiveShadow;
    this.proceduralGroup.add(mesh);
    return mesh;
  }

  /**
   * Dukuh Atas Bridge over the real OpenStreetMap Kanal Banjir Barat waterway
   * (All rivers, canals, and reservoirs are rendered directly from real OSM polygons/ways in renderOSMLayers)
   */
  buildWaterways() {
    const bankMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8 });

    // 1. Jembatan Dukuh Atas (Sudirman - Thamrin melintasi Kanal Banjir Barat pada [-3, 100])
    const dukuhAtasBridge = new THREE.Mesh(new THREE.BoxGeometry(36, 1.2, 26), bankMat);
    dukuhAtasBridge.position.set(-3, 0.35, 100);
    this.proceduralGroup.add(dukuhAtasBridge);

    // 2. Jembatan Tomang (Jl. Tomang Raya melintasi Kanal Banjir Barat ke arah Kyai Caringin)
    const tomangBridge = new THREE.Mesh(new THREE.BoxGeometry(32, 1.2, 24), bankMat);
    tomangBridge.position.set(-247.5, 0.35, -305.5);
    tomangBridge.rotation.y = -0.58;
    this.proceduralGroup.add(tomangBridge);

    // 3. Jembatan Roxy (Jl. Kyai Tapa melintasi Kanal Banjir Barat ke arah Hasyim Ashari)
    const roxyBridge = new THREE.Mesh(new THREE.BoxGeometry(32, 1.2, 22), bankMat);
    roxyBridge.position.set(-320.5, 0.35, -408.0);
    roxyBridge.rotation.y = 0.05;
    this.proceduralGroup.add(roxyBridge);

    // 4. Jembatan Tanjung Duren Raya (Melintasi Kali Grogol di depan Podomoro City)
    const tjDurenBridge = new THREE.Mesh(new THREE.BoxGeometry(22, 1.2, 16), bankMat);
    tjDurenBridge.position.set(-452.0, 0.35, -266.0);
    tjDurenBridge.rotation.y = -0.12;
    this.proceduralGroup.add(tjDurenBridge);

    // 5. Jembatan Kemanggisan Utama (Melintasi Kali Grogol di Kemanggisan)
    const kemanggisanBridge = new THREE.Mesh(new THREE.BoxGeometry(20, 1.2, 15), bankMat);
    kemanggisanBridge.position.set(-412.0, 0.35, -23.0);
    kemanggisanBridge.rotation.y = -0.25;
    this.proceduralGroup.add(kemanggisanBridge);

    // 6. Jembatan Tol Tangerang (Melintasi aliran kali di Tomang Barat / Kebon Jeruk)
    const tolTangerangBridge = new THREE.Mesh(new THREE.BoxGeometry(24, 1.2, 28), bankMat);
    tolTangerangBridge.position.set(-482.0, 0.40, -212.0);
    tolTangerangBridge.rotation.y = -0.28;
    this.proceduralGroup.add(tolTangerangBridge);

    // 7. Jembatan Jatibaru / Jembatan Tinggi (Tanah Abang ke Petamburan melintasi KBB)
    const jatibaruBridge = new THREE.Mesh(new THREE.BoxGeometry(28, 1.2, 18), bankMat);
    jatibaruBridge.position.set(-178.0, 0.35, -140.0);
    jatibaruBridge.rotation.y = 0.42;
    this.proceduralGroup.add(jatibaruBridge);

    // 8. Jembatan Pejompongan / Penjernihan 1 (Karet Bivak ke Palmerah melintasi KBB)
    const pejomponganBridge = new THREE.Mesh(new THREE.BoxGeometry(26, 1.2, 18), bankMat);
    pejomponganBridge.position.set(-142.0, 0.35, 89.0);
    pejomponganBridge.rotation.y = -0.15;
    this.proceduralGroup.add(pejomponganBridge);

    // 9. Jembatan Rangka Baja Kereta Api KRL Karet (Melintasi KBB)
    const krlBridgeMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.8, roughness: 0.3 });
    const krlKbbBridge = new THREE.Mesh(new THREE.BoxGeometry(16, 1.6, 26), krlBridgeMat);
    krlKbbBridge.position.set(-136.0, 0.45, 62.0);
    krlKbbBridge.rotation.y = -0.65;
    this.proceduralGroup.add(krlKbbBridge);
  }

  /**
   * Helper to build a circular roundabout road ring with inner/outer curbs and lane markings
   */
  addRoundaboutRing(cx, cz, innerR, outerR, roadMat, swMat) {
    const group = new THREE.Group();
    group.position.set(cx, 0, cz);

    // Asphalt ring road around the fountain
    const roadGeo = new THREE.RingGeometry(innerR, outerR, 64);
    roadGeo.rotateX(-Math.PI / 2);
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.position.y = 0.065;
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    // Outer sidewalk ring
    const outerSwGeo = new THREE.RingGeometry(outerR, outerR + 3.5, 64);
    outerSwGeo.rotateX(-Math.PI / 2);
    const outerSw = new THREE.Mesh(outerSwGeo, swMat);
    outerSw.position.y = 0.14;
    outerSw.receiveShadow = true;
    group.add(outerSw);

    // Inner curb ring hugging the fountain pool wall
    const innerCurbGeo = new THREE.RingGeometry(Math.max(1, innerR - 1.2), innerR, 64);
    innerCurbGeo.rotateX(-Math.PI / 2);
    const innerCurb = new THREE.Mesh(
      innerCurbGeo,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.6 })
    );
    innerCurb.position.y = 0.16;
    group.add(innerCurb);

    // Circular lane markings inside the roundabout
    const laneMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, side: THREE.DoubleSide });
    [0.35, 0.68].forEach((t) => {
      const r = innerR + (outerR - innerR) * t;
      const laneGeo = new THREE.RingGeometry(r - 0.18, r + 0.18, 64);
      laneGeo.rotateX(-Math.PI / 2);
      const lane = new THREE.Mesh(laneGeo, laneMat);
      lane.position.y = 0.08;
      group.add(lane);
    });

    this.proceduralGroup.add(group);
  }

  /**
   * Roundabout rings, Karet Flyover structure, and street lighting synced to real OpenStreetMap roads
   * (All street and highway ribbons are rendered directly from jakarta_osm.json in renderOSMLayers)
   */
  buildRoadNetwork() {
    const roundaboutAsphaltMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.78,
      metalness: 0.12
    });
    const swMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      roughness: 0.8
    });

    // 1. Tiga Bundaran Utama pada Koordinat Metrik Asli Peta Jakarta:
    //    - Bundaran HI (0, 0)
    //    - Bundaran Patung Kuda (-3, -215)
    //    - Bundaran Senayan (-316, 478)
    this.addRoundaboutRing(0, 0, 14.0, 23.0, roundaboutAsphaltMat, swMat);
    this.addRoundaboutRing(-3, -215, 14.5, 22.0, roundaboutAsphaltMat, swMat);
    this.addRoundaboutRing(-316, 478, 18.5, 26.0, roundaboutAsphaltMat, swMat);

    // 2. Struktur Jembatan Layang Flyover Karet (Jl. Prof. Dr. Satrio melintasi Jl. Jend. Sudirman di utara Sampoerna Strategic)
    const satrioFlyover = new THREE.Mesh(
      new THREE.BoxGeometry(110, 1.2, 10),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6 })
    );
    satrioFlyover.position.set(-82, 5.8, 294);
    satrioFlyover.rotation.y = -0.32;
    satrioFlyover.castShadow = true;
    this.proceduralGroup.add(satrioFlyover);

    // 3. Struktur Flyover Simpang Susun Tomang (Tol Dalam Kota & Tol Tangerang di atas Simpang Tomang)
    const tomangFlyoverGroup = new THREE.Group();
    const elevatedHighwayMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6 });
    const pierMat = new THREE.MeshStandardMaterial({ color: 0x64748b });

    const tomangDeck = new THREE.Mesh(new THREE.BoxGeometry(110, 1.2, 11), elevatedHighwayMat);
    tomangDeck.position.set(-418, 5.4, -224);
    tomangDeck.rotation.y = -0.46;
    tomangDeck.castShadow = true;
    tomangFlyoverGroup.add(tomangDeck);

    const tomangRamp = new THREE.Mesh(new THREE.BoxGeometry(65, 1.0, 7.5), elevatedHighwayMat);
    tomangRamp.position.set(-440, 4.8, -222);
    tomangRamp.rotation.y = -0.25;
    tomangRamp.castShadow = true;
    tomangFlyoverGroup.add(tomangRamp);

    [-35, 0, 35].forEach((offset) => {
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.4, 5.4, 8), pierMat);
      pier.position.set(-418 + offset * Math.sin(-0.46), 2.7, -224 + offset * Math.cos(-0.46));
      tomangFlyoverGroup.add(pier);
    });
    this.proceduralGroup.add(tomangFlyoverGroup);

    // 4. Struktur Flyover Simpang Grogol (Jembatan Layang Grogol)
    const grogolFlyoverGroup = new THREE.Group();
    const grogolDeck = new THREE.Mesh(new THREE.BoxGeometry(85, 1.2, 10), elevatedHighwayMat);
    grogolDeck.position.set(-484, 5.0, -403);
    grogolDeck.rotation.y = -0.28;
    grogolDeck.castShadow = true;
    grogolFlyoverGroup.add(grogolDeck);

    [-25, 25].forEach((offset) => {
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 5.0, 8), pierMat);
      pier.position.set(-484 + offset * Math.sin(-0.28), 2.5, -403 + offset * Math.cos(-0.28));
      grogolFlyoverGroup.add(pier);
    });
    this.proceduralGroup.add(grogolFlyoverGroup);

    // 5. Lampu Jalan PJU sepanjang koridor lurus Jl. M.H. Thamrin & Jl. Medan Merdeka Barat
    for (let z = -325; z <= 85; z += 38) {
      if (Math.abs(z) < 32 || Math.abs(z + 215) < 28) continue;
      this.createStreetLamp(-16.5, z, true);
      this.createStreetLamp(16.5, z, false);
    }

    // 6. Lampu Jalan PJU sepanjang koridor Jalan Letjen S. Parman (Grogol -> Tomang -> Slipi)
    for (let z = -390; z <= 70; z += 45) {
      const t = (z + 390) / 460;
      const x = -482 + t * 152;
      this.createStreetLamp(x - 7.5, z, true);
      this.createStreetLamp(x + 7.5, z, false);
    }

    // 7. Lampu Jalan PJU Koridor Penghubung: Tanah Abang, Palmerah, Tomang, dan Tanjung Duren
    for (let z = -140; z <= -70; z += 35) {
      this.createStreetLamp(-125, z, true);
    }
    for (let z = 220; z <= 290; z += 35) {
      this.createStreetLamp(-285, z, true);
    }
    for (let x = -380; x <= -260; x += 40) {
      this.createStreetLamp(x, -305, false);
    }
    for (let z = -320; z <= -240; z += 40) {
      this.createStreetLamp(-495, z, true);
    }
  }

  /**
   * Jalur Kereta Api Layang (Elevated Railway Viaduct) sesuai kurva asli OpenStreetMap:
   * Juanda (105, -388) -> Stasiun Gambir (107, -259) -> Stasiun Gondangdia (140, -108)
   * -> Stasiun Cikini (188, 65) -> Manggarai (225, 175)
   */
  buildElevatedRailway() {
    const viaductMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65 });
    const railTrackMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7 });
    const pierMat = new THREE.MeshStandardMaterial({ color: 0x64748b });

    const points = [
      [105, -388],
      [95, -330],
      [99, -290],
      [107, -259], // Stasiun Gambir
      [116, -233],
      [132, -147],
      [140, -108], // Stasiun Gondangdia
      [164, -22],
      [188, 65],   // Stasiun Cikini
      [225, 175]   // Menuju Manggarai
    ];

    for (let i = 0; i < points.length - 1; i++) {
      const [x1, z1] = points[i];
      const [x2, z2] = points[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.sqrt(dx * dx + dz * dz);
      const angle = Math.atan2(dx, dz);

      const deck = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.8, len + 1.5), viaductMat);
      deck.position.set((x1 + x2) / 2, 9.5, (z1 + z2) / 2);
      deck.rotation.y = angle;
      deck.castShadow = true;
      this.proceduralGroup.add(deck);

      const track = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.3, len + 1.5), railTrackMat);
      track.position.set((x1 + x2) / 2, 10.55, (z1 + z2) / 2);
      track.rotation.y = angle;
      this.proceduralGroup.add(track);

      const steps = Math.max(1, Math.floor(len / 26));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 9.5, 8), pierMat);
        pier.position.set(x1 + dx * t, 4.75, z1 + dz * t);
        this.proceduralGroup.add(pier);
      }
    }

    // Atap Stasiun Layang Gondangdia & Cikini pada koordinat OSM aslinya
    [
      { x: 140, z: -108, rot: 0.22 },
      { x: 188, z: 65, rot: 0.28 }
    ].forEach((st) => {
      const stRoof = new THREE.Mesh(
        new THREE.BoxGeometry(13, 3.5, 40),
        new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 })
      );
      stRoof.position.set(st.x, 12.2, st.z);
      stRoof.rotation.y = st.rot;
      stRoof.castShadow = true;
      this.proceduralGroup.add(stRoof);
    });
  }

  /**
   * Viaduk layang LRT Jabodebek Lin Cibubur (Cawang - Ciracas - Harjamukti).
   * Dek, flange merah, dan rel digabung per material, tiang menyusul terpisah.
   */
  buildLrtCibuburViaduct() {
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });
    const flangeMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.45 });
    const trackMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7 });
    const pierMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6 });

    const deckGeos = [];
    const flangeGeos = [];
    const trackGeos = [];
    const pierGeos = [];
    const deckY = 15.0;

    const pushBox = (geos, w, h, d, x, cy, z, angle) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      geo.rotateY(angle);
      geo.translate(x, cy, z);
      geos.push(geo);
    };

    for (let i = 0; i < LRT_CIBUBUR_CORRIDOR.length - 1; i++) {
      const [x1, z1] = LRT_CIBUBUR_CORRIDOR[i];
      const [x2, z2] = LRT_CIBUBUR_CORRIDOR[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      pushBox(deckGeos, 6.8, 1.4, len + 0.6, mx, deckY, mz, angle);

      [-3.3, 3.3].forEach((rx) => {
        const ox = Math.cos(angle) * rx;
        const oz = -Math.sin(angle) * rx;
        pushBox(flangeGeos, 0.3, 0.9, len + 0.6, mx + ox, deckY + 0.8, mz + oz, angle);
      });

      [-1.3, 1.3].forEach((tx) => {
        const ox = Math.cos(angle) * tx;
        const oz = -Math.sin(angle) * tx;
        pushBox(trackGeos, 0.9, 0.2, len + 0.6, mx + ox, deckY + 0.8, mz + oz, angle);
      });

      const piers = Math.max(1, Math.round(len / 46));
      for (let p = 1; p <= piers; p++) {
        const t = p / (piers + 1);
        const pier = new THREE.CylinderGeometry(1.1, 1.3, deckY, 10);
        pier.translate(x1 + dx * t, deckY * 0.5, z1 + dz * t);
        pierGeos.push(pier);
      }
    }

    // Terminus Harjamukti: peron samping, kanopi, kolom, dan blok ujung rel
    const [endX, endZ] = LRT_CIBUBUR_CORRIDOR[LRT_CIBUBUR_CORRIDOR.length - 1];
    const [prevX, prevZ] = LRT_CIBUBUR_CORRIDOR[LRT_CIBUBUR_CORRIDOR.length - 2];
    const tdx = endX - prevX;
    const tdz = endZ - prevZ;
    const tlen = Math.hypot(tdx, tdz);
    const tangle = Math.atan2(tdx, tdz);
    const ux = tdx / tlen;
    const uz = tdz / tlen;
    const nx = tdz / tlen;
    const nz = -tdx / tlen;

    const platformGeos = [];
    const terminusCanopyGeos = [];
    const terminusColumnGeos = [];
    const terminusBufferGeos = [];

    const platformX = endX - ux * 13 - nx * 6.5;
    const platformZ = endZ - uz * 13 - nz * 6.5;
    pushBox(platformGeos, 8, 1.2, 30, platformX, deckY + 0.1, platformZ, tangle);
    pushBox(terminusCanopyGeos, 10, 0.4, 32, platformX, deckY + 5.2, platformZ, tangle);
    [-11, 11].forEach((along) => {
      [-3, 3].forEach((across) => {
        const cx = platformX + ux * along + nx * across;
        const cz = platformZ + uz * along + nz * across;
        pushBox(terminusColumnGeos, 0.35, 4.6, 0.35, cx, deckY + 2.95, cz, tangle);
      });
    });
    pushBox(terminusBufferGeos, 6.8, 2.4, 2, endX + ux * 1.4, deckY + 1.2, endZ + uz * 1.4, tangle);

    const terminusMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.7 });
    const terminusCanopyMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.45 });
    const terminusSteelMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.55, metalness: 0.4 });
    const terminusBufferMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.5 });

    const addMerged = (geos, material, name, castShadow = false) => {
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    addMerged(deckGeos, deckMat, 'lrtcibubur-deck', true);
    addMerged(flangeGeos, flangeMat, 'lrtcibubur-flange');
    addMerged(trackGeos, trackMat, 'lrtcibubur-track');
    addMerged(pierGeos, pierMat, 'lrtcibubur-piers', true);
    addMerged(platformGeos, terminusMat, 'lrtcibubur-terminus-platform', true);
    addMerged(terminusCanopyGeos, terminusCanopyMat, 'lrtcibubur-terminus-canopy', true);
    addMerged(terminusColumnGeos, terminusSteelMat, 'lrtcibubur-terminus-columns');
    addMerged(terminusBufferGeos, terminusBufferMat, 'lrtcibubur-terminus-buffer', true);
  }

  /**
   * Tahap 2: Jaringan Jalan Arteri & Jalur Rel Kereta Api Jakarta Pusat Bagian Timur
   * 1. Boulevard Ganda Jl. Benyamin Sueb Kemayoran (Dual Carriageway + 18m Green Runway Median)
   * 2. Bundaran Ondel-Ondel & Akses Jl. HBR Motik / Jl. Angkasa / Jl. Garuda
   * 3. Koridor Rel Kereta Api Ganda Senen - Kemayoran (Double Track Railway At-Grade + LAA Catenary)
   * 4. Simpang Lima Senen Interchange & Flyover Senen (h=5.6m)
   * 5. Aliran Kali Ciliwung Kwitang – Passer Baroe – Gunung Sahari & Jembatan Kanal
   * 6. Koridor Jl. Cikini Raya & Menteng Timur (Akses TIM) & Jl. Diponegoro
   * 7. Sistem Pencahayaan PJU & Penghijauan Palem Raja Boulevard Kemayoran
   */
  buildCentralJakartaEastCorridor() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      roughness: 0.8
    });
    const medianGrassMat = new THREE.MeshStandardMaterial({
      color: 0x15803d,
      roughness: 0.85
    });
    const flyoverMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.65
    });
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.7
    });
    const railBallastMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.95
    });
    const sleeperMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.8
    });
    const steelRailMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.88,
      roughness: 0.25
    });
    const catenaryMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.75,
      roughness: 0.35
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x0891b2,
      roughness: 0.1,
      metalness: 0.75
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const canalWallMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.85
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.8
    });
    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0x166534,
      roughness: 0.85
    });
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x543d2b,
      roughness: 0.9
    });

    // Helper: Build a multi-lane road segment with sidewalks and optional median
    const buildEastRoad = (x1, z1, x2, z2, roadWidth = 18, hasMedian = false, medianWidth = 2.4) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.1) return;
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      // Asphalt (top=0.26 di atas trotoar 0.22 agar bebas speedbump di simpang)
      const road = new THREE.Mesh(new THREE.BoxGeometry(roadWidth, 0.26, len + 0.15), roadMat);
      road.position.set(mx, 0.13, mz);
      road.rotation.y = angle;
      road.receiveShadow = true;
      this.proceduralGroup.add(road);

      // Sidewalks hanya untuk koridor lebar >= 12 dan flush top=0.22
      if (roadWidth >= 12) {
        const swWidth = 3.2;
        [-1, 1].forEach((dir) => {
          const sw = new THREE.Mesh(new THREE.BoxGeometry(swWidth, 0.22, len), sidewalkMat);
          const perpX = Math.cos(angle) * (roadWidth * 0.5 + swWidth * 0.5) * dir;
          const perpZ = -Math.sin(angle) * (roadWidth * 0.5 + swWidth * 0.5) * dir;
          sw.position.set(mx + perpX, 0.11, mz + perpZ);
          sw.rotation.y = angle;
          sw.receiveShadow = true;
          this.proceduralGroup.add(sw);
        });
      }

      // Median
      if (hasMedian && roadWidth >= 16) {
        const median = new THREE.Mesh(new THREE.BoxGeometry(medianWidth, 0.4, len), medianGrassMat);
        median.position.set(mx, 0.2, mz);
        median.rotation.y = angle;
        median.receiveShadow = true;
        this.proceduralGroup.add(median);
      }
    };

    // =========================================================================
    // 1. Benyamin Sueb Dual Carriageway & Kemayoran Boulevard Network
    // =========================================================================
    // Sumbu acuan Benyamin Sueb menghubungkan Simpang Angkasa (Z=-380),
    // Bundaran Ondel-Ondel (Z=-517), dan JIExpo Kemayoran (Z=-691.4).
    const westCarriagewayPoints = [
      [254.0, -380.0],
      [254.0, -500.0],
      [252.0, -534.0],
      [280.0, -620.0],
      [298.0, -691.4],
      [306.0, -755.0]
    ];

    const eastCarriagewayPoints = [
      [280.0, -380.0],
      [280.0, -500.0],
      [282.0, -534.0],
      [306.0, -620.0],
      [321.0, -691.4],
      [330.0, -755.0]
    ];

    for (let i = 0; i < westCarriagewayPoints.length - 1; i++) {
      const [x1, z1] = westCarriagewayPoints[i];
      const [x2, z2] = westCarriagewayPoints[i + 1];
      buildEastRoad(x1, z1, x2, z2, 13.5, false);
    }

    for (let i = 0; i < eastCarriagewayPoints.length - 1; i++) {
      const [x1, z1] = eastCarriagewayPoints[i];
      const [x2, z2] = eastCarriagewayPoints[i + 1];
      buildEastRoad(x1, z1, x2, z2, 13.5, false);
    }

    // Median Rumput Hijau Taman Eks-Runway Kemayoran (Width ~18m)
    // Segmen 1: Selatan Bundaran Ondel-Ondel
    const median1Len = 110;
    const median1 = new THREE.Mesh(new THREE.BoxGeometry(18, 0.28, median1Len), medianGrassMat);
    median1.position.set(267.2, 0.14, -440);
    this.proceduralGroup.add(median1);

    // Segmen 2: Utara Bundaran Ondel-Ondel s.d. Dekat JIExpo
    const median2Len = 110;
    const median2 = new THREE.Mesh(new THREE.BoxGeometry(18, 0.28, median2Len), medianGrassMat);
    median2.position.set(286.0, 0.14, -600);
    median2.rotation.y = 0.22;
    this.proceduralGroup.add(median2);

    // Bundaran Ondel-Ondel Road Ring
    this.addRoundaboutRing(267.2, -517.0, 16.0, 24.5, roadMat, sidewalkMat);

    // Koridor Silang Kemayoran:
    // A. Jl. HBR Motik (Barat - Timur melintasi Bundaran Ondel-Ondel)
    buildEastRoad(185.0, -517.0, 242.0, -517.0, 15, false);
    buildEastRoad(292.0, -517.0, 360.0, -517.0, 15, false);

    // B. Jl. Angkasa (Penghubung Gunung Sahari ke Kemayoran)
    buildEastRoad(175.0, -380.0, 350.0, -380.0, 18, true, 2.0);

    // C. Jl. Garuda (Kemayoran ke arah Senen barat)
    buildEastRoad(190.0, -340.0, 267.2, -340.0, 14, false);

    // =========================================================================
    // 2. Double Track Railway Senen - Kemayoran (At-Grade & LAA Catenary)
    // =========================================================================
    const railWaypoints = [
      [285.0, -80.0],
      [290.0, -170.0],
      [299.7, -288.7],
      [292.0, -380.0],
      [278.0, -480.0],
      [255.0, -670.0]
    ];

    for (let i = 0; i < railWaypoints.length - 1; i++) {
      const [x1, z1] = railWaypoints[i];
      const [x2, z2] = railWaypoints[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      // Gravel Ballast Bed
      const ballast = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.24, len + 0.4), railBallastMat);
      ballast.position.set(mx, 0.12, mz);
      ballast.rotation.y = angle;
      ballast.receiveShadow = true;
      this.proceduralGroup.add(ballast);

      // Sleepers (Bantalan Rel Beton)
      const sleeperCount = Math.max(2, Math.floor(len / 3.8));
      for (let s = 0; s < sleeperCount; s++) {
        const t = (s + 0.5) / sleeperCount;
        const sx = x1 + dx * t;
        const sz = z1 + dz * t;
        const sleeper = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.16, 0.5), sleeperMat);
        sleeper.position.set(sx, 0.22, sz);
        sleeper.rotation.y = angle;
        this.proceduralGroup.add(sleeper);
      }

      // 4 Steel Rails (2 Rel per Jalur Ganda)
      [-2.4, -1.0, 1.0, 2.4].forEach((railOffset) => {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, len + 0.4), steelRailMat);
        const perpX = Math.cos(angle) * railOffset;
        const perpZ = -Math.sin(angle) * railOffset;
        rail.position.set(mx + perpX, 0.32, mz + perpZ);
        rail.rotation.y = angle;
        this.proceduralGroup.add(rail);
      });

      // LAA Portal Catenary Poles (every ~35 meters)
      const catenaryCount = Math.max(1, Math.floor(len / 35.0));
      for (let c = 0; c < catenaryCount; c++) {
        const t = (c + 0.5) / catenaryCount;
        const cx = x1 + dx * t;
        const cz = z1 + dz * t;
        const catGroup = new THREE.Group();
        catGroup.position.set(cx, 0, cz);
        catGroup.rotation.y = angle;

        [-4.2, 4.2].forEach((px) => {
          const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 7.2, 6), catenaryMat);
          mast.position.set(px, 3.6, 0);
          catGroup.add(mast);
        });

        const crossbeam = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.35, 0.35), catenaryMat);
        crossbeam.position.set(0, 6.9, 0);
        catGroup.add(crossbeam);

        [-1.7, 1.7].forEach((wx) => {
          const wire = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, len / catenaryCount), catenaryMat);
          wire.position.set(wx, 5.8, 0);
          catGroup.add(wire);
        });

        this.proceduralGroup.add(catGroup);
      }
    }

    // =========================================================================
    // 3. Simpang Lima Senen Interchange & Flyover Senen (h=5.6m)
    // =========================================================================
    // Lima Ruas Jalan Arteri yang Memusat ke Simpang Lima Senen [260.2, -275.9]:
    // A. Jl. Senen Raya / Dr. Wahidin (Arah Pejambon / Banteng)
    buildEastRoad(260.2, -275.9, 155.0, -315.0, 18, true, 2.2);

    // B. Jl. Kwitang Raya / Prapatan (Arah Tugu Tani / Monas)
    buildEastRoad(260.2, -275.9, 115.0, -180.0, 18, true, 2.2);

    // C. Jl. Kramat Raya (Arah Salemba / UI)
    buildEastRoad(260.2, -275.9, 272.0, -70.0, 20, true, 2.5);

    // D. Jl. Letjen Suprapto (Arah Cempaka Putih / Galur ke Timur)
    buildEastRoad(260.2, -275.9, 440.0, -275.9, 22, true, 2.5);

    // E. Jl. Bungur Besar Raya (Arah Stasiun Senen & Kemayoran Selatan)
    buildEastRoad(260.2, -275.9, 299.7, -288.7, 15, false);
    buildEastRoad(299.7, -288.7, 298.0, -380.0, 15, false);

    // Flyover Simpang Lima Senen:
    // Jembatan layang melengkung dari Kwitang [180, -235] melewati atas Simpang Senen [260.2, -275.9]
    // dan jalur rel menuju Jl. Letjen Suprapto [338, -275.9].
    const flyoverPoints = [
      [180.0, -235.0, 1.2],
      [220.0, -258.0, 5.6],
      [260.2, -275.9, 5.8],
      [298.0, -275.9, 5.6],
      [338.0, -275.9, 1.2]
    ];

    for (let i = 0; i < flyoverPoints.length - 1; i++) {
      const [x1, z1, y1] = flyoverPoints[i];
      const [x2, z2, y2] = flyoverPoints[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;
      const my = (y1 + y2) * 0.5;

      const deck = new THREE.Mesh(new THREE.BoxGeometry(9.5, 1.4, len + 0.4), flyoverMat);
      deck.position.set(mx, my, mz);
      deck.rotation.y = angle;
      deck.castShadow = true;
      this.proceduralGroup.add(deck);

      [-4.5, 4.5].forEach((sideOffset) => {
        const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.0, len + 0.4), flyoverMat);
        const perpX = Math.cos(angle) * sideOffset;
        const perpZ = -Math.sin(angle) * sideOffset;
        parapet.position.set(mx + perpX, my + 0.9, mz + perpZ);
        parapet.rotation.y = angle;
        this.proceduralGroup.add(parapet);
      });

      if (my >= 4.0) {
        const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.4, my, 8), pierMat);
        pier.position.set(mx, my * 0.5, mz);
        pier.castShadow = true;
        this.proceduralGroup.add(pier);
      }
    }

    // =========================================================================
    // 4. Kali Ciliwung Kwitang - Passer Baroe - Gunung Sahari & Jembatan Kanal
    // =========================================================================
    const riverWaypoints = [
      [205.0, -80.0],
      [195.0, -180.0],
      [165.0, -280.0],
      [147.4, -424.8],
      [165.0, -530.0],
      [170.0, -750.0]
    ];

    for (let i = 0; i < riverWaypoints.length - 1; i++) {
      const [x1, z1] = riverWaypoints[i];
      const [x2, z2] = riverWaypoints[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      const water = new THREE.Mesh(new THREE.PlaneGeometry(14.0, len + 0.4), waterMat);
      water.rotation.x = -Math.PI / 2;
      water.rotation.z = -angle;
      water.position.set(mx, 0.04, mz);
      this.proceduralGroup.add(water);

      [-7.3, 7.3].forEach((sideOffset) => {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.45, len + 0.4), canalWallMat);
        const perpX = Math.cos(angle) * sideOffset;
        const perpZ = -Math.sin(angle) * sideOffset;
        wall.position.set(mx + perpX, 0.22, mz + perpZ);
        wall.rotation.y = angle;
        this.proceduralGroup.add(wall);
      });
    }

    // Jembatan-Jembatan Penyeberangan Sungai:
    // A. Jembatan Kwitang
    const kwitangBridge = new THREE.Mesh(new THREE.BoxGeometry(20, 1.2, 18), bridgeMat);
    kwitangBridge.position.set(195.0, 0.38, -195.0);
    kwitangBridge.rotation.y = -0.15;
    this.proceduralGroup.add(kwitangBridge);

    // B. Jembatan Pejambon / Wahidin
    const pejambonBridge = new THREE.Mesh(new THREE.BoxGeometry(22, 1.2, 18), bridgeMat);
    pejambonBridge.position.set(165.0, 0.38, -280.0);
    pejambonBridge.rotation.y = -0.25;
    this.proceduralGroup.add(pejambonBridge);

    // C. Jembatan Pintu Air Passer Baroe (di depan Landmark #45)
    const passerBaroeBridge = new THREE.Mesh(new THREE.BoxGeometry(18, 1.2, 16), bridgeMat);
    passerBaroeBridge.position.set(147.4, 0.38, -415.0);
    passerBaroeBridge.rotation.y = -0.12;
    this.proceduralGroup.add(passerBaroeBridge);

    // D. Jembatan Angkasa / Gunung Sahari
    const angkasaBridge = new THREE.Mesh(new THREE.BoxGeometry(22, 1.2, 18), bridgeMat);
    angkasaBridge.position.set(167.0, 0.38, -380.0);
    this.proceduralGroup.add(angkasaBridge);

    // =========================================================================
    // 5. Koridor Jalan Cikini Raya & Menteng Timur (Akses TIM)
    // =========================================================================
    buildEastRoad(140.0, -10.0, 180.0, -45.0, 14, false);
    buildEastRoad(180.0, -45.0, 217.9, -77.4, 14, false);
    buildEastRoad(217.9, -77.4, 195.0, -170.0, 14, false);

    // Jl. Diponegoro (Koneksi Megaria / Metropole ke UI Salemba / RSCM)
    buildEastRoad(135.0, 10.0, 280.0, 10.0, 18, true, 2.0);

    // =========================================================================
    // 6. Sistem Pencahayaan PJU & Penghijauan Palem Raja Boulevard Kemayoran
    // =========================================================================
    for (let z = -380; z >= -745; z -= 35) {
      const t = (z - (-380)) / (-755 - (-380));
      const xCenter = 267.2 + t * (318.0 - 267.2);

      const nearRoundabout = Math.abs(z - (-517.0)) < 26;
      const nearJIExpo = Math.abs(z - (-691.4)) < 22;

      if (!nearRoundabout && !nearJIExpo) {
        this.createStreetLamp(xCenter - 1.2, z, false);
        this.createStreetLamp(xCenter + 1.2, z, true);
        this.createTree(xCenter, z + 12, foliageMat, trunkMat, 1.25);
      }

      this.createStreetLamp(xCenter - 18.0, z, true);
      this.createStreetLamp(xCenter + 18.0, z, false);
    }

    for (let z = -260; z <= -85; z += 35) {
      const t = (z - (-260)) / (-85 - (-260));
      const kramatX = 260.2 + t * (272.0 - 260.2);
      this.createStreetLamp(kramatX - 11.0, z, true);
      this.createStreetLamp(kramatX + 11.0, z, false);
    }

    for (let x = 135; x <= 245; x += 35) {
      const t = (x - 135) / (245 - 135);
      const kwitangZ = -190 + t * (-270 - (-190));
      this.createStreetLamp(x, kwitangZ - 10.0, true);
      this.createStreetLamp(x, kwitangZ + 10.0, false);
    }
  }

  /**
   * Tahap 3: Infill Urban Fabric, Distrik Komersial & Permukiman Jakarta Pusat Timur
   * 1. Kawasan Kemayoran: Ruko Niaga Grand Palace & Golf Kemayoran (Wisma Atlet resmi memakai landmark #128 di Void J)
   * 2. Kawasan Senen & Kramat: Blok Grosir Pasar Senen (Blok III-VI), Ruko Kwitang, Sentra Kuliner Kramat & RSPAD Gatot Soebroto
   * 3. Kawasan Cikini & Salemba: Kampus IKJ, Gedung Metropole XXI (Megaria Art-Deco 1951), FKUI Salemba & RSCM
   * 4. Kawasan Passer Baroe & Sawah Besar: Arkade Toko Neoklasik, Gedung Kesenian Jakarta (GKJ 1821), & Kantor Filateli
   */
  buildCentralJakartaEastInfillAndDistricts() {
    const whiteWallMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
    const creamWallMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.55 });
    const greyWallMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65 });
    const terracottaRoofMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.75 });
    const darkRoofMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });
    const brickMat = new THREE.MeshStandardMaterial({ color: 0x9a3412, roughness: 0.85 });
    const glassBlueMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      metalness: 0.82,
      roughness: 0.18
    });
    const glassModernMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      metalness: 0.75,
      roughness: 0.25
    });
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85 });
    const timberMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.7 });
    const redCrossMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.3 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.85, roughness: 0.2 });

    // =========================================================================
    // 1. KAWASAN KEMAYORAN: RUKO NIAGA GRAND PALACE & GOLF SPRINGHILL
    // (Menara duplikat Wisma Atlet lama di X=232..350 dihapus; anchor resmi #128 berada di Void J [520.7, -608.4])
    // =========================================================================
    // Ruko Komersial Grand Palace Kemayoran (5 lantai, 18m)
    for (let z = -430; z >= -490; z -= 16) {
      const rukoWest = new THREE.Mesh(new THREE.BoxGeometry(16, 18, 12), creamWallMat);
      rukoWest.position.set(232, 9, z);
      rukoWest.castShadow = true;
      this.proceduralGroup.add(rukoWest);

      const rukoEast = new THREE.Mesh(new THREE.BoxGeometry(16, 18, 12), greyWallMat);
      rukoEast.position.set(302, 9, z);
      rukoEast.castShadow = true;
      this.proceduralGroup.add(rukoEast);
    }

    // Lapangan Hijau Golf Kemayoran (Springhill RTH)
    const golfPark = new THREE.Mesh(new THREE.BoxGeometry(60, 0.15, 80), grassMat);
    golfPark.position.set(360, 0.075, -460);
    golfPark.receiveShadow = true;
    this.proceduralGroup.add(golfPark);

    // Danau Golf Kemayoran
    const golfPondMat = this.registerNightMaterial(
      new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.15, metalness: 0.8 }),
      { emissive: WATER_NIGHT_EMISSIVE, nightIntensity: WATER_NIGHT_INTENSITY }
    );
    const golfPond = new THREE.Mesh(
      new THREE.CylinderGeometry(14, 14, 0.2, 24),
      golfPondMat
    );
    golfPond.position.set(360, 0.12, -460);
    this.proceduralGroup.add(golfPond);

    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      this.createTree(360 + Math.cos(angle) * 22, -460 + Math.sin(angle) * 30, grassMat, timberMat, 1.15);
    }

    // =========================================================================
    // 2. KAWASAN SENEN & KRAMAT: BLOK GROSIR, KWITANG & RSPAD
    // =========================================================================
    // Blok Grosir Pasar Senen Blok III & IV (Podium masif 6 lantai)
    const senenBlok3 = new THREE.Mesh(new THREE.BoxGeometry(32, 24, 28), greyWallMat);
    senenBlok3.position.set(230, 12, -295);
    senenBlok3.castShadow = true;
    this.proceduralGroup.add(senenBlok3);

    [6, 14].forEach((fy) => {
      const band = new THREE.Mesh(new THREE.BoxGeometry(32.4, 2.0, 28.4), glassBlueMat);
      band.position.set(230, fy, -295);
      this.proceduralGroup.add(band);
    });

    const senenBlok5 = new THREE.Mesh(new THREE.BoxGeometry(26, 20, 32), creamWallMat);
    senenBlok5.position.set(260, 10, -328);
    senenBlok5.castShadow = true;
    this.proceduralGroup.add(senenBlok5);

    // Ruko Sentra Buku & Percetakan Kwitang (3-4 lantai, 12m-15m)
    for (let x = 145; x <= 205; x += 18) {
      const rukoKwitang = new THREE.Mesh(new THREE.BoxGeometry(14, 13, 14), whiteWallMat);
      rukoKwitang.position.set(x, 6.5, -200);
      rukoKwitang.castShadow = true;
      this.proceduralGroup.add(rukoKwitang);

      const rukoRoof = new THREE.Mesh(new THREE.BoxGeometry(14.4, 1.2, 14.4), terracottaRoofMat);
      rukoRoof.position.set(x, 13.5, -200);
      this.proceduralGroup.add(rukoRoof);
    }

    // Deretan Kantor & Sentra Kuliner Nasi Kapau Kramat Raya
    for (let z = -140; z >= -220; z -= 22) {
      const rukoKramat = new THREE.Mesh(new THREE.BoxGeometry(18, 16, 16), creamWallMat);
      rukoKramat.position.set(288, 8, z);
      rukoKramat.castShadow = true;
      this.proceduralGroup.add(rukoKramat);
    }

    // Kompleks Rumah Sakit Pusat Angkatan Darat (RSPAD Gatot Soebroto)
    const rspadGroup = new THREE.Group();
    rspadGroup.position.set(185, 0, -330);

    const rspadMain = new THREE.Mesh(new THREE.BoxGeometry(34, 30, 22), whiteWallMat);
    rspadMain.position.y = 15;
    rspadMain.castShadow = true;
    rspadGroup.add(rspadMain);

    [8, 16, 24].forEach((hy) => {
      const glassStrip = new THREE.Mesh(new THREE.BoxGeometry(34.2, 2.2, 22.2), glassModernMat);
      glassStrip.position.y = hy;
      rspadGroup.add(glassStrip);
    });

    const crossV = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4.2, 0.4), redCrossMat);
    crossV.position.set(0, 26, 11.2);
    rspadGroup.add(crossV);

    const crossH = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.2, 0.4), redCrossMat);
    crossH.position.set(0, 26, 11.2);
    rspadGroup.add(crossH);

    const helipad = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.5, 0.3, 20), greyWallMat);
    helipad.position.set(0, 30.2, 0);
    rspadGroup.add(helipad);

    this.proceduralGroup.add(rspadGroup);

    // =========================================================================
    // 3. KAWASAN CIKINI & SALEMBA: KAMPUS IKJ, METROPOLE XXI & FKUI / RSCM
    // =========================================================================
    const ikjGroup = new THREE.Group();
    ikjGroup.position.set(240, 0, -95);

    const ikjBuilding = new THREE.Mesh(new THREE.BoxGeometry(26, 14, 20), brickMat);
    ikjBuilding.position.y = 7;
    ikjBuilding.castShadow = true;
    ikjGroup.add(ikjBuilding);

    const ikjRoof = new THREE.Mesh(new THREE.BoxGeometry(27, 1.4, 21), darkRoofMat);
    ikjRoof.position.y = 14.7;
    ikjGroup.add(ikjRoof);
    this.proceduralGroup.add(ikjGroup);

    // Bioskop Metropole XXI (Megaria 1951)
    const metropoleGroup = new THREE.Group();
    metropoleGroup.position.set(165, 0, -25);

    const metropoleBase = new THREE.Mesh(new THREE.BoxGeometry(24, 15, 26), whiteWallMat);
    metropoleBase.position.y = 7.5;
    metropoleBase.castShadow = true;
    metropoleGroup.add(metropoleBase);

    const metropoleTower = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.8, 12, 16), whiteWallMat);
    metropoleTower.position.set(8, 21, 8);
    metropoleTower.castShadow = true;
    metropoleGroup.add(metropoleTower);

    const metropoleDome = new THREE.Mesh(new THREE.SphereGeometry(2.5, 16, 12), goldMat);
    metropoleDome.position.set(8, 28, 8);
    metropoleGroup.add(metropoleDome);

    const canopy = new THREE.Mesh(new THREE.BoxGeometry(16, 1.2, 6), greyWallMat);
    canopy.position.set(0, 5, 14);
    metropoleGroup.add(canopy);
    this.proceduralGroup.add(metropoleGroup);

    // Kompleks FKUI & RSCM Salemba
    const fkuiGroup = new THREE.Group();
    fkuiGroup.position.set(285, 0, 15);

    const fkuiHeritage = new THREE.Mesh(new THREE.BoxGeometry(32, 12, 18), creamWallMat);
    fkuiHeritage.position.y = 6;
    fkuiHeritage.castShadow = true;
    fkuiGroup.add(fkuiHeritage);

    const fkuiRoof = new THREE.Mesh(new THREE.ConeGeometry(22, 7, 4), terracottaRoofMat);
    fkuiRoof.rotation.y = Math.PI / 4;
    fkuiRoof.position.y = 15.5;
    fkuiGroup.add(fkuiRoof);

    const rscmTower = new THREE.Mesh(new THREE.BoxGeometry(24, 45, 20), whiteWallMat);
    rscmTower.position.set(25, 22.5, -8);
    rscmTower.castShadow = true;
    fkuiGroup.add(rscmTower);

    [12, 24, 36].forEach((gy) => {
      const glassBand = new THREE.Mesh(new THREE.BoxGeometry(24.3, 2.4, 20.3), glassModernMat);
      glassBand.position.set(25, gy, -8);
      fkuiGroup.add(glassBand);
    });

    this.proceduralGroup.add(fkuiGroup);

    // =========================================================================
    // 4. KAWASAN PASSER BAROE & SAWAH BESAR: ARKADE, GKJ & FILATELI
    // =========================================================================
    // Gedung Kesenian Jakarta (GKJ 1821)
    const gkjGroup = new THREE.Group();
    gkjGroup.position.set(168, 0, -420);

    const gkjHall = new THREE.Mesh(new THREE.BoxGeometry(22, 12, 28), whiteWallMat);
    gkjHall.position.y = 6;
    gkjHall.castShadow = true;
    gkjGroup.add(gkjHall);

    const pediment = new THREE.Mesh(new THREE.ConeGeometry(12, 4.5, 4), whiteWallMat);
    pediment.rotation.y = Math.PI / 4;
    pediment.position.set(-11.5, 14, 0);
    gkjGroup.add(pediment);

    [-7, -2.5, 2.5, 7].forEach((colZ) => {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 10, 12), whiteWallMat);
      col.position.set(-11.5, 5, colZ);
      gkjGroup.add(col);
    });
    this.proceduralGroup.add(gkjGroup);

    // Gedung Filateli / Kantor Pos Batavia
    const filateliGroup = new THREE.Group();
    filateliGroup.position.set(128, 0, -410);

    const filateliMain = new THREE.Mesh(new THREE.BoxGeometry(18, 12, 18), creamWallMat);
    filateliMain.position.y = 6;
    filateliMain.castShadow = true;
    filateliGroup.add(filateliMain);

    const filateliRoof = new THREE.Mesh(new THREE.BoxGeometry(19, 4, 19), terracottaRoofMat);
    filateliRoof.position.y = 14;
    filateliGroup.add(filateliRoof);
    this.proceduralGroup.add(filateliGroup);

    // Arkade Ruko Neoklasik Passer Baroe
    for (let z = -440; z >= -520; z -= 18) {
      const rukoWest = new THREE.Mesh(new THREE.BoxGeometry(12, 11, 14), creamWallMat);
      rukoWest.position.set(134, 5.5, z);
      rukoWest.castShadow = true;
      this.proceduralGroup.add(rukoWest);

      const rukoEast = new THREE.Mesh(new THREE.BoxGeometry(12, 11, 14), whiteWallMat);
      rukoEast.position.set(158, 5.5, z);
      rukoEast.castShadow = true;
      this.proceduralGroup.add(rukoEast);

      const arcadeCanopy = new THREE.Mesh(new THREE.BoxGeometry(3, 0.4, 14), greyWallMat);
      arcadeCanopy.position.set(141.5, 3.5, z);
      this.proceduralGroup.add(arcadeCanopy);
    }
  }

  /**
   * Tahap 2: Jaringan Jalan Arteri & Jalur Layang MRT Elevated Jakarta Selatan
   * - Koridor Jl. Sisingamangaraja & Jl. Panglima Polim (Bundaran Senayan -> CSW -> Blok M)
   * - Poros Barat-Timur Jl. Kyai Maja & Jl. Trunojoyo (Barito -> CSW -> Mabes Polri / Wolter Monginsidi)
   * - Koridor Niaga Jl. Melawai Raya & Little Tokyo
   * - Koridor Penghubung Senopati - Suryo
   * - Portal Transisi Bawah Tanah & Viaduk Beton Rel Layang MRT Jakarta (Elevated Guideway)
   * - Jembatan Layang Raksasa Koridor 13 TransJakarta (Elevated Busway Ciledug - Tendean h=21.5m)
   * - PJU Street Lamps & Pohon Peneduh Boulevard Kebayoran Baru
   */
  buildSouthJakartaCorridor() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.8,
      metalness: 0.1
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      roughness: 0.8
    });
    const medianGrassMat = new THREE.MeshStandardMaterial({
      color: 0x15803d,
      roughness: 0.85
    });
    const viaductMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.65
    });
    const railTrackMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.8,
      roughness: 0.2
    });
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.6
    });
    const tjFlyoverMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.6
    });
    const tjBarrierMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      metalness: 0.5,
      roughness: 0.3
    });

    // Helper: Build a multi-lane road segment with side sidewalks and optional green median
    const buildRoadSegment = (x1, z1, x2, z2, roadWidth = 22, hasMedian = true) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      // Road Asphalt (top=0.26 di atas trotoar 0.22 agar persimpangan rapi)
      const road = new THREE.Mesh(new THREE.BoxGeometry(roadWidth, 0.26, len + 0.15), roadMat);
      road.position.set(mx, 0.13, mz);
      road.rotation.y = angle;
      road.receiveShadow = true;
      this.proceduralGroup.add(road);

      // Left & Right Sidewalks flush top=0.22 untuk koridor >= 12
      if (roadWidth >= 12) {
        const swWidth = 3.2;
        [-1, 1].forEach((dir) => {
          const sw = new THREE.Mesh(new THREE.BoxGeometry(swWidth, 0.22, len), sidewalkMat);
          const perpX = Math.cos(angle) * (roadWidth * 0.5 + swWidth * 0.5) * dir;
          const perpZ = -Math.sin(angle) * (roadWidth * 0.5 + swWidth * 0.5) * dir;
          sw.position.set(mx + perpX, 0.11, mz + perpZ);
          sw.rotation.y = angle;
          sw.receiveShadow = true;
          this.proceduralGroup.add(sw);
        });
      }

      // Center Green Median Island
      if (hasMedian && roadWidth >= 18) {
        const medianW = 2.4;
        const median = new THREE.Mesh(new THREE.BoxGeometry(medianW, 0.4, len), medianGrassMat);
        median.position.set(mx, 0.2, mz);
        median.rotation.y = angle;
        median.receiveShadow = true;
        this.proceduralGroup.add(median);
      }
    };

    // 1-4. Jalan arteri permukaan Sisingamangaraja, Senopati, Kyai Maja, Melawai,
    // dan Panglima Polim kini ditangani langsung oleh Core OSM (Z <= 608) & VOID_I_OSM
    // (X <= -240) agar tidak menumpuk jalur manual. Segmen pendek Jl. Trunojoyo di timur
    // batas Void I (-240 -> -210) dipertahankan sebagai penghubung ke Wolter Monginsidi.
    buildRoadSegment(-240, 631.6, -210, 631.6, 15, false);

    // 5. Viaduk Jalur Rel Layang MRT Jakarta (Elevated Guideway)
    // A. Portal Transisi Keluar Terowongan Senayan (Underground Portal)
    const portalGroup = new THREE.Group();
    portalGroup.position.set(-319, 0, 498);
    portalGroup.rotation.y = -0.16;

    const portalBase = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.2, 24), viaductMat);
    portalBase.position.set(0, 0.6, 0);
    portalGroup.add(portalBase);

    // U-shaped retaining portal walls rising toward elevated level
    const wallL = new THREE.Mesh(new THREE.BoxGeometry(1.0, 3.2, 24), viaductMat);
    wallL.position.set(-4.5, 2.2, 0);
    portalGroup.add(wallL);

    const wallR = new THREE.Mesh(new THREE.BoxGeometry(1.0, 3.2, 24), viaductMat);
    wallR.position.set(4.5, 2.2, 0);
    portalGroup.add(wallR);

    // Portal arch header
    const portalArch = new THREE.Mesh(new THREE.BoxGeometry(10, 1.4, 2.4), viaductMat);
    portalArch.position.set(0, 4.2, -10);
    portalGroup.add(portalArch);

    this.proceduralGroup.add(portalGroup);

    // B. Elevated Box Girder Deck & Dual Tracks from Portal to Blok M
    const mrtDeckHeight = 11.5;
    const mrtPoints = [
      [-321, 510, 4.0],  // Ramp up from portal
      [-324, 532, 8.5],  // Incline
      [-328, 555, mrtDeckHeight], // Reaches elevated level at Al-Azhar
      [-334, 580, mrtDeckHeight],
      [-339.1, 599.0, mrtDeckHeight], // Sekretariat ASEAN
      [-347.5, 631.6, mrtDeckHeight], // CSW Stasiun ASEAN
      [-351.8, 660.0, mrtDeckHeight], // Kejagung / M Bloc
      [-355.0, 685.0, mrtDeckHeight], // Taman Martha Tiahahu
      [-357.4, 702.5, mrtDeckHeight], // Stasiun Blok M BCA
      [-364.0, 750.0, mrtDeckHeight]  // Selatan Blok M
    ];

    for (let i = 0; i < mrtPoints.length - 1; i++) {
      const [x1, z1, y1] = mrtPoints[i];
      const [x2, z2, y2] = mrtPoints[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;
      const my = (y1 + y2) * 0.5;

      // Skip the segment inside CSW / Blok M stations since station models have their own platforms
      const isInsideCSW = Math.hypot(mx - (-347.5), mz - 631.6) < 18;
      const isInsideBlokM = Math.hypot(mx - (-357.4), mz - 702.5) < 18;

      if (!isInsideCSW && !isInsideBlokM) {
        // Concrete Box Girder Deck
        const deck = new THREE.Mesh(new THREE.BoxGeometry(8.2, 1.6, len + 0.8), viaductMat);
        deck.position.set(mx, my, mz);
        deck.rotation.y = angle;
        deck.castShadow = true;
        this.proceduralGroup.add(deck);

        // Side Parapet Sound-barrier Walls (Grey concrete)
        [-3.8, 3.8].forEach((wx) => {
          const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.2, len + 0.8), viaductMat);
          const perpX = Math.cos(angle) * wx;
          const perpZ = -Math.sin(angle) * wx;
          parapet.position.set(mx + perpX, my + 1.2, mz + perpZ);
          parapet.rotation.y = angle;
          this.proceduralGroup.add(parapet);
        });

        // Dual Steel Rail Tracks
        [-1.6, 1.6].forEach((tx) => {
          const track = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.25, len + 0.8), railTrackMat);
          const perpX = Math.cos(angle) * tx;
          const perpZ = -Math.sin(angle) * tx;
          track.position.set(mx + perpX, my + 0.9, mz + perpZ);
          track.rotation.y = angle;
          this.proceduralGroup.add(track);
        });

        // Concrete Single-Pier Columns (Tiang Pilar Tunggal di Median)
        if (my >= 6.0) {
          const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.45, my, 12), pierMat);
          pier.position.set(mx, my * 0.5, mz);
          pier.castShadow = true;
          this.proceduralGroup.add(pier);

          // Hammerhead Cap
          const cap = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.1, 2.5), pierMat);
          cap.position.set(mx, my - 0.7, mz);
          cap.rotation.y = angle;
          this.proceduralGroup.add(cap);
        }
      }
    }

    // 6. Jembatan Layang Raksasa Koridor 13 TransJakarta (Elevated Busway Ciledug - Tendean)
    // High Flyover at y = 21.5m crossing West to East above CSW
    const tjFlyoverGroup = new THREE.Group();
    const tjDeckLen = 240;
    const tjDeck = new THREE.Mesh(new THREE.BoxGeometry(tjDeckLen, 2.2, 7.8), tjFlyoverMat);
    tjDeck.position.set(-335, 21.5, 631.6);
    tjDeck.castShadow = true;
    tjFlyoverGroup.add(tjDeck);

    // Blue Transjakarta Parapets on both sides
    [-3.6, 3.6].forEach((sideZ) => {
      const barrier = new THREE.Mesh(new THREE.BoxGeometry(tjDeckLen, 1.1, 0.4), tjBarrierMat);
      barrier.position.set(-335, 22.8, 631.6 + sideZ);
      tjFlyoverGroup.add(barrier);
    });

    // High Piers for Koridor 13 (every 38 units, avoiding CSW center)
    [-430, -392, -300, -260, -225].forEach((px) => {
      const highPier = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.6, 21.5, 12), pierMat);
      highPier.position.set(px, 10.75, 631.6);
      highPier.castShadow = true;
      tjFlyoverGroup.add(highPier);
    });
    this.proceduralGroup.add(tjFlyoverGroup);

    // 7-8. Pohon Peneduh Boulevard Kebayoran Baru (PJU ditangani Void I OSM agar selaras lebar jalan)
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x543d2b, roughness: 0.9 });
    for (let z = 490; z <= 740; z += 22) {
      const t = (z - 490) / 250;
      const x = -316 + t * (-364 - (-316));
      this.createTree(x - 15.5, z, foliageMat, trunkMat, 1.1);
      this.createTree(x + 15.5, z, foliageMat, trunkMat, 1.1);
    }

    // 9. Material penghalang beton tetap dipakai oleh flyover & MRT; pelat Tol JORR palsu
    // pada Z=1035..1065 dihapus karena jalur Tol JORR TB Simatupang asli berada di Z=1375..1553 (Void I & H).
    const jerseyBarrierMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.6
    });

    // =========================================================================
    // 10. Simpang Susun Pancoran & Koridor MT Haryono - Gatot Subroto Timur
    // =========================================================================
    // Arteri Gatot Subroto Timur -> Pancoran -> MT Haryono
    const gatsuEastPoints = [
      [135.0, 435.0], // Simpang Kuningan
      [185.0, 465.0], // Depan Bidakara / Smesco
      [248.0, 492.0], // Simpang Pancoran / Patung Dirgantara
      [318.0, 506.0], // Menara Saidah / Stasiun Cawang
      [370.0, 515.0]  // Menuju Cawang Interchange
    ];

    for (let i = 0; i < gatsuEastPoints.length - 1; i++) {
      const [x1, z1] = gatsuEastPoints[i];
      const [x2, z2] = gatsuEastPoints[i + 1];
      buildRoadSegment(x1, z1, x2, z2, 24, true);
    }

    // Flyover Simpang Susun Pancoran (Elevated Overpass Barat - Timur, Y=7.8m)
    const pancoranFlyoverGroup = new THREE.Group();
    const pancoranOverpassLen = 160;
    const pancoranDeck = new THREE.Mesh(new THREE.BoxGeometry(14, 1.4, pancoranOverpassLen), viaductMat);
    pancoranDeck.position.set(248, 7.8, 492);
    pancoranDeck.rotation.y = 0.38; // Aligning with Gatot Subroto / MT Haryono angle
    pancoranDeck.castShadow = true;
    pancoranFlyoverGroup.add(pancoranDeck);

    // Parapets
    [-6.6, 6.6].forEach((px) => {
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.1, pancoranOverpassLen), jerseyBarrierMat);
      parapet.position.set(px, 0.9, 0);
      pancoranDeck.add(parapet);
    });

    // Support Piers
    [-60, -20, 20, 60].forEach((pz) => {
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, 7.8, 12), pierMat);
      const angle = 0.38;
      pier.position.set(248 + Math.sin(angle) * pz, 3.9, 492 + Math.cos(angle) * pz);
      pier.castShadow = true;
      pancoranFlyoverGroup.add(pier);
    });
    this.proceduralGroup.add(pancoranFlyoverGroup);

    // Flyover Pancoran Utara - Selatan (Jl. Prof. Dr. Soepomo -> Jl. Pasar Minggu, Y=6.4m)
    const soepomoFlyover = new THREE.Mesh(new THREE.BoxGeometry(11, 1.2, 130), viaductMat);
    soepomoFlyover.position.set(248, 6.4, 492);
    soepomoFlyover.castShadow = true;
    this.proceduralGroup.add(soepomoFlyover);

    // Jalan Dr. Soepomo hingga batas utara Void P (Z=560); Pasar Minggu Raya ditangani VOID_P_OSM
    buildRoadSegment(248, 390, 248, 460, 18, false);
    buildRoadSegment(248, 525, 248, 560, 18, false);

    // =========================================================================
    // 11. Perpanjangan Viaduk Layang MRT Fase 1 (Fatmawati - Lebak Bulus)
    // =========================================================================
    const mrtSouthExtensionPoints = [
      [-364.0, 750.0, 11.5],  // Selatan Blok M
      [-368.0, 815.0, 12.0],  // Menuju Stasiun Blok A
      [-372.0, 885.0, 12.5],  // Menuju Stasiun Haji Nawi
      [-377.0, 960.0, 13.0],  // Menuju Stasiun Cipete Raya
      [-382.0, 1035.0, 14.0], // Stasiun MRT Fatmawati Indomaret
      [-425.0, 1060.0, 13.0], // Belokan R.A. Kartini
      [-465.0, 1075.0, 12.0]  // Stasiun Akhir & Dipo Lebak Bulus Grab
    ];

    for (let i = 0; i < mrtSouthExtensionPoints.length - 1; i++) {
      const [x1, z1, y1] = mrtSouthExtensionPoints[i];
      const [x2, z2, y2] = mrtSouthExtensionPoints[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;
      const my = (y1 + y2) * 0.5;

      // Skip segment inside Stasiun Fatmawati (has its own detailed station mesh)
      const isInsideFatmawati = Math.hypot(mx - (-382.0), mz - 1035.0) < 22;

      if (!isInsideFatmawati) {
        // Concrete Box Girder Deck
        const deck = new THREE.Mesh(new THREE.BoxGeometry(8.2, 1.6, len + 0.8), viaductMat);
        deck.position.set(mx, my, mz);
        deck.rotation.y = angle;
        deck.castShadow = true;
        this.proceduralGroup.add(deck);

        // Parapet walls
        [-3.8, 3.8].forEach((wx) => {
          const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.2, len + 0.8), viaductMat);
          const perpX = Math.cos(angle) * wx;
          const perpZ = -Math.sin(angle) * wx;
          parapet.position.set(mx + perpX, my + 1.2, mz + perpZ);
          parapet.rotation.y = angle;
          this.proceduralGroup.add(parapet);
        });

        // Dual Steel Rail Tracks
        [-1.6, 1.6].forEach((tx) => {
          const track = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.25, len + 0.8), railTrackMat);
          const perpX = Math.cos(angle) * tx;
          const perpZ = -Math.sin(angle) * tx;
          track.position.set(mx + perpX, my + 0.9, mz + perpZ);
          track.rotation.y = angle;
          this.proceduralGroup.add(track);
        });

        // Single-Pier Hammerhead Column
        const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.5, my, 12), pierMat);
        pier.position.set(mx, my * 0.5, mz);
        pier.castShadow = true;
        this.proceduralGroup.add(pier);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.2, 2.5), pierMat);
        cap.position.set(mx, my - 0.7, mz);
        cap.rotation.y = angle;
        this.proceduralGroup.add(cap);
      }
    }

    // Jalan RS Fatmawati permukaan sudah dirender oleh VOID_I_OSM; tidak perlu pelat manual berulang.

    // =========================================================================
    // 12. Viaduk Layang Jalur LRT Jabodebek (MT Haryono - Pancoran - Kuningan)
    // =========================================================================
    const lrtViaductMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });
    const lrtRedMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.45 });

    const lrtWaypoints = [
      [360.0, 515.0, 15.5],  // Cawang Barat
      [318.0, 506.0, 15.5],  // Menara Saidah
      [248.0, 492.0, 15.5],  // Stasiun LRT Pancoran
      [185.0, 465.0, 15.5],  // Smesco / Bidakara
      [145.0, 440.0, 16.0],  // Tikungan Kuningan Timur
      [138.0, 350.0, 15.5],  // Rasuna Said Selatan
      [135.0, 260.0, 15.5],  // Rasuna Said Tengah
      [135.0, 160.0, 15.5]   // Menuju Setiabudi / Dukuh Atas
    ];

    for (let i = 0; i < lrtWaypoints.length - 1; i++) {
      const [x1, z1, y1] = lrtWaypoints[i];
      const [x2, z2, y2] = lrtWaypoints[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;
      const my = (y1 + y2) * 0.5;

      // U-Girder LRT Deck (Width 6.8m)
      const lrtDeck = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.4, len + 0.6), lrtViaductMat);
      lrtDeck.position.set(mx, my, mz);
      lrtDeck.rotation.y = angle;
      lrtDeck.castShadow = true;
      this.proceduralGroup.add(lrtDeck);

      // Red Accent Flange along LRT Viaduct Edge
      [-3.3, 3.3].forEach((rx) => {
        const accent = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.9, len + 0.6), lrtRedMat);
        const perpX = Math.cos(angle) * rx;
        const perpZ = -Math.sin(angle) * rx;
        accent.position.set(mx + perpX, my + 0.8, mz + perpZ);
        accent.rotation.y = angle;
        this.proceduralGroup.add(accent);
      });

      // Dual LRT Tracks
      [-1.3, 1.3].forEach((tx) => {
        const track = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.2, len + 0.6), railTrackMat);
        const perpX = Math.cos(angle) * tx;
        const perpZ = -Math.sin(angle) * tx;
        track.position.set(mx + perpX, my + 0.8, mz + perpZ);
        track.rotation.y = angle;
        this.proceduralGroup.add(track);
      });

      // Slender Cylindrical Piers for Elevated LRT Viaduct
      const lrtPier = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, my, 12), pierMat);
      lrtPier.position.set(mx, my * 0.5, mz);
      lrtPier.castShadow = true;
      this.proceduralGroup.add(lrtPier);
    }

    // =========================================================================
    // 13. Koridor Arteri Mampang Prapatan & Underpass Mampang-Kuningan
    // =========================================================================
    // Arteri Mampang Prapatan hingga batas utara Void P (Z=560); selatan Z=560 ditangani VOID_P_OSM
    buildRoadSegment(135.0, 435.0, 126.4, 560.0, 22, true);

    // Underpass Mampang-Kuningan (Y=-3.5m Depressed Tunnel Cutting Under Gatot Subroto)
    const underpassGroup = new THREE.Group();
    const underpassLen = 130;
    const underpassRoad = new THREE.Mesh(new THREE.BoxGeometry(14, 0.3, underpassLen), roadMat);
    underpassRoad.position.set(135, -2.5, 435);
    underpassRoad.receiveShadow = true;
    underpassGroup.add(underpassRoad);

    // Retaining Portal Walls
    [-7.2, 7.2].forEach((wx) => {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.8, 4.0, underpassLen), viaductMat);
      wall.position.set(135 + wx, -0.6, 435);
      underpassGroup.add(wall);
    });
    this.proceduralGroup.add(underpassGroup);

    // Flyover Non-Tol Pangeran Antasari (Melintasi Kemang Village, Y=9.0m)
    const antasariFlyoverGroup = new THREE.Group();
    const antasariLen = 220;
    const antasariDeck = new THREE.Mesh(new THREE.BoxGeometry(11, 1.2, antasariLen), viaductMat);
    antasariDeck.position.set(-85, 9.0, 780);
    antasariDeck.castShadow = true;
    antasariFlyoverGroup.add(antasariDeck);

    [-70, -20, 30, 80].forEach((py) => {
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.4, 9.0, 10), pierMat);
      pier.position.set(-85, 4.5, 780 + py);
      antasariFlyoverGroup.add(pier);
    });
    this.proceduralGroup.add(antasariFlyoverGroup);

    // Jalan permukaan Pangeran Antasari & Kemang Raya kini ditangani VOID_P_OSM; flyover Y=9.0 tetap aktif

    // =========================================================================
    // 14. Boulevard Jl. Metro Pondok Indah & Bundaran PIM
    // =========================================================================
    const pondokIndahPoints = [
      [-460.0, 700.0], // Dari arah Kebayoran Lama / Gandaria
      [-490.0, 775.0], // Utara PIM
      [-510.0, 845.0], // Depan PIM 1 & PIM 2 (di bawah Skywalk)
      [-515.0, 915.0], // Bundaran Pondok Indah
      [-520.0, 990.0]  // Menyambung ke Simpang Tol Simatupang Barat
    ];

    for (let i = 0; i < pondokIndahPoints.length - 1; i++) {
      const [x1, z1] = pondokIndahPoints[i];
      const [x2, z2] = pondokIndahPoints[i + 1];
      buildRoadSegment(x1, z1, x2, z2, 24, true);
    }

    // Bundaran Pondok Indah Road Ring
    this.addRoundaboutRing(-515.0, 915.0, 15.0, 23.5, roadMat, sidewalkMat);

    // =========================================================================
    // 15. Sistem PJU & Penghijauan Palem Koridor Selatan (Pondok Indah & Pancoran)
    // =========================================================================
    // PJU & Palem sepanjang Metro Pondok Indah
    for (let z = 720; z <= 980; z += 32) {
      const t = (z - 720) / 260;
      const x = -460 + t * (-520 - (-460));
      this.createStreetLamp(x - 14.0, z, true);
      this.createStreetLamp(x + 14.0, z, false);
      this.createTree(x - 15.5, z, foliageMat, trunkMat, 1.2);
      this.createTree(x + 15.5, z, foliageMat, trunkMat, 1.2);
    }

    // PJU sepanjang Gatot Subroto Timur & Pancoran
    for (let x = 145; x <= 350; x += 38) {
      const t = (x - 145) / 205;
      const z = 440 + t * (515 - 440);
      this.createStreetLamp(x, z - 13.5, true);
      this.createStreetLamp(x, z + 13.5, false);
    }
  }

  /**
   * Tahap 3: Procedural Infill, Permukiman Garden City & Ruang Terbuka Hijau (RTH)
   * - Taman Literasi Martha Christina Tiahahu (Paviliun Melingkar, Kolam Refleksi, Amphitheater)
   * - Taman Kota Ayodya & Danau Barito (Danau Sirkular, Air Mancur, Jembatan Kayu, Tabebuya) & Hutan Kota Taman Langsat
   * - Kompleks Markas Besar Kepolisian RI (Mabes Polri) & Kementerian ATR/BPN
   * - Kompleks Komersial Blok M Square & Masjid Rooftop Nurul Iman
   * - 4 Klaster Permukiman Tropis Garden City Kebayoran Baru (Pakubuwono, Raden Patah, Barito, Petogogan)
   */
  buildSouthJakartaInfillAndParks() {
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85 });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.15,
      metalness: 0.8,
      transparent: true,
      opacity: 0.82
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const stonePathMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.7 });
    const timberMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.65 });
    const whiteWallMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
    const terracottaRoofMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.75 });
    const institutionalGreyMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.85, roughness: 0.2 });

    // =========================================================================
    // 1. TAMAN LITERASI MARTHA CHRISTINA TIAHAHU ([-348.9, 0, 688.3])
    // =========================================================================
    const tiahahuGroup = new THREE.Group();
    tiahahuGroup.position.set(-348.9, 0, 688.3);

    // Circular Park Lawn Base
    const tiahahuLawn = new THREE.Mesh(new THREE.CylinderGeometry(18, 18.5, 0.35, 32), grassMat);
    tiahahuLawn.position.y = 0.175;
    tiahahuLawn.receiveShadow = true;
    tiahahuGroup.add(tiahahuLawn);

    // Curved Reading Pavilion (Paviliun Melengkung Kayu & Kaca)
    const pavilionCurveGeo = new THREE.TorusGeometry(11, 2.2, 8, 24, Math.PI * 1.1);
    pavilionCurveGeo.rotateX(Math.PI / 2);
    const pavilionRoof = new THREE.Mesh(pavilionCurveGeo, whiteWallMat);
    pavilionRoof.position.set(0, 4.2, 0);
    pavilionRoof.castShadow = true;
    tiahahuGroup.add(pavilionRoof);

    // Pavilion Colonnade Pillars
    for (let i = 0; i <= 8; i++) {
      const angle = (i / 8) * Math.PI * 1.1;
      const colX = Math.cos(angle) * 11;
      const colZ = Math.sin(angle) * 11;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 3.8, 8), timberMat);
      col.position.set(colX, 2.1, colZ);
      col.castShadow = true;
      tiahahuGroup.add(col);
    }

    // Shallow Reflection Pool (Kolam Refleksi Dangkal)
    const pool = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.5, 0.38, 24), waterMat);
    pool.position.set(0, 0.2, 0);
    tiahahuGroup.add(pool);

    // Stepped Amphitheater (Plaza Duduk Kayu Komunal)
    for (let s = 1; s <= 3; s++) {
      const step = new THREE.Mesh(
        new THREE.CylinderGeometry(s * 2.4, s * 2.4, 0.3, 16, 1, false, Math.PI * 1.2, Math.PI * 0.7),
        timberMat
      );
      step.position.set(0, s * 0.3, 0);
      step.receiveShadow = true;
      tiahahuGroup.add(step);
    }

    // Perimeter Trees
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const tx = Math.cos(angle) * 15.5;
      const tz = Math.sin(angle) * 15.5;
      this.createTree(-348.9 + tx, 688.3 + tz, new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }), timberMat, 0.95);
    }
    this.proceduralGroup.add(tiahahuGroup);

    // =========================================================================
    // 2. TAMAN KOTA AYODYA & DANAU BARITO ([-416.6, 0, 695.4])
    // =========================================================================
    const ayodyaGroup = new THREE.Group();
    ayodyaGroup.position.set(-416.6, 0, 695.4);

    // Circular Park Base
    const ayodyaLawn = new THREE.Mesh(new THREE.CylinderGeometry(25, 25.5, 0.35, 32), grassMat);
    ayodyaLawn.position.y = 0.175;
    ayodyaLawn.receiveShadow = true;
    ayodyaGroup.add(ayodyaLawn);

    // Circular Artificial Lake Basin (Danau Ayodya)
    const lake = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 0.45, 32), waterMat);
    lake.position.y = 0.23;
    ayodyaGroup.add(lake);

    // Central Fountain Jet Spray
    const fountainJet = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.4, 4.5, 8),
      new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.85 })
    );
    fountainJet.position.set(0, 2.5, 0);
    ayodyaGroup.add(fountainJet);

    // Curved Wooden Footbridge (Jembatan Titian Lengkung)
    const bridgeGeo = new THREE.BoxGeometry(3.2, 0.35, 15);
    const bridge = new THREE.Mesh(bridgeGeo, timberMat);
    bridge.position.set(4.5, 1.2, 0);
    bridge.rotation.x = 0.08;
    bridge.castShadow = true;
    ayodyaGroup.add(bridge);

    // Jogging Track Stone Ring
    const trackRing = new THREE.Mesh(new THREE.TorusGeometry(17, 1.4, 6, 32), stonePathMat);
    trackRing.rotation.x = Math.PI / 2;
    trackRing.position.y = 0.22;
    ayodyaGroup.add(trackRing);

    // Ring of Tabebuya Trees (Golden & Pink Blossoms)
    const tabebuyaGold = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.75 });
    const tabebuyaPink = new THREE.MeshStandardMaterial({ color: 0xf472b6, roughness: 0.75 });
    for (let i = 0; i < 10; i++) {
      const angle = (i / 10) * Math.PI * 2;
      const tx = Math.cos(angle) * 21;
      const tz = Math.sin(angle) * 21;
      const tabMat = i % 2 === 0 ? tabebuyaGold : tabebuyaPink;
      this.createTree(-416.6 + tx, 695.4 + tz, tabMat, timberMat, 1.15);
    }
    this.proceduralGroup.add(ayodyaGroup);

    // Connected Hutan Kota Taman Langsat (Sisi Utara Ayodya [-416.6, 0, 660])
    for (let lx = -435; lx <= -395; lx += 15) {
      for (let lz = 645; lz <= 670; lz += 12) {
        if (Math.hypot(lx - (-416.6), lz - 695.4) > 26) {
          this.createTree(lx, lz, new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.9 }), timberMat, 1.3);
        }
      }
    }

    // =========================================================================
    // 3. KOMPLEKS MABES POLRI ([-260, 0, 625], JL. TRUNOJOYO NO. 3)
    // =========================================================================
    const polriGroup = new THREE.Group();
    polriGroup.position.set(-260, 0, 625);

    // Main Police HQ Tower (8 lantai)
    const polriMain = new THREE.Mesh(new THREE.BoxGeometry(32, 28, 22), institutionalGreyMat);
    polriMain.position.set(0, 14, -6);
    polriMain.castShadow = true;
    polriMain.receiveShadow = true;
    polriGroup.add(polriMain);

    // East Wing & West Wing
    [-19, 19].forEach((wx) => {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(10, 20, 18), institutionalGreyMat);
      wing.position.set(wx, 10, -6);
      wing.castShadow = true;
      polriGroup.add(wing);
    });

    // Grand Entrance Portico with Gold Police Emblem
    const polriPortico = new THREE.Mesh(new THREE.BoxGeometry(14, 6, 8), whiteWallMat);
    polriPortico.position.set(0, 3, 7);
    polriPortico.castShadow = true;
    polriGroup.add(polriPortico);

    const polriEmblem = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.3, 16), goldMat);
    polriEmblem.rotation.x = Math.PI / 2;
    polriEmblem.position.set(0, 7.5, 11.2);
    polriGroup.add(polriEmblem);

    this.proceduralGroup.add(polriGroup);

    // =========================================================================
    // 4. KEMENTERIAN ATR / BPN ([-300, 0, 580], JL. SISINGAMANGARAJA NO. 2)
    // =========================================================================
    const bpnGroup = new THREE.Group();
    bpnGroup.position.set(-300, 0, 580);

    const bpnTower = new THREE.Mesh(new THREE.BoxGeometry(26, 26, 20), institutionalGreyMat);
    bpnTower.position.set(0, 13, 0);
    bpnTower.castShadow = true;
    bpnTower.receiveShadow = true;
    bpnGroup.add(bpnTower);

    // White Louvre Fins
    [-10, -5, 0, 5, 10].forEach((fx) => {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.3, 26, 1.2), whiteWallMat);
      fin.position.set(fx, 13, 10.6);
      bpnGroup.add(fin);
    });
    this.proceduralGroup.add(bpnGroup);

    // =========================================================================
    // 5. KOMPLEKS KOMERSIAL BLOK M SQUARE & MASJID ROOFTOP NURUL IMAN ([-295, 0, 715])
    // =========================================================================
    const blokMSqGroup = new THREE.Group();
    blokMSqGroup.position.set(-295, 0, 715);

    // Massive Commercial Podium Block (7 lantai)
    const squareMall = new THREE.Mesh(
      new THREE.BoxGeometry(36, 26, 36),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.6 })
    );
    squareMall.position.set(0, 13, 0);
    squareMall.castShadow = true;
    squareMall.receiveShadow = true;
    blokMSqGroup.add(squareMall);

    // Fasad Kaca Retail Podium
    [6, 12, 18].forEach((ly) => {
      const glassBand = new THREE.Mesh(
        new THREE.BoxGeometry(36.2, 2.2, 36.2),
        new THREE.MeshStandardMaterial({ color: 0x0284c7, metalness: 0.8, roughness: 0.2 })
      );
      glassBand.position.set(0, ly, 0);
      blokMSqGroup.add(glassBand);
    });

    // Masjid Nurul Iman Rooftop di Puncak Mall
    const masjidRooftop = new THREE.Mesh(new THREE.BoxGeometry(18, 5, 18), whiteWallMat);
    masjidRooftop.position.set(0, 28.5, 0);
    masjidRooftop.castShadow = true;
    blokMSqGroup.add(masjidRooftop);

    // Golden Dome on Rooftop Mosque
    const masjidDome = new THREE.Mesh(
      new THREE.SphereGeometry(5.2, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      goldMat
    );
    masjidDome.position.set(0, 31, 0);
    masjidDome.castShadow = true;
    blokMSqGroup.add(masjidDome);

    this.proceduralGroup.add(blokMSqGroup);

    // =========================================================================
    // 6. PERMUKIMAN TROPIS GARDEN CITY KEBAYORAN BARU (MOH. SOESILO, 1948)
    // =========================================================================
    // Helper: Build a tropical garden house with authentic terracotta hipped roof
    const createGardenVilla = (x, z, width = 11, depth = 9, height = 5.2) => {
      const houseGroup = new THREE.Group();
      houseGroup.position.set(x, 0, z);

      // White Plastered Wall
      const walls = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), whiteWallMat);
      walls.position.set(0, height * 0.5, 0);
      walls.castShadow = true;
      walls.receiveShadow = true;
      houseGroup.add(walls);

      // Terracotta Hipped Roof (Genteng Limasan)
      const roofGeo = new THREE.ConeGeometry(Math.max(width, depth) * 0.72, 3.6, 4);
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, terracottaRoofMat);
      roof.scale.set((width / (Math.max(width, depth) * 0.72)) * 0.65, 1, (depth / (Math.max(width, depth) * 0.72)) * 0.65);
      roof.position.set(0, height + 1.8, 0);
      roof.castShadow = true;
      houseGroup.add(roof);

      // Front Lawn Yard
      const yard = new THREE.Mesh(new THREE.BoxGeometry(width + 3, 0.1, depth + 3), grassMat);
      yard.position.set(0, 0.05, 0);
      yard.receiveShadow = true;
      houseGroup.add(yard);

      this.proceduralGroup.add(houseGroup);
    };

    // Cluster 1: Pakubuwono & Hang Tuah (Barat Laut Sisingamangaraja)
    for (let x = -410; x <= -355; x += 18) {
      for (let z = 495; z <= 575; z += 18) {
        if (Math.hypot(x - (-316), z - 478) > 55) {
          createGardenVilla(x, z, 12, 10, 5.5);
          this.createTree(x + 7, z + 6, new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85 }), timberMat, 0.9);
        }
      }
    }

    // Cluster 2: Raden Patah & Senopati Barat (Timur Laut Sisingamangaraja)
    for (let x = -305; x <= -230; x += 19) {
      for (let z = 515; z <= 585; z += 18) {
        createGardenVilla(x, z, 11, 10, 5.2);
        this.createTree(x - 6, z + 6, new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }), timberMat, 0.95);
      }
    }

    // Cluster 3: Kramat Pela & Barito (Barat Daya CSW, sekitar Ayodya)
    for (let x = -450; x <= -380; x += 18) {
      for (let z = 650; z <= 745; z += 18) {
        if (Math.hypot(x - (-416.6), z - 695.4) > 28) {
          createGardenVilla(x, z, 12, 9, 5.0);
          this.createTree(x + 6, z - 5, new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85 }), timberMat, 0.9);
        }
      }
    }

    // Cluster 4: Petogogan & Melawai Selatan (Tenggara CSW)
    for (let x = -280; x <= -200; x += 18) {
      for (let z = 660; z <= 745; z += 18) {
        if (Math.hypot(x - (-260), z - 625) > 28 && Math.hypot(x - (-295), z - 715) > 26) {
          createGardenVilla(x, z, 11, 9, 5.2);
          this.createTree(x - 6, z + 5, new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }), timberMat, 0.9);
        }
      }
    }

    // =========================================================================
    // 7. DISTRIK RESIDENSIAL ELITE PONDOK INDAH (BUKIT GOLFINDO & PINANG EMAS)
    // =========================================================================
    // Helper for Luxury Pondok Indah Villa with pool and gated driveway
    const createPondokIndahVilla = (x, z, width = 16, depth = 13, height = 7.5) => {
      const villaGroup = new THREE.Group();
      villaGroup.position.set(x, 0, z);

      // Base Perimeter Plot Yard
      const plot = new THREE.Mesh(new THREE.BoxGeometry(width + 4, 0.15, depth + 4), grassMat);
      plot.position.set(0, 0.075, 0);
      plot.receiveShadow = true;
      villaGroup.add(plot);

      // Main Villa 2-3 Storey Mansion
      const villaWalls = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), whiteWallMat);
      villaWalls.position.set(0, height * 0.5, 0);
      villaWalls.castShadow = true;
      villaWalls.receiveShadow = true;
      villaGroup.add(villaWalls);

      // Distinctive Mediterranean Limasan Terracotta Roof
      const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(width, depth) * 0.65, 4.2, 4), terracottaRoofMat);
      roof.rotateY(Math.PI / 4);
      roof.scale.set((width / Math.max(width, depth)) * 0.85, 1, (depth / Math.max(width, depth)) * 0.85);
      roof.position.set(0, height + 2.1, 0);
      roof.castShadow = true;
      villaGroup.add(roof);

      // Private Backyard Swimming Pool
      const pool = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.25, 3.8), waterMat);
      pool.position.set(width * 0.35, 0.15, depth * 0.35);
      villaGroup.add(pool);

      this.proceduralGroup.add(villaGroup);
    };

    // Cluster A: Pondok Indah Barat (Sisi Barat Jl. Metro Pondok Indah)
    for (let x = -555; x <= -485; x += 24) {
      for (let z = 750; z <= 960; z += 24) {
        if (Math.hypot(x - (-510), z - 845) > 45 && Math.hypot(x - (-515), z - 915) > 35) {
          createPondokIndahVilla(x, z, 15, 13, 8.0);
          this.createTree(x + 8, z + 7, new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.8 }), timberMat, 1.15);
        }
      }
    }

    // Cluster B: Pondok Indah Timur & Bukit Golf
    for (let x = -470; x <= -425; x += 22) {
      for (let z = 780; z <= 940; z += 22) {
        if (Math.hypot(x - (-510), z - 845) > 45) {
          createPondokIndahVilla(x, z, 14, 12, 7.5);
          this.createTree(x - 7, z - 6, new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }), timberMat, 1.1);
        }
      }
    }

    // =========================================================================
    // 8. KAWASAN KOMERSIAL & PERKANTORAN CBD TB SIMATUPANG
    // =========================================================================
    const corporateGlassMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.18, metalness: 0.88 });
    const darkGlassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.85 });
    const brickOfficeMat = new THREE.MeshStandardMaterial({ color: 0x9a3412, roughness: 0.8 });
    const concreteOfficeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.55 });

    // A. Talavera Office Park ([-360, 0, 1085])
    const talaveraGroup = new THREE.Group();
    talaveraGroup.position.set(-360, 0, 1085);
    const talaveraTower = new THREE.Mesh(new THREE.BoxGeometry(26, 75, 22), corporateGlassMat);
    talaveraTower.position.set(0, 37.5, 0);
    talaveraTower.castShadow = true;
    talaveraGroup.add(talaveraTower);

    // Cantilevered Upper Screen
    const talaveraCrown = new THREE.Mesh(new THREE.BoxGeometry(26.8, 6, 22.8), concreteOfficeMat);
    talaveraCrown.position.set(0, 78, 0);
    talaveraGroup.add(talaveraCrown);
    this.proceduralGroup.add(talaveraGroup);

    // B. Cilandak Town Square (Citos) ([-260, 0, 1035])
    const citosGroup = new THREE.Group();
    citosGroup.position.set(-260, 0, 1035);
    const citosPodium = new THREE.Mesh(new THREE.BoxGeometry(45, 16, 32), concreteOfficeMat);
    citosPodium.position.set(0, 8, 0);
    citosPodium.castShadow = true;
    citosGroup.add(citosPodium);

    // Open-Air Dining Terrace Canopy
    const citosCanopy = new THREE.Mesh(new THREE.BoxGeometry(42, 1.2, 12), timberMat);
    citosCanopy.position.set(0, 16.5, 12);
    citosGroup.add(citosCanopy);
    this.proceduralGroup.add(citosGroup);

    // C. Arkadia Green Park & Talavera Office Park ([-180, 0, 1085])
    // Distinctive red-brick clustered office park towers
    const arkadiaGroup = new THREE.Group();
    arkadiaGroup.position.set(-180, 0, 1085);
    [-18, 0, 18].forEach((ax) => {
      const arkTower = new THREE.Mesh(new THREE.BoxGeometry(15, 45, 16), brickOfficeMat);
      arkTower.position.set(ax, 22.5, 0);
      arkTower.castShadow = true;
      arkadiaGroup.add(arkTower);

      // Arched Copper Top Trim
      const arkTop = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 16, 12, 1, false, 0, Math.PI), corporateGlassMat);
      arkTop.rotateZ(Math.PI / 2);
      arkTop.position.set(ax, 45, 0);
      arkadiaGroup.add(arkTop);
    });
    this.proceduralGroup.add(arkadiaGroup);

    // D. Alamanda Tower & 18 Office Park ([-115, 0, 1035])
    const alamandaGroup = new THREE.Group();
    alamandaGroup.position.set(-115, 0, 1035);
    const alamandaTower = new THREE.Mesh(new THREE.BoxGeometry(22, 85, 20), darkGlassMat);
    alamandaTower.position.set(0, 42.5, 0);
    alamandaTower.rotation.y = -0.22;
    alamandaTower.castShadow = true;
    alamandaGroup.add(alamandaTower);
    this.proceduralGroup.add(alamandaGroup);

    // =========================================================================
    // 9. KAWASAN RESIDENSIAL & KREATIF KEMANG (JL. KEMANG RAYA & BANGKA)
    // =========================================================================
    // Helper: Build an artistic alfresco shop/cafe or contemporary townhouse
    const createKemangBoutique = (x, z, width = 12, depth = 11, height = 7.5) => {
      const bGroup = new THREE.Group();
      bGroup.position.set(x, 0, z);

      // Modern Brick/Concrete Wall
      const wall = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), concreteOfficeMat);
      wall.position.set(0, height * 0.5, 0);
      wall.castShadow = true;
      bGroup.add(wall);

      // Glass Boutique Storefront
      const glass = new THREE.Mesh(new THREE.BoxGeometry(width * 0.85, height * 0.45, 0.3), corporateGlassMat);
      glass.position.set(0, height * 0.25, depth * 0.5 + 0.1);
      bGroup.add(glass);

      // Timber Awning & Planter Boxes
      const awning = new THREE.Mesh(new THREE.BoxGeometry(width, 0.25, 3.0), timberMat);
      awning.position.set(0, height * 0.55, depth * 0.5 + 1.5);
      bGroup.add(awning);

      this.proceduralGroup.add(bGroup);
    };

    // Kemang North & Bangka
    for (let x = -135; x <= -55; x += 18) {
      for (let z = 720; z <= 830; z += 18) {
        if (Math.hypot(x - (-95), z - 775) > 38) {
          createKemangBoutique(x, z, 13, 11, 7.2);
          this.createTree(x + 6, z + 5, new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85 }), timberMat, 0.95);
        }
      }
    }

    // =========================================================================
    // 10. KOMPLEKS PUSAT MEDIS RSUP FATMAWATI ([-340, 0, 1010])
    // =========================================================================
    const rsupGroup = new THREE.Group();
    rsupGroup.position.set(-340, 0, 1010);

    // Main Inpatient Tower Paviliun Terpadu (8 lantai)
    const rsupMain = new THREE.Mesh(new THREE.BoxGeometry(32, 28, 24), whiteWallMat);
    rsupMain.position.set(0, 14, 0);
    rsupMain.castShadow = true;
    rsupGroup.add(rsupMain);

    // Red Cross Hospital Emblem on Facade
    const crossV = new THREE.Mesh(new THREE.BoxGeometry(2, 6, 0.3), new THREE.MeshStandardMaterial({ color: 0xdc2626 }));
    crossV.position.set(0, 24, 12.2);
    rsupGroup.add(crossV);
    const crossH = new THREE.Mesh(new THREE.BoxGeometry(6, 2, 0.3), new THREE.MeshStandardMaterial({ color: 0xdc2626 }));
    crossH.position.set(0, 24, 12.2);
    rsupGroup.add(crossH);

    // Diagnostic & Trauma Center Wing with Rooftop Helipad
    const traumaWing = new THREE.Mesh(new THREE.BoxGeometry(22, 14, 20), concreteOfficeMat);
    traumaWing.position.set(22, 7, 0);
    traumaWing.castShadow = true;
    rsupGroup.add(traumaWing);

    // Helipad Landing Circle
    const helipad = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 0.3, 16), darkGlassMat);
    helipad.position.set(22, 14.2, 0);
    rsupGroup.add(helipad);

    this.proceduralGroup.add(rsupGroup);

    // (Hutan Kota Ragunan palsu di [45, 1065] dihapus; Taman Margasatwa Ragunan asli #116 berada di [-43.0, 0, 1655.0] Void H)

    // =========================================================================
    // 12. SMESCO INDONESIA (SME TOWER) & KOMPLEKS BIDAKARA ([195, 0, 465])
    // =========================================================================
    // A. Smesco Indonesia / SME Tower with Futuristic Geodesic Dome
    const smescoGroup = new THREE.Group();
    smescoGroup.position.set(185, 0, 455);

    const smescoPodium = new THREE.Mesh(new THREE.BoxGeometry(32, 16, 26), concreteOfficeMat);
    smescoPodium.position.set(0, 8, 0);
    smescoPodium.castShadow = true;
    smescoGroup.add(smescoPodium);

    // Futuristic Spherical Dome Exhibition Hall
    const smescoDome = new THREE.Mesh(
      new THREE.SphereGeometry(12, 24, 14, 0, Math.PI * 2, 0, Math.PI / 1.7),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.25, metalness: 0.85 })
    );
    smescoDome.position.set(0, 16, 0);
    smescoDome.castShadow = true;
    smescoGroup.add(smescoDome);

    // SME Office Tower
    const smeTower = new THREE.Mesh(new THREE.BoxGeometry(18, 65, 18), corporateGlassMat);
    smeTower.position.set(18, 32.5, -8);
    smeTower.castShadow = true;
    smescoGroup.add(smeTower);
    this.proceduralGroup.add(smescoGroup);

    // B. Kompleks Menara Bidakara & Auditorium Birawa ([215, 0, 475])
    const bidakaraGroup = new THREE.Group();
    bidakaraGroup.position.set(215, 0, 475);

    // Twin Bidakara Towers
    [-9, 9].forEach((bx) => {
      const bTower = new THREE.Mesh(new THREE.BoxGeometry(16, 68, 16), corporateGlassMat);
      bTower.position.set(bx, 34, 0);
      bTower.castShadow = true;
      bidakaraGroup.add(bTower);
    });

    // Birawa Grand Auditorium (Curved Classical Roof)
    const auditorium = new THREE.Mesh(new THREE.CylinderGeometry(14, 15, 12, 16), concreteOfficeMat);
    auditorium.position.set(0, 6, 18);
    auditorium.castShadow = true;
    bidakaraGroup.add(auditorium);
    this.proceduralGroup.add(bidakaraGroup);
  }

  createStreetLamp(x, z, facingEast, arm = null) {
    this.pjuLampTransforms.push({
      x,
      z,
      facingEast,
      armX: arm ? arm.x : (facingEast ? 2 : -2),
      armZ: arm ? arm.z : 0
    });
  }

  /** Kepala lampu PJU gabungan Void B/C/D/E; hanya untuk pool cahaya, bukan instancing. */
  recordMergedPjuLamp(x, z, angle, side) {
    this.mergedPjuLampTransforms.push({
      x: x - Math.cos(angle) * 3.2 * side,
      z: z + Math.sin(angle) * 3.2 * side,
      armX: 0,
      armZ: 0
    });
  }

  /** PJU distrik Kelapa Gading & ring Danau Rawa Buaya, tanpa draw call/PointLight baru. */
  buildDistrictPju() {
    const addLamp = (x, z, armX, armZ) => {
      this.createStreetLamp(x, z, armX >= 0, { x: armX, z: armZ });
    };
    for (let z = -250; z >= -760; z -= 38) {
      if (Math.abs(z + 531) < 65) continue;
      addLamp(1184.5, z, 2, 0);
      addLamp(1211.5, z, -2, 0);
    }
    for (let x = 956; x <= 1344; x += 42) {
      if (x > 1140 && x < 1255) continue;
      addLamp(x, -519.5, 0, -2);
      addLamp(x, -542.5, 0, 2);
    }
    const lakeLamps = [
      [-1112, -366, 0, -2], [-1092, -366, 0, -2], [-1072, -366, 0, -2],
      [-1112, -434, 0, 2], [-1092, -434, 0, 2], [-1072, -434, 0, 2],
      [-1128, -384, 2, 0], [-1128, -416, 2, 0]
    ];
    lakeLamps.forEach(([x, z, armX, armZ]) => addLamp(x, z, armX, armZ));
  }

  buildStreetLampInstances() {
    const count = this.pjuLampTransforms.length;
    if (count === 0) return;

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.7 });
    const poleGeo = new THREE.CylinderGeometry(0.18, 0.28, 9, 6);
    const poleMesh = new THREE.InstancedMesh(poleGeo, poleMat, count);
    poleMesh.name = 'pju-pole';

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const bulbGeo = new THREE.SphereGeometry(0.35, 8, 8);
    const bulbMesh = new THREE.InstancedMesh(bulbGeo, this.pjuBulbMat, count);
    bulbMesh.name = 'pju-bulb-instanced';

    const dummy = new THREE.Object3D();
    this.pjuLampTransforms.forEach((lamp, index) => {
      dummy.position.set(lamp.x, 4.5, lamp.z);
      dummy.updateMatrix();
      poleMesh.setMatrixAt(index, dummy.matrix);

      dummy.position.set(lamp.x + lamp.armX, 8.5, lamp.z + lamp.armZ);
      dummy.updateMatrix();
      bulbMesh.setMatrixAt(index, dummy.matrix);
    });

    poleMesh.instanceMatrix.needsUpdate = true;
    bulbMesh.instanceMatrix.needsUpdate = true;
    this.proceduralGroup.add(poleMesh);
    this.proceduralGroup.add(bulbMesh);
  }

  buildPjuLightPool() {
    for (let i = 0; i < this.pjuLightPoolSize; i++) {
      const light = new THREE.PointLight(0xfffbeb, 0, 22, 1.5);
      light.name = 'pju-pool-light';
      light.visible = false;
      light.position.set(0, 8, 0);
      this.proceduralGroup.add(light);
      this.pjuLightPool.push(light);
    }
  }

  /**
   * Keep only the nearest PJU lights active at night so the shader never
   * evaluates every lamp in the full set. Refreshes after the camera moves 15 units.
   */
  updatePjuLights(cameraPosition) {
    if (this.currentTimePreset === 'day') {
      if (this.pjuLightsActive) {
        this.pjuLightPool.forEach((light) => {
          light.visible = false;
          light.intensity = 0;
        });
        this.pjuLightsActive = false;
      }
      return;
    }

    const dx = cameraPosition.x - this.lastPjuLightPosition.x;
    const dz = cameraPosition.z - this.lastPjuLightPosition.z;
    if (this.pjuLightsActive && dx * dx + dz * dz < 225) return;

    this.lastPjuLightPosition.copy(cameraPosition);

    const nearest = this.pjuLampTransforms
      .concat(this.mergedPjuLampTransforms)
      .map((lamp) => {
        const x = lamp.x + lamp.armX;
        const z = lamp.z + lamp.armZ;
        return { x, z, d: (x - cameraPosition.x) ** 2 + (z - cameraPosition.z) ** 2 };
      })
      .sort((a, b) => a.d - b.d);

    const intensity = this.currentTimePreset === 'night' ? 1.8 : 0.6;
    this.pjuLightPool.forEach((light, index) => {
      const nearestLamp = nearest[index];
      if (!nearestLamp) {
        light.visible = false;
        return;
      }
      light.position.set(nearestLamp.x, 8.0, nearestLamp.z);
      light.intensity = intensity;
      light.visible = true;
    });
    this.pjuLightsActive = true;
  }

  /**
   * Tahap 2 Jakarta Utara: Jaringan Jalan Tol Layang Pelabuhan (Harbour Toll Road),
   * Arteri Pesisir RE Martadinata / Lodan / Benyamin Sueb, Tata Air Danau Sunter,
   * Waduk Pluit, serta Garis Pantai Teluk Jakarta & Laut Jawa.
   *
   * Performa Optimal: Seluruh geometri digabungkan (geometry merging) menjadi 9 mesh tunggal
   * sehingga penambahan seluruh infrastruktur Jakarta Utara hanya memakan 9 draw calls.
   */
  buildNorthJakartaInfrastructure() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.8,
      metalness: 0.1
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      roughness: 0.8
    });
    const medianGrassMat = new THREE.MeshStandardMaterial({
      color: 0x15803d,
      roughness: 0.85
    });
    const viaductMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.65
    });
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      metalness: 0.5,
      roughness: 0.3
    });
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.6
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x0369a1,
      roughness: 0.15,
      metalness: 0.85,
      side: THREE.DoubleSide
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: SEA_NIGHT_INTENSITY
    });
    const parkMat = new THREE.MeshStandardMaterial({
      color: 0x166534,
      roughness: 0.9,
      side: THREE.DoubleSide
    });
    const seawallMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.7
    });

    const roadGeos = [];
    const swGeos = [];
    const medianGeos = [];
    const viaductGeos = [];
    const barrierGeos = [];
    const pierGeos = [];
    const waterGeos = [];
    const parkGeos = [];
    const seawallGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const addRoad = (x1, z1, x2, z2, roadWidth = 20, hasMedian = false, medianWidth = 3.0) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) return;
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      this.appendCleanRoadSegment(roadGeos, swGeos, x1, z1, x2, z2, roadWidth, roadWidth >= 12);

      // Green median
      if (hasMedian) {
        medianGeos.push(makeBox(medianWidth, 0.45, len + 0.1, mx, 0.225, mz, angle));
      }
    };

    const addTollViaduct = (x1, z1, x2, z2, viaductWidth = 21, y = 8.5) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      // Viaduct deck slab
      viaductGeos.push(makeBox(viaductWidth, 0.8, len + 0.5, mx, y, mz, angle));

      // Safety parapets / crash barriers
      [-1, 1].forEach((dir) => {
        const perpX = Math.cos(angle) * (viaductWidth * 0.5 - 0.4) * dir;
        const perpZ = -Math.sin(angle) * (viaductWidth * 0.5 - 0.4) * dir;
        barrierGeos.push(makeBox(0.6, 1.1, len + 0.5, mx + perpX, y + 0.8, mz + perpZ, angle));
      });
      // Center divider barrier
      barrierGeos.push(makeBox(0.8, 0.9, len + 0.5, mx, y + 0.7, mz, angle));

      // Support piers spaced every ~45m
      const pierCount = Math.max(1, Math.floor(len / 45));
      for (let i = 0; i <= pierCount; i++) {
        const t = i / pierCount;
        const px = x1 + dx * t;
        const pz = z1 + dz * t;
        pierGeos.push(makeBox(2.8, y, 2.8, px, y * 0.5, pz, angle));
        pierGeos.push(makeBox(viaductWidth * 0.85, 1.2, 3.2, px, y - 0.6, pz, angle));
      }
    };

    const addWaterPlane = (w, d, x, z, y = 0.04) => {
      const g = new THREE.PlaneGeometry(w, d);
      g.rotateX(-Math.PI / 2);
      g.translate(x, y, z);
      waterGeos.push(g);
    };

    const addParkPlane = (w, d, x, z, y = 0.02) => {
      const g = new THREE.PlaneGeometry(w, d);
      g.rotateX(-Math.PI / 2);
      g.translate(x, y, z);
      parkGeos.push(g);
    };

    // =========================================================================
    // 1. TATA AIR, WADUK RETENSI, DANAU SUNTER & TELUK JAKARTA
    // =========================================================================
    // Laut Jawa & Perairan Teluk Jakarta (kontur garis pantai OSM + pulau reklamasi/pelabuhan)
    const { shoreline, islands } = JAKARTA_COASTLINE_OSM;
    const seaShape = new THREE.Shape();
    seaShape.moveTo(-2900, -shoreline[0][1]);
    for (let i = 0; i < shoreline.length; i++) {
      seaShape.lineTo(shoreline[i][0], -shoreline[i][1]);
    }
    seaShape.lineTo(2900, -shoreline[shoreline.length - 1][1]);
    seaShape.lineTo(2900, 2900);
    seaShape.lineTo(-2900, 2900);
    seaShape.closePath();
    islands.forEach((isl) => {
      if (isl.length < 3) return;
      const holePts = isl.map(([ix, iz]) => new THREE.Vector2(ix, -iz));
      if (!THREE.ShapeUtils.isClockWise(holePts)) holePts.reverse();
      const hole = new THREE.Path();
      hole.setFromPoints(holePts);
      hole.closePath();
      seaShape.holes.push(hole);
    });
    const seaGeo = new THREE.ShapeGeometry(seaShape);
    seaGeo.rotateX(-Math.PI / 2);
    seaGeo.translate(0, 0.02, 0);
    waterGeos.push(seaGeo);

    // Tanggul Laut Pesisir & Seawall Breakwater
    seawallGeos.push(makeBox(330, 1.4, 4.5, -390, 0.7, -1045)); // Pluit - Sunda Kelapa
    seawallGeos.push(makeBox(520, 1.4, 4.5, 95, 0.7, -1045));  // Ancol Marina revetment
    seawallGeos.push(makeBox(390, 1.6, 5.0, 630, 0.8, -1090)); // JIS - Priok coastal dike
    seawallGeos.push(makeBox(180, 2.0, 6.0, 830, 1.0, -1270)); // Tanjung Priok harbor breakwater

    // Taman Waduk Pluit (Penampung Air Utama Jakarta Utara Barat)
    addWaterPlane(150, 190, -367, -1077, 0.04);
    addParkPlane(200, 240, -367, -1077, 0.02); // Taman RTH Waduk Pluit

    // Danau Sunter Barat (Sentra Dayung & Olahraga Air Jakarta Utara)
    addWaterPlane(70, 230, 590, -770, 0.04);
    addParkPlane(96, 250, 590, -770, 0.02); // Promenade Danau Sunter Barat

    // Danau Sunter Selatan / Timur (Twin Lake Sunter)
    addWaterPlane(110, 95, 720, -760, 0.04);
    addParkPlane(135, 120, 720, -760, 0.02); // Promenade Danau Sunter Selatan

    // Terusan Aliran Air: Kali Ancol & Muara Kali Sunter & Basin Sunda Kelapa
    addWaterPlane(16, 200, 210, -990, 0.03); // Kali Ancol
    addWaterPlane(14, 180, 550, -990, 0.03); // Muara Kali Sunter
    addWaterPlane(38, 125, -205, -980, 0.03); // Kolam Labuh Sunda Kelapa

    // =========================================================================
    // 2. JALAN TOL LAYANG PELABUHAN (HARBOUR TOLL ROAD / TOL IR. WIYOTO WIYONO)
    // Elevasi viaduk layang ganda Y = 8.5m membelah pesisir dari Pluit s.d. Priok
    // =========================================================================
    addTollViaduct(-520, -935, -205, -940, 21, 8.5); // Segmen 1: Pluit ke Sunda Kelapa
    addTollViaduct(-205, -940, 150, -945, 21, 8.5);  // Segmen 2: Sunda Kelapa ke Ancol
    addTollViaduct(150, -945, 528, -955, 21, 8.5);   // Segmen 3: Ancol ke Sisi Utara JIS
    addTollViaduct(528, -955, 830, -1180, 21, 8.5);  // Segmen 4: JIS ke Simpang Priok
    addTollViaduct(360, -500, 830, -1180, 19, 9.0);  // Segmen 5: Cabang Tol Wiyoto Wiyono Cempaka Putih - Priok

    // =========================================================================
    // 3. JARINGAN JALAN ARTERI UTAMA PESISIR (GROUND LEVEL)
    // =========================================================================
    // Jl. RE Martadinata & Jl. Lodan Raya (segmen Pluit-Ancol Barat ditangani Void D & Void R OSM)
    addRoad(60.0, -923.0, 530.0, -935.0, 22, true, 2.5); // Depan JIS & Ancol
    addRoad(530.0, -935.0, 830.0, -1160.0, 22, true, 2.5); // Menuju Tanjung Priok

    // Perpanjangan Boulevard Benyamin Sueb (Kemayoran - Ancol / Laut; pangkal selatan ditangani Void R OSM)
    addRoad(267.2, -615.0, 267.2, -925.0, 24, true, 3.5);

    // Jl. Boulevard Raya Kelapa Gading & Jl. Boulevard Barat Raya (permukaan ditangani Void J & Void S OSM)

    // Jaringan Jalan Danau Sunter (Sunter Barat, Utara & Selatan)
    addRoad(550.0, -640.0, 550.0, -900.0, 16, false); // Danau Sunter Barat
    addRoad(550.0, -900.0, 780.0, -900.0, 18, false); // Danau Sunter Utara (akses JIS)
    addRoad(550.0, -640.0, 780.0, -640.0, 16, false); // Danau Sunter Selatan

    // Jaringan Jalan Pluit & Pelabuhan Tanjung Priok (permukaan ditangani Void D, Void R, dan Void V OSM)

    // =========================================================================
    // 4. MERGE GEOMETRIES & ADD TO SCENE (Hanya 9 Draw Calls!)
    // =========================================================================
    const mergeAndAdd = (geos, mat, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, true, false);
    mergeAndAdd(swGeos, sidewalkMat, true, false);
    mergeAndAdd(medianGeos, medianGrassMat, true, false);
    mergeAndAdd(viaductGeos, viaductMat, true, false);
    mergeAndAdd(barrierGeos, barrierMat, true, false);
    mergeAndAdd(pierGeos, pierMat, true, false);
    mergeAndAdd(waterGeos, waterMat, false, false);
    mergeAndAdd(parkGeos, parkMat, true, false);
    mergeAndAdd(seawallGeos, seawallMat, true, false);
  }

  /**
   * Tahap 2 Jakarta Barat: Jaringan Jalan Tol, Arteri Utama & Koridor Tata Air
   *
   * 1. Jalan Tol Jakarta - Tangerang:
   *    - Dari Simpang Susun Tomang [-418, -224] melewati Kebon Jeruk [-785, -45],
   *      Simpang Susun Kembangan [-1040, -85], hingga Karang Tengah [-1350, -85].
   * 2. Jalan Tol Lingkar Luar Barat (JORR W1 / W2N):
   *    - Viaduk layang melintang dari Cengkareng / Bandara [-1040, -450] melintasi Kembangan [-1040, -85]
   *      menuju Meruya / Joglo [-1040, 280].
   * 3. Simpang Susun Kembangan (Interchange Tol Jakarta-Tangerang x Tol JORR W1):
   *    - Ramp layang multi-tingkat (trumpet & cloverleaf loops) menghubungkan kedua jalan tol.
   * 4. Poros Arteri Utama Jakarta Barat:
   *    - Jl. Daan Mogot: Simpang Grogol [-484, -403] ke Pesing [-650, -420] & Cengkareng [-1250, -450] + Flyover Pesing.
   *    - Jl. Panjang (Arteri Kebon Jeruk): Kedoya [-775, -420] -> Kebon Jeruk [-775, 12] -> Permata Hijau [-775, 320].
   *    - Jl. Puri Indah Raya & Boulevard Kembangan: Lingkar Sentra Bisnis Primer Barat.
   *    - Koridor Pecinan Glodok: Jl. Pancoran, Jl. Gajah Mada & Pintu Besar Selatan.
   * 5. Tata Air & Kanal Pengendali Banjir:
   *    - Kali Angke & Cengkareng Drain: Membelah Kembangan & Pesing ke arah laut utara.
   *    - Kali Pesanggrahan: Mengalir antara Kembangan dan Kebon Jeruk.
   *    - Jembatan-jembatan penyeberangan sungai tol dan arteri.
   *
   * Performa Ekstrem (Geometry Merging):
   * Seluruh geometri digabungkan per material menggunakan BufferGeometryUtils.mergeGeometries.
   * Total penambahan draw calls: Hanya 9 draw calls!
   */
  buildWestJakartaInfrastructure() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.8,
      metalness: 0.1
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      roughness: 0.8
    });
    const medianGrassMat = new THREE.MeshStandardMaterial({
      color: 0x15803d,
      roughness: 0.85
    });
    const viaductMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.65
    });
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      metalness: 0.5,
      roughness: 0.3
    });
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.6
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x0369a1,
      roughness: 0.15,
      metalness: 0.85,
      side: THREE.DoubleSide
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const canalWallMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.75
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });

    const roadGeos = [];
    const swGeos = [];
    const medianGeos = [];
    const viaductGeos = [];
    const barrierGeos = [];
    const pierGeos = [];
    const waterGeos = [];
    const canalWallGeos = [];
    const bridgeGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const addRoad = (x1, z1, x2, z2, roadWidth = 20, hasMedian = false, medianWidth = 3.0) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) return;
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      this.appendCleanRoadSegment(roadGeos, swGeos, x1, z1, x2, z2, roadWidth, roadWidth >= 12);

      // Green median
      if (hasMedian) {
        medianGeos.push(makeBox(medianWidth, 0.45, len + 0.1, mx, 0.225, mz, angle));
      }
    };

    const addTollViaduct = (x1, z1, x2, z2, viaductWidth = 22, y = 8.5) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      // Viaduct deck slab
      viaductGeos.push(makeBox(viaductWidth, 0.8, len + 0.5, mx, y, mz, angle));

      // Safety parapets / crash barriers
      [-1, 1].forEach((dir) => {
        const perpX = Math.cos(angle) * (viaductWidth * 0.5 - 0.4) * dir;
        const perpZ = -Math.sin(angle) * (viaductWidth * 0.5 - 0.4) * dir;
        barrierGeos.push(makeBox(0.6, 1.1, len + 0.5, mx + perpX, y + 0.8, mz + perpZ, angle));
      });
      // Center divider barrier
      barrierGeos.push(makeBox(0.8, 0.9, len + 0.5, mx, y + 0.7, mz, angle));

      // Support piers spaced every ~45m
      const pierCount = Math.max(1, Math.floor(len / 45));
      for (let i = 0; i <= pierCount; i++) {
        const t = i / pierCount;
        const px = x1 + dx * t;
        const pz = z1 + dz * t;
        pierGeos.push(makeBox(2.8, y, 2.8, px, y * 0.5, pz, angle));
        pierGeos.push(makeBox(viaductWidth * 0.85, 1.2, 3.2, px, y - 0.6, pz, angle));
      }
    };

    const addCurvedRamp = (x1, z1, y1, x2, z2, y2, rampWidth = 9.0) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;
      const my = (y1 + y2) * 0.5;

      viaductGeos.push(makeBox(rampWidth, 0.65, len + 0.4, mx, my, mz, angle));

      [-1, 1].forEach((dir) => {
        const perpX = Math.cos(angle) * (rampWidth * 0.5 - 0.3) * dir;
        const perpZ = -Math.sin(angle) * (rampWidth * 0.5 - 0.3) * dir;
        barrierGeos.push(makeBox(0.5, 0.9, len + 0.4, mx + perpX, my + 0.6, mz + perpZ, angle));
      });

      if (my >= 3.5) {
        pierGeos.push(makeBox(2.0, my, 2.0, mx, my * 0.5, mz, angle));
      }
    };

    const addRiverSegment = (x1, z1, x2, z2, riverWidth = 18, wallWidth = 1.0) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      const g = new THREE.PlaneGeometry(riverWidth, len + 0.4);
      g.rotateX(-Math.PI / 2);
      g.rotateY(angle);
      g.translate(mx, 0.04, mz);
      waterGeos.push(g);

      [-1, 1].forEach((dir) => {
        const perpX = Math.cos(angle) * (riverWidth * 0.5 + wallWidth * 0.5) * dir;
        const perpZ = -Math.sin(angle) * (riverWidth * 0.5 + wallWidth * 0.5) * dir;
        canalWallGeos.push(makeBox(wallWidth, 0.6, len + 0.4, mx + perpX, 0.3, mz + perpZ, angle));
      });
    };

    const addBridge = (x, y, z, w, h, d, rotY = 0) => {
      bridgeGeos.push(makeBox(w, h, d, x, y, z, rotY));
    };

    // =========================================================================
    // 1. JALAN TOL JAKARTA - TANGERANG (KORIDOR UTAMA BARAT)
    // Dari Simpang Susun Tomang [-418, -224] meluncur barat melewati Kebon Jeruk,
    // Simpang Susun Kembangan [-1040, -85], hingga Karang Tengah / Batas Barat [-1350, -85]
    // =========================================================================
    addTollViaduct(-418, -224, -600, -135, 22, 7.5);   // Segmen 1: Tomang ke Tanjung Duren Barat
    addTollViaduct(-600, -135, -785, -45, 22, 7.5);    // Segmen 2: Tanjung Duren ke Kebon Jeruk (Depan RCTI & Museum MACAN)
    addTollViaduct(-785, -45, -1040, -85, 22, 7.5);    // Segmen 3: Kebon Jeruk ke Interchange Kembangan
    addTollViaduct(-1040, -85, -1350, -85, 22, 7.5);   // Segmen 4: Kembangan ke Karang Tengah (Batas Barat Peta)

    // Gerbang Tol Kebon Jeruk & Kembangan (Kanopi Gerbang Tol)
    viaductGeos.push(makeBox(28, 1.2, 8, -750, 9.8, -45, -0.32)); // Kanopi GT Kebon Jeruk 1 & 2
    viaductGeos.push(makeBox(28, 1.2, 8, -1120, 9.8, -85, 0));    // Kanopi GT Kembangan / Karang Tengah

    // =========================================================================
    // 2. JALAN TOL LINGKAR LUAR JAKARTA BARAT (TOL JORR W1 / LINGKAR LUAR BARAT)
    // Viaduk layang utara-selatan melintasi Kembangan / Puri:
    // Menghubungkan Cengkareng / Bandara [-1040, -450] -> Kembangan [-1040, -85] -> Meruya/Joglo [-1040, 280]
    // Level elevasi Y = 9.5m s.d. 11.2m di atas Tol Jakarta-Tangerang
    // =========================================================================
    addTollViaduct(-1040, -450, -1040, -180, 22, 9.5);  // Segmen 1: Rawa Buaya / Cengkareng ke Kembangan Utara
    addTollViaduct(-1040, -180, -1040, 20, 22, 11.2);   // Segmen 2: Melintasi Simpang Susun Kembangan (Atas Tol Tangerang)
    addTollViaduct(-1040, 20, -1040, 280, 22, 9.5);     // Segmen 3: Kembangan Selatan ke Meruya / Joglo (Batas Selatan)

    // =========================================================================
    // 3. SIMPANG SUSUN KEMBANGAN (INTERCHANGE JORR W1 x TOL JAKARTA-TANGERANG)
    // 4 Curved Loop & Flyover Slip Ramps Menghubungkan Kedua Jalan Tol
    // =========================================================================
    addCurvedRamp(-1120, -85, 7.5, -1040, -170, 9.5, 9.5); // Ramp Tangerang -> JORR Utara (Bandara)
    addCurvedRamp(-1120, -85, 7.5, -1040, 10, 9.5, 9.5);   // Ramp Tangerang -> JORR Selatan (Pondok Indah)
    addCurvedRamp(-960, -85, 7.5, -1040, -170, 9.5, 9.5);  // Ramp Tomang/Pusat -> JORR Utara
    addCurvedRamp(-960, -85, 7.5, -1040, 10, 9.5, 9.5);    // Ramp Tomang/Pusat -> JORR Selatan

    // =========================================================================
    // 4. POROS ARTERI UTAMA JAKARTA BARAT
    // =========================================================================
    // A. Jl. Daan Mogot (segmen Pesing - Kedoya X=-860..-650 ditangani Void T OSM)
    addRoad(-860, -434, -1250, -450, 24, true, 3.5); // Taman Kota ke Cengkareng / Daan Mogot Barat

    // Flyover Pesing (Jembatan Layang Perlintasan Rel Pesing H=5.5m)
    addCurvedRamp(-580, -415, 0.8, -650, -420, 5.5, 11.0);
    addCurvedRamp(-650, -420, 5.5, -720, -425, 0.8, 11.0);

    // B. Koridor Jalan Panjang (Arteri Poros Utara-Selatan Kebon Jeruk; permukaan & Jl. Perjuangan ditangani Void T OSM)

    // C. Jl. Puri Indah Raya & Boulevard Kembangan (Ring Sentra Primer Barat)
    addRoad(-1040, -85, -1185, -75, 22, true, 3.0);   // Akses Interchange Kembangan ke Lippo Mall Puri
    addRoad(-1185, -75, -1185, -160, 20, false);      // Sisi Barat Lippo Mall Puri & The St. Moritz
    addRoad(-1185, -160, -1010, -160, 22, true, 3.0); // Boulevard Kembangan Selatan
    addRoad(-1010, -160, -1010, -80, 20, false);       // Sisi Timur Puri Indah Mall
    addRoad(-1010, -80, -1040, -85, 22, true, 3.0);   // Jl. Puri Agung ke Walikota Jakbar
    addRoad(-1040, -85, -1040, -30, 20, false);        // Akses Gerbang Kantor Walikota Jakarta Barat

    // D. Koridor Pecinan Bersejarah Glodok (permukaan Jl. Pancoran, Gajah Mada, Mangga Besar ditangani Void R OSM)

    // E. Jaringan Jalan Sekunder & Penghubung Void A (segmen X=-860..-650 ditangani Void T OSM)
    // 1. Jl. Greenville Raya & Jl. Taman Ratu Indah (permukaan ditangani Void T OSM)

    // 2. Jl. Kedoya Raya & Sunrise Garden (Kedoya Baru -> Puri Kencana)
    addRoad(-860, -240, -950, -220, 16, true, 2.0); // Sunrise Garden ke Puri Kencana

    // 3. Jl. Pos Pengumben Raya (Kebon Jeruk barat -> Joglo)
    addRoad(-860, 210, -1040, 210, 20, true, 2.5); // Batas barat Void T ke Joglo / Srengseng

    // 4. Jl. Perjuangan & Akses Underpass Tol Kebon Jeruk
    addRoad(-860, -45, -920, -45, 16, false); // Akses barat gerbang tol Kebon Jeruk ke Kedoya Selatan

    // 5. Jl. Kebon Jeruk Raya / Kemanggisan Ilir (Sukabumi Utara -> Jl. Panjang; ditangani Void T OSM)

    // 6. Akses Lingkar Taman Cattleya & Simpang Tomang Barat (permukaan ditangani Core OSM S. Parman)

    // =========================================================================
    // 5. TATA AIR & KANAL PENGENDALI BANJIR JAKARTA BARAT
    // =========================================================================
    // Kali Angke & Cengkareng Drain (Aliran Sungai Alami Membelah Barat ke Laut)
    addRiverSegment(-970, 200, -970, -30, 20, 1.2);   // Meruya ke Kembangan
    addRiverSegment(-970, -30, -950, -220, 20, 1.2);  // Kembangan ke Kedoya
    addRiverSegment(-950, -220, -890, -420, 22, 1.2); // Kedoya ke Pesing
    addRiverSegment(-890, -420, -890, -780, 26, 1.4); // Cengkareng Drain ke Laut

    // Kali Pesanggrahan (Membelah Kebon Jeruk & Kembangan)
    addRiverSegment(-840, 260, -840, 30, 18, 1.0);   // Kebon Jeruk Selatan
    addRiverSegment(-840, 30, -840, -180, 18, 1.0);  // Samping MNC Studios & MACAN
    addRiverSegment(-840, -180, -840, -380, 18, 1.0); // Menuju Kedoya Utara

    // Jembatan-Jembatan Penyeberangan Sungai:
    addBridge(-970, 8.2, -85, 24, 1.4, 26, 0); // Jembatan Tol Tangerang atas Kali Angke
    addBridge(-890, 1.2, -435, 26, 1.4, 28, 0); // Jembatan Daan Mogot Pesing atas Kali Angke
    addBridge(-840, 1.2, 15, 24, 1.4, 22, 0); // Jembatan Arteri Jl. Panjang atas Kali Pesanggrahan
    addBridge(-840, 1.2, -45, 24, 1.4, 24, 0); // Jembatan Tol Tangerang atas Kali Pesanggrahan

    // Kali Sekretaris (Sungai Pengendali Banjir Tanjung Duren -> Greenville -> Kedoya)
    addRiverSegment(-670, 220, -680, 50, 14, 1.0);  // Sukabumi Selatan ke Pos Pengumben
    addRiverSegment(-680, 50, -690, -100, 14, 1.0);  // Kebon Jeruk ke Greenville
    addRiverSegment(-690, -100, -710, -280, 14, 1.0); // Greenville ke Kedoya Utara

    // Danau Retensi Taman Cattleya Tomang Barat (Kolam Retensi Banjir Alami 55m x 45m)
    const cattleyaLakeGeo = new THREE.PlaneGeometry(55, 45);
    cattleyaLakeGeo.rotateX(-Math.PI / 2);
    cattleyaLakeGeo.translate(-530, 0.04, -110);
    waterGeos.push(cattleyaLakeGeo);
    canalWallGeos.push(makeBox(57, 0.5, 47, -530, 0.25, -110));

    // Jembatan Penyeberangan Void A:
    addBridge(-690, 1.2, -175, 20, 1.4, 18, 0); // Jembatan Jl. Greenville Raya atas Kali Sekretaris
    addBridge(-675, 1.2, 210, 22, 1.4, 18, 0);  // Jembatan Jl. Pos Pengumben atas Kali Sekretaris
    addBridge(-860, 1.2, -240, 22, 1.4, 20, 0); // Jembatan Jl. Kedoya Raya atas Kali Pesanggrahan

    // =========================================================================
    // 6. MERGE GEOMETRIES & ADD TO SCENE (Hanya 9 Draw Calls!)
    // =========================================================================
    const mergeAndAdd = (geos, mat, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, true, false);
    mergeAndAdd(swGeos, sidewalkMat, true, false);
    mergeAndAdd(medianGeos, medianGrassMat, true, false);
    mergeAndAdd(viaductGeos, viaductMat, true, false);
    mergeAndAdd(barrierGeos, barrierMat, true, false);
    mergeAndAdd(pierGeos, pierMat, true, false);
    mergeAndAdd(waterGeos, waterMat, false, false);
    mergeAndAdd(canalWallGeos, canalWallMat, true, false);
    mergeAndAdd(bridgeGeos, bridgeMat, true, false);
  }

  /**
   * Tahap 2 Jakarta Timur: Jaringan Jalan Tol, Arteri Utama & Koridor Tata Air KBT
   *
   * 1. JALAN TOL JAKARTA TIMUR:
   *    - Tol Jagorawi (Cawang -> TMII -> Ciracas): Viaduk & at-grade expressway 8 lajur, GT Cililitan & GT TMII/Pasar Rebo.
   *    - Tol Jakarta - Cikampek: Cawang -> Halim -> Cipinang Melayu -> Bekasi + MBZ Japek Elevated upper deck (Y=14.0m) & GT Halim Utama.
   *    - Tol Becakayu (Bekasi - Cawang - Kampung Melayu): Viaduk layang di atas bantaran Kalimalang (Y=9.5m).
   *    - Tol Ir. Wiyoto Wiyono (By-Pass Cawang - Rawamangun - Tanjung Priok): Koridor layang megah utara-selatan di atas Jl. DI Panjaitan & Jl. Jend. A. Yani (Y=9.0m).
   *    - Simpang Susun Cawang Ramps & Loop Connectors.
   * 2. POROS ARTERI UTAMA JAKARTA TIMUR:
   *    - Jl. Matraman Raya -> Jl. Jatinegara Barat/Timur -> Jl. Otista -> Cawang.
   *    - Jl. Pemuda & Jl. Pramuka (Poros Rawamangun ke Matraman / Salemba).
   *    - Jl. Kolonel Sugiono & Jl. Basuki Rahmat (Casablanca Timur / Non-Tol) + Flyover Cipinang.
   *    - Jl. DI Panjaitan & Jl. Mayjen Sutoyo (Arteri By-Pass Bawah Tol).
   *    - Jl. Raya Pondok Gede & Akses Halim / TMII / Lubang Buaya.
   * 3. TATA AIR & KANAL PENGENDALI BANJIR:
   *    - Kanal Banjir Timur (KBT): Kanal megah lebar 26m dari Cipinang melengkung ke Duren Sawit, Pondok Bambu, hingga Cakung.
   *    - Kali Malang: Saluran air baku sejajar di bawah Tol Becakayu.
   *    - Kali Ciliwung Timur: Aliran Kampung Melayu ke Bidara Cina dan Cawang.
   *    - Danau Retensi Waduk Ria Rio / Pulomas.
   * 4. Jembatan-Jembatan Penyeberangan Sungai & Kanal.
   *
   * Performa Ekstrem (Geometry Merging):
   * Seluruh geometri digabungkan per material menggunakan BufferGeometryUtils.mergeGeometries.
   * Total penambahan draw calls: Hanya 9 draw calls!
   */
  buildEastJakartaInfrastructure() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.8,
      metalness: 0.1
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      roughness: 0.8
    });
    const medianGrassMat = new THREE.MeshStandardMaterial({
      color: 0x15803d,
      roughness: 0.85
    });
    const viaductMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.65
    });
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      metalness: 0.5,
      roughness: 0.3
    });
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.6
    });
    const waterMat = createCanalWaterMaterial();
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const canalWallMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.75
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });

    const roadGeos = [];
    const swGeos = [];
    const medianGeos = [];
    const viaductGeos = [];
    const barrierGeos = [];
    const pierGeos = [];
    const waterGeos = [];
    const canalWallGeos = [];
    const bridgeGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const addRoad = (x1, z1, x2, z2, roadWidth = 20, hasMedian = false, medianWidth = 3.0) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      this.appendCleanRoadSegment(roadGeos, swGeos, x1, z1, x2, z2, roadWidth, roadWidth >= 12);

      // Center median
      if (hasMedian && roadWidth >= 16) {
        medianGeos.push(makeBox(medianWidth, 0.4, len, mx, 0.2, mz, angle));
      }
    };

    const addTollViaduct = (x1, z1, x2, z2, width = 21, heightY = 8.5) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      // Concrete box girder deck
      viaductGeos.push(makeBox(width, 1.6, len + 0.6, mx, heightY, mz, angle));

      // Parapet and safety barriers
      [-1, 1].forEach((dir) => {
        const perpX = Math.cos(angle) * (width * 0.5 - 0.3) * dir;
        const perpZ = -Math.sin(angle) * (width * 0.5 - 0.3) * dir;
        barrierGeos.push(makeBox(0.6, 1.1, len + 0.6, mx + perpX, heightY + 1.15, mz + perpZ, angle));
      });

      // Support piers along viaduct length every ~38m
      const pierCount = Math.max(1, Math.floor(len / 38));
      for (let p = 0; p <= pierCount; p++) {
        const t = (p + 0.5) / (pierCount + 1);
        const px = x1 + dx * t;
        const pz = z1 + dz * t;
        pierGeos.push(makeBox(2.6, heightY, 2.6, px, heightY * 0.5, pz, angle));
        // Crosshead hammerhead pier cap
        pierGeos.push(makeBox(width * 0.85, 1.4, 3.2, px, heightY - 0.7, pz, angle));
      }
    };

    const addCurvedRamp = (x1, z1, y1, x2, z2, y2, width = 9.5) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;
      const my = (y1 + y2) * 0.5;

      viaductGeos.push(makeBox(width, 1.2, len + 0.4, mx, my, mz, angle));

      [-1, 1].forEach((dir) => {
        const perpX = Math.cos(angle) * (width * 0.5 - 0.25) * dir;
        const perpZ = -Math.sin(angle) * (width * 0.5 - 0.25) * dir;
        barrierGeos.push(makeBox(0.5, 0.9, len + 0.4, mx + perpX, my + 0.95, mz + perpZ, angle));
      });

      pierGeos.push(makeBox(2.2, my, 2.2, mx, my * 0.5, mz, angle));
    };

    const addRiverSegment = (x1, z1, x2, z2, width = 26, depth = 1.4, drawWalls = true) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;

      // Water surface
      waterGeos.push(makeBox(width, 0.2, len + 0.4, mx, -0.05, mz, angle));

      // Stone/Concrete canal retaining walls
      if (drawWalls) {
        [-1, 1].forEach((dir) => {
          const perpX = Math.cos(angle) * (width * 0.5 + 0.6) * dir;
          const perpZ = -Math.sin(angle) * (width * 0.5 + 0.6) * dir;
          canalWallGeos.push(makeBox(1.2, depth + 0.4, len + 0.4, mx + perpX, 0.2, mz + perpZ, angle));
        });
      }
    };

    const addBridge = (x, y, z, width, height, length, rotY = 0) => {
      bridgeGeos.push(makeBox(width, height, length, x, y, z, rotY));
    };

    // Jembatan rel di atas KBT: dek tetap di bawah permukaan ballast (0,33)
    // agar pita rel tidak tertutup, sedangkan girder samping dan abutment
    // memberi dukungan visual di kedua tebing kanal.
    const addRailBridgeOverKbt = (x, z, angle) => {
      const width = 24;
      const length = 48;
      const sinA = Math.sin(angle);
      const cosA = Math.cos(angle);
      bridgeGeos.push(makeBox(width, 0.6, length, x, 0.0, z, angle));
      [-1, 1].forEach((dir) => {
        const px = cosA * (width * 0.5 - 0.35) * dir;
        const pz = -sinA * (width * 0.5 - 0.35) * dir;
        bridgeGeos.push(makeBox(0.7, 1.35, length, x + px, 0.95, z + pz, angle));
      });
      [-1, 1].forEach((dir) => {
        const ax = x + sinA * 22.5 * dir;
        const az = z + cosA * 22.5 * dir;
        bridgeGeos.push(makeBox(width, 1.25, 2.6, ax, -0.35, az, angle));
      });
    };

    // =========================================================================
    // 1. JALAN TOL JAGORAWI (JAKARTA - BOGOR - CIAWI)
    // Poros tol selatan pertama Indonesia: Cawang -> Cililitan -> TMII -> Ciracas/Pasar Rebo
    // =========================================================================
    addTollViaduct(712, 724, 780, 950, 24, 7.5);   // Segmen 1: Cawang ke Cililitan
    addTollViaduct(780, 950, 890, 1220, 24, 6.5);  // Segmen 2: Cililitan ke Kramat Jati
    addTollViaduct(890, 1220, 1040, 1550, 24, 6.5); // Segmen 3: Kramat Jati ke TMII Interchange
    addTollViaduct(1040, 1550, 1120, 1850, 24, 6.5); // Segmen 4: TMII ke Ciracas / Pasar Rebo (Batas Selatan)

    // Kanopi Gerbang Tol (GT Cililitan & GT TMII)
    viaductGeos.push(makeBox(32, 1.4, 8, 770, 8.8, 930, 0.3));
    viaductGeos.push(makeBox(32, 1.4, 8, 1020, 8.8, 1520, 0.3));

    // =========================================================================
    // 2. JALAN TOL JAKARTA - CIKAMPEK (TOL JAPEK & JAPEK ELEVATED / MBZ)
    // Poros urat nadi Trans Jawa: Cawang -> Halim -> Cipinang Melayu -> Perbatasan Bekasi
    // Termasuk double-decker elevated viaduct Y=14.0m
    // =========================================================================
    addTollViaduct(712, 724, 893, 993, 22, 7.5);    // Segmen 1: Cawang ke Halim Perdanakusuma
    addTollViaduct(893, 993, 1150, 1080, 22, 7.5);  // Segmen 2: Halim ke Cipinang Melayu / Kalimalang
    addTollViaduct(1150, 1080, 1450, 1150, 22, 7.5); // Segmen 3: Cipinang Melayu ke Perbatasan Bekasi

    // Upper Deck MBZ / Japek Elevated Viaduct (Elevasi Y=14.0m di atas tol bawah)
    addTollViaduct(893, 993, 1150, 1080, 18, 14.0);
    addTollViaduct(1150, 1080, 1450, 1150, 18, 14.0);

    // Kanopi Gerbang Tol Halim Utama
    viaductGeos.push(makeBox(34, 1.4, 8, 920, 8.8, 1010, 0.42));

    // =========================================================================
    // 3. JALAN TOL BECAKAYU (BEKASI - CAWANG - KAMPUNG MELAYU)
    // Viaduk layang ikonik di atas koridor Kalimalang (Y=9.5m):
    // Cawang / DI Panjaitan -> Cipinang Bali -> Duren Sawit / Pondok Kelapa
    // =========================================================================
    addTollViaduct(712, 600, 1050, 680, 19, 9.5);  // Segmen 1: Cawang ke Cipinang Bali
    addTollViaduct(1050, 680, 1400, 720, 19, 9.5); // Segmen 2: Cipinang Bali ke Duren Sawit / Pondok Kelapa

    // =========================================================================
    // 4. JALAN TOL IR. WIYOTO WIYONO (BY-PASS CAWANG - RAWAMANGUN - TANJUNG PRIOK)
    // Viaduk layang utara-selatan di atas Jl. DI Panjaitan & Jl. Jend. A. Yani (Y=9.0m):
    // Cawang -> Kebon Nanas -> Simpang Pramuka -> Velodrome Rawamangun -> Pulomas / Priok
    // =========================================================================
    addTollViaduct(712, 724, 720, 320, 21, 9.0);   // Segmen 1: Cawang ke Kebon Nanas
    addTollViaduct(720, 320, 800, 50, 21, 9.0);    // Segmen 2: Kebon Nanas ke Simpang Pramuka
    addTollViaduct(800, 50, 945, -57, 21, 9.0);    // Segmen 3: Simpang Pramuka ke Velodrome Rawamangun
    addTollViaduct(945, -57, 850, -350, 21, 9.0);  // Segmen 4: Velodrome ke Pulomas / By-Pass Priok (Menyambung Tol Pelabuhan)

    // =========================================================================
    // 5. SIMPANG SUSUN CAWANG LOOPS & CONNECTORS
    // Ramp lengkung menghubungkan 4 penjuru jalan tol di Cawang
    // =========================================================================
    addCurvedRamp(650, 724, 7.5, 712, 660, 9.5, 9.5);  // Ramp Tol Dalam Kota -> By-Pass Priok
    addCurvedRamp(712, 660, 9.5, 780, 724, 7.5, 9.5);  // Ramp By-Pass Priok -> Tol Cikampek
    addCurvedRamp(780, 724, 7.5, 712, 780, 9.5, 9.5);  // Ramp Tol Cikampek -> Tol Jagorawi
    addCurvedRamp(712, 780, 9.5, 650, 724, 7.5, 9.5);  // Ramp Tol Jagorawi -> Tol Dalam Kota

    // =========================================================================
    // 6. POROS ARTERI UTAMA JAKARTA TIMUR
    // (Segmen di dalam koridor Void N dirender secara autentik & presisi via VOID_N_OSM;
    // segmen luar ke arah Cawang, Pulogadung, & Duren Sawit tetap terhubung rapi di sini)
    // =========================================================================
    // A. Koridor Jl. Matraman Raya -> Jl. Jatinegara Barat/Timur -> Jl. Otista -> Cawang (permukaan Cawang-Otista ditangani VOID_Q_OSM)

    // B. Koridor Jl. Pemuda & Jl. Pramuka (Poros Rawamangun ke Matraman)
    addRoad(945, -57, 1350, -30, 22, true, 3.0);  // Jl. Pemuda Timur (Menuju Pulogadung)

    // C. Koridor Jl. Kolonel Sugiono & Jl. Basuki Rahmat (Casablanca Timur / Non-Tol)
    addRoad(850, 520, 1200, 520, 22, true, 3.0);  // Jl. Kolonel Sugiono (Cipinang ke Duren Sawit)

    // Flyover Cipinang (Jembatan Layang Non-Tol di atas perlintasan rel/simpang)
    addCurvedRamp(800, 520, 0.8, 870, 520, 6.0, 11.0);
    addCurvedRamp(870, 520, 6.0, 940, 520, 0.8, 11.0);

    // D. Koridor Jl. DI Panjaitan & Jl. Mayjen Sutoyo (selatan z=560 ditangani VOID_Q_OSM; bagian utara ke Kebon Nanas via Void N)

    // E. Koridor Jl. Raya Pondok Gede & Akses Halim / TMII / Lubang Buaya (mulai tepi timur Void Q x=960 agar tidak memotong landasan Halim)
    addRoad(960, 1070, 1182, 1324, 18, false);    // Tepian Pondok Gede ke Monumen Pancasila Sakti
    addRoad(1182, 1324, 1040, 1551, 18, false);   // Monumen Pancasila Sakti ke Gerbang TMII
    addRoad(1040, 1551, 1040, 1480, 20, true, 2.5); // Jl. Raya Taman Mini ke Akses Tol Jagorawi

    // =========================================================================
    // 7. TATA AIR & KANAL PENGENDALI BANJIR JAKARTA TIMUR
    // =========================================================================
    // A. Kanal Banjir Timur (KBT / Eastern Flood Canal)
    // Mengalir megah dari Cipinang melengkung ke Duren Sawit, Pondok Bambu, hingga Cakung
    addRiverSegment(850, 580, 1150, 350, 26, 1.4);  // KBT Segmen 1: Cipinang ke Duren Sawit
    const kbtSeg2Length = Math.hypot(170, 250);
    const kbtSeg2DirX = 170 / kbtSeg2Length;
    const kbtSeg2DirZ = -250 / kbtSeg2Length;
    const kbtRailGapBefore = [
      CIKARANG_RAIL_KBT_CROSSING.x - kbtSeg2DirX * KBT_RAIL_BRIDGE_GAP,
      CIKARANG_RAIL_KBT_CROSSING.z - kbtSeg2DirZ * KBT_RAIL_BRIDGE_GAP
    ];
    const kbtRailGapAfter = [
      CIKARANG_RAIL_KBT_CROSSING.x + kbtSeg2DirX * KBT_RAIL_BRIDGE_GAP,
      CIKARANG_RAIL_KBT_CROSSING.z + kbtSeg2DirZ * KBT_RAIL_BRIDGE_GAP
    ];
    addRiverSegment(1150, 350, kbtRailGapBefore[0], kbtRailGapBefore[1], 26, 1.4); // KBT Segmen 2a: Duren Sawit ke jembatan rel
    addRiverSegment(kbtRailGapBefore[0], kbtRailGapBefore[1], kbtRailGapAfter[0], kbtRailGapAfter[1], 26, 1.4, false); // Air tanpa dinding di bawah jembatan rel
    addRiverSegment(kbtRailGapAfter[0], kbtRailGapAfter[1], 1320, 100, 26, 1.4); // KBT Segmen 2b: jembatan rel ke Pondok Bambu
    addRiverSegment(1320, 100, 1500, -250, 26, 1.4); // KBT Segmen 3: Pondok Bambu ke Pulogebang / Cakung

    // Konektor KBT ke kepala badan air OSM Void E di (2088.6, -478.4) agar
    // kanal tidak berakhir buntu di ujung segmen Pulogebang.
    addRiverSegment(1500, -250, 1620, -300, 26, 1.4);
    addRiverSegment(1620, -300, 1760, -330, 26, 1.4);
    addRiverSegment(1760, -330, 1900, -390, 26, 1.4);
    addRiverSegment(1900, -390, 2000, -430, 26, 1.4);
    addRiverSegment(2000, -430, 2088.6, -478.4, 26, 1.4);

    // Jalan Inspeksi Ganda & Jalur Hijau Tanggul KBT
    addRoad(855, 595, 1155, 365, 8, false); // Inspeksi Sisi Timur Segmen 1
    addRoad(845, 565, 1145, 335, 8, false); // Inspeksi Sisi Barat Segmen 1
    addRoad(1155, 365, 1325, 115, 8, false); // Inspeksi Sisi Timur Segmen 2
    addRoad(1145, 335, 1315, 85, 8, false);  // Inspeksi Sisi Barat Segmen 2

    // B. Kali Malang (Saluran Air Baku Tarum Barat di bawah Tol Becakayu)
    addRiverSegment(720, 600, 1050, 680, 16, 1.2);  // Kali Malang Segmen 1: Cawang ke Cipinang Melayu
    addRiverSegment(1050, 680, 1400, 720, 16, 1.2); // Kali Malang Segmen 2: Cipinang Melayu ke Pondok Kelapa

    // C. Kali Ciliwung Timur (Aliran Ciliwung Kampung Melayu - Cawang)
    addRiverSegment(570, 380, 610, 480, 18, 1.2);   // Ciliwung Kp. Melayu ke Bidara Cina
    addRiverSegment(610, 480, 680, 700, 18, 1.2);   // Ciliwung Bidara Cina ke Cawang

    // D. Waduk Ria Rio / Pulomas (Danau Retensi Pengendali Banjir Timur Laut)
    const riaRioWaterGeo = new THREE.CylinderGeometry(28, 28, 0.8, 24);
    riaRioWaterGeo.scale(1.25, 1.0, 0.9);
    riaRioWaterGeo.translate(850, -0.1, -280);
    waterGeos.push(riaRioWaterGeo);

    // Tanggul & Taman Riparian Waduk Ria Rio
    const riaRioParkGeo = new THREE.RingGeometry(28, 36, 24);
    riaRioParkGeo.rotateX(-Math.PI / 2);
    riaRioParkGeo.scale(1.25, 1.0, 0.9);
    riaRioParkGeo.translate(850, 0.15, -280);
    medianGeos.push(riaRioParkGeo);

    // =========================================================================
    // 8. JEMBATAN-JEMBATAN PENYEBERANGAN SUNGAI & KANAL
    // =========================================================================
    addBridge(1020, 1.2, 450, 24, 1.4, 30, 0.65); // Jembatan KBT Casablanca (Jl. Kolonel Sugiono)
    addBridge(1230, 1.2, 220, 24, 1.4, 30, 0.65); // Jembatan KBT Raden Inten / Duren Sawit
    addBridge(890, 8.2, 680, 26, 1.4, 22, 0);     // Jembatan Tol Becakayu & Arteri atas Kali Malang
    addBridge(570, 1.2, 380, 26, 1.4, 24, 0);     // Jembatan Kampung Melayu atas Kali Ciliwung
    addBridge(712, 1.2, 640, 26, 1.4, 22, 0);     // Jembatan Arteri Otista / MT Haryono atas Ciliwung Cawang
    addRailBridgeOverKbt(
      CIKARANG_RAIL_KBT_CROSSING.x,
      CIKARANG_RAIL_KBT_CROSSING.z,
      CIKARANG_RAIL_KBT_CROSSING.angle
    ); // Jembatan girder rel Cikarang di atas KBT

    // =========================================================================
    // 9. MERGE GEOMETRIES & ADD TO SCENE (Hanya 9 Draw Calls!)
    // =========================================================================
    const mergeAndAdd = (geos, mat, receiveShadow = true, castShadow = false, name = null) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        if (name) mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, true, false);
    mergeAndAdd(swGeos, sidewalkMat, true, false);
    mergeAndAdd(medianGeos, medianGrassMat, true, false);
    mergeAndAdd(viaductGeos, viaductMat, true, false);
    mergeAndAdd(barrierGeos, barrierMat, true, false);
    mergeAndAdd(pierGeos, pierMat, true, false);
    mergeAndAdd(waterGeos, waterMat, false, false, 'eastjakarta-water');
    mergeAndAdd(canalWallGeos, canalWallMat, true, false);
    mergeAndAdd(bridgeGeos, bridgeMat, true, false);
  }

  /**
   * Tahap 3 Jakarta Utara: Infill Urban Fabric, Distrik Logistik Tanjung Priok & Hutan Mangrove Pesisir.
   *
   * Performa Ekstrem (Instanced Rendering):
   * 1. 240+ Peti kemas kontainer dermaga Priok dirender via 1 InstancedMesh multi-warna.
   * 2. 120+ Ruko komersial & perumahan modern Kelapa Gading / Sunter dirender via 1 InstancedMesh.
   * 3. 16+ Gudang logistik kargo pelabuhan Priok dirender via 1 InstancedMesh.
   * 4. 140+ Vegetasi mangrove & cemara udang pesisir Teluk Jakarta dirender via 2 InstancedMesh.
   * Total hanya 5 draw calls untuk seluruh infill Jakarta Utara!
   */
  buildNorthJakartaInfillAndLogistics() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    // =========================================================================
    // 1. TERMINAL PETI KEMAS KONTAINER PELABUHAN TANJUNG PRIOK (1 Draw Call)
    // =========================================================================
    const containerMat = new THREE.MeshStandardMaterial({
      roughness: 0.5,
      metalness: 0.35
    });

    const containerItems = [];
    const shippingColors = [
      new THREE.Color(0x0080a5), // Maersk Blue
      new THREE.Color(0x006633), // Evergreen Green
      new THREE.Color(0xeb5310), // Hapag-Lloyd Orange
      new THREE.Color(0xd91458), // ONE Magenta
      new THREE.Color(0x0a192f), // CMA CGM Navy
      new THREE.Color(0x8b0000), // K-Line Crimson
      new THREE.Color(0x1d4ed8), // Cosco Blue
      new THREE.Color(0xcbd5e1)  // Silver Grey
    ];

    const yardBays = [
      // Yard Timur (Koja / JICT)
      { startX: 865, endX: 975, stepX: 22.0, startZ: -1210, endZ: -1310, stepZ: 4.8, maxTiers: 4 },
      // Yard Barat (Terminal 1 Priok)
      { startX: 730, endX: 810, stepX: 20.0, startZ: -1230, endZ: -1310, stepZ: 4.8, maxTiers: 3 }
    ];

    yardBays.forEach((bay) => {
      for (let x = bay.startX; x <= bay.endX; x += bay.stepX) {
        for (let z = bay.startZ; z <= bay.endZ; z += bay.stepZ) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233));
          const is40ft = hash > 0.4;
          const len = is40ft ? 12.0 : 6.0;
          const tiers = 1 + Math.floor(hash * bay.maxTiers);

          for (let tier = 0; tier < tiers; tier++) {
            const y = 1.3 + tier * 2.6;
            const colorIdx = Math.floor((hash * 100 + tier * 3) % shippingColors.length);
            containerItems.push({
              x: x + (is40ft ? 0 : (tier % 2 === 0 ? -3 : 3)),
              y,
              z,
              w: 2.44,
              h: 2.58,
              d: len,
              color: shippingColors[colorIdx]
            });
          }
        }
      }
    });

    if (containerItems.length > 0) {
      const containerMesh = new THREE.InstancedMesh(baseBoxGeo, containerMat, containerItems.length);
      containerMesh.receiveShadow = true;
      containerMesh.castShadow = false;

      containerItems.forEach((c, idx) => {
        dummy.position.set(c.x, c.y, c.z);
        dummy.scale.set(c.w, c.h, c.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        containerMesh.setMatrixAt(idx, dummy.matrix);
        containerMesh.setColorAt(idx, c.color);
      });

      containerMesh.instanceMatrix.needsUpdate = true;
      if (containerMesh.instanceColor) containerMesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(containerMesh);
    }

    // =========================================================================
    // 2. INFILL RUKO KOMERSIAL & RESIDENSIAL MODERN KELAPA GADING & SUNTER (1 Draw Call)
    // =========================================================================
    const infillMat = new THREE.MeshStandardMaterial({
      roughness: 0.75,
      metalness: 0.15
    });

    const infillItems = [];
    const infillColors = [
      new THREE.Color(0xf8fafc), // Clean white
      new THREE.Color(0xe2e8f0), // Light slate
      new THREE.Color(0xd7c4b7), // Warm beige
      new THREE.Color(0x94a3b8), // Modern grey
      new THREE.Color(0x334155), // Charcoal ruko
      new THREE.Color(0x0f766e)  // Teal accent
    ];

    // Kelapa Gading Boulevard Shophouses (Ruko 3-4 Lantai; zona selatan z>=-615 ditangani Void S)
    for (let z = -280; z >= -760; z -= 32) {
      if (z >= -615) continue;
      if (Math.abs(z - (-531)) < 60) continue; // Skip Mall Kelapa Gading zone
      const h1 = 12 + ((Math.abs(z) % 7) * 0.8);
      infillItems.push({ x: 1165, y: h1 * 0.5, z, w: 14, h: h1, d: 18, color: infillColors[Math.abs(z) % infillColors.length] });
      const h2 = 14 + ((Math.abs(z) % 5) * 0.7);
      infillItems.push({ x: 1235, y: h2 * 0.5, z, w: 14, h: h2, d: 18, color: infillColors[(Math.abs(z) + 2) % infillColors.length] });
      infillItems.push({ x: 1110, y: 4.5, z, w: 12, h: 9.0, d: 14, color: infillColors[(Math.abs(z) + 1) % infillColors.length] });
      infillItems.push({ x: 1285, y: 4.5, z, w: 12, h: 9.0, d: 14, color: infillColors[(Math.abs(z) + 3) % infillColors.length] });
    }

    // Sunter Modern Residential & Commercial Blocks
    for (let z = -650; z >= -860; z -= 35) {
      infillItems.push({ x: 505, y: 5.0, z, w: 16, h: 10.0, d: 16, color: infillColors[Math.abs(z) % infillColors.length] });
      infillItems.push({ x: 655, y: 7.0, z, w: 15, h: 14.0, d: 15, color: infillColors[(Math.abs(z) + 1) % infillColors.length] });
      infillItems.push({ x: 795, y: 5.5, z, w: 14, h: 11.0, d: 16, color: infillColors[(Math.abs(z) + 4) % infillColors.length] });
    }

    // Pluit & Penjaringan Residential Townhouses
    for (let z = -940; z >= -1080; z -= 34) {
      infillItems.push({ x: -475, y: 4.5, z, w: 15, h: 9.0, d: 15, color: infillColors[Math.abs(z) % infillColors.length] });
      infillItems.push({ x: -265, y: 5.25, z, w: 14, h: 10.5, d: 15, color: infillColors[(Math.abs(z) + 2) % infillColors.length] });
    }

    if (infillItems.length > 0) {
      const infillMesh = new THREE.InstancedMesh(baseBoxGeo, infillMat, infillItems.length);
      infillMesh.receiveShadow = true;

      infillItems.forEach((b, idx) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        infillMesh.setMatrixAt(idx, dummy.matrix);
        infillMesh.setColorAt(idx, b.color);
      });

      infillMesh.instanceMatrix.needsUpdate = true;
      if (infillMesh.instanceColor) infillMesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(infillMesh);
    }

    // =========================================================================
    // 3. KOMPLEKS PERGUDANGAN LOGISTIK PELABUHAN PRIOK (1 Draw Call)
    // =========================================================================
    const warehouseMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.65,
      metalness: 0.35
    });

    const warehouseItems = [];
    for (let x = 750; x <= 920; x += 45) {
      for (let z = -1130; z >= -1170; z -= 30) {
        warehouseItems.push({ x, y: 6.0, z, w: 32, h: 12.0, d: 22 });
      }
    }

    if (warehouseItems.length > 0) {
      const whMesh = new THREE.InstancedMesh(baseBoxGeo, warehouseMat, warehouseItems.length);
      whMesh.receiveShadow = true;

      warehouseItems.forEach((w, idx) => {
        dummy.position.set(w.x, w.y, w.z);
        dummy.scale.set(w.w, w.h, w.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        whMesh.setMatrixAt(idx, dummy.matrix);
      });

      whMesh.instanceMatrix.needsUpdate = true;
      this.proceduralGroup.add(whMesh);
    }

    // =========================================================================
    // 4. VEGETASI HUTAN MANGROVE & CEMARA UDANG PESISIR TELUK JAKARTA (2 Draw Calls)
    // =========================================================================
    const mangroveTrunkMat = new THREE.MeshStandardMaterial({
      color: 0x3e2723,
      roughness: 0.9
    });
    const mangroveFoliageMat = new THREE.MeshStandardMaterial({
      color: 0x1b4332,
      roughness: 0.85
    });

    const mangroveTransforms = [];
    const addTree = (x, z, scale = 1.0) => {
      mangroveTransforms.push({ x, z, scale });
    };

    // Sabuk Hutan Mangrove Penjaringan & Waduk Pluit
    for (let z = -990; z >= -1130; z -= 18) {
      addTree(-445 + Math.sin(z) * 6, z, 0.9 + Math.abs(Math.sin(z)) * 0.3);
      addTree(-290 + Math.cos(z) * 5, z, 0.85 + Math.abs(Math.cos(z)) * 0.3);
    }

    // Garis Pantai Teluk Jakarta & Pesisir Ancol
    for (let x = -80; x <= 360; x += 22) {
      addTree(x, -1035 + Math.sin(x * 0.1) * 4, 1.0 + Math.abs(Math.sin(x)) * 0.35);
    }

    // Promenade Tepian Danau Sunter
    for (let z = -660; z >= -880; z -= 24) {
      addTree(558, z, 0.95);
      addTree(622, z, 0.95);
      addTree(778, z, 0.95);
    }

    if (mangroveTransforms.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.24, 0.40, 3.8, 6);
      const foliageGeo = new THREE.ConeGeometry(2.6, 5.5, 7);
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, mangroveTrunkMat, mangroveTransforms.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, mangroveFoliageMat, mangroveTransforms.length);

      trunkMesh.receiveShadow = true;
      foliageMesh.receiveShadow = true;

      mangroveTransforms.forEach((t, idx) => {
        // Trunk
        dummy.position.set(t.x, 1.9 * t.scale, t.z);
        dummy.scale.set(t.scale, t.scale, t.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        // Foliage
        dummy.position.set(t.x, (3.8 + 2.5) * t.scale, t.z);
        dummy.scale.set(t.scale, t.scale, t.scale);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.instanceMatrix.needsUpdate = true;
      foliageMesh.instanceMatrix.needsUpdate = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }
  }

  /**
   * Tahap 3 Jakarta Barat: Infill Urban Fabric, Distrik Residensial Puri Indah, Ruko Kebon Jeruk & Peranakan Glodok.
   *
   * Performa Ekstrem (Instanced Rendering):
   * 1. 140+ Ruko Peranakan Tionghoa Glodok & Pinangsia (2-3 lantai atap genteng pelana, multi-warna).
   * 2. 180+ Residensial modern Puri Indah, Kembangan & Meruya (townhouse & cluster minimalis).
   * 3. 110+ Ruko komersial & sentra niaga Kebon Jeruk (Jl. Panjang & Kedoya) & Daan Mogot Pesing.
   * 4. 150+ Vegetasi pohon tropis: Palem Raja (Puri Indah) & Angsana rindang (Jl. Panjang & Daan Mogot).
   * Total penambahan draw calls: Hanya 6 draw calls!
   */
  buildWestJakartaInfillAndDistricts() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    // =========================================================================
    // 1. RUKO PERANAKAN TIONGHOA GLODOK, PINANGSIA & PETAK SEMBILAN (2 Draw Calls)
    // =========================================================================
    const glodokShophouseMat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.1 });
    const glodokRoofMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.65 });

    const glodokColors = [
      new THREE.Color(0xfef3c7), // Cream Wall
      new THREE.Color(0xb45309), // Terracotta
      new THREE.Color(0x991b1b), // Red Lacquer
      new THREE.Color(0xd97706), // Ochre Yellow
      new THREE.Color(0x0f766e), // Jade Green
      new THREE.Color(0xf1f5f9)  // Stucco White
    ];

    const glodokBldItems = [];
    const glodokRoofItems = [];

    // Blok Glodok Barat (Pancoran, Petak Sembilan, Pinangsia)
    for (let x = -190; x <= -60; x += 15) {
      for (let z = -740; z <= -620; z += 16) {
        // Jangan timpa jalan atau landmark Glodok
        if (Math.abs(x - (-120)) < 16 && Math.abs(z - (-680)) < 24) continue;
        if (Math.abs(x - (-95)) < 14) continue; // Jl. Gajah Mada koridor
        if (Math.abs(z - (-640)) < 12) continue; // Jl. Mangga Besar Barat

        const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233));
        const h = 8 + hash * 6; // 8m - 14m (2-3 lantai)
        const w = 11 + (hash * 3);
        const d = 12 + ((1 - hash) * 3);
        const colIdx = Math.floor(hash * glodokColors.length) % glodokColors.length;

        glodokBldItems.push({
          x: x + (hash - 0.5) * 3,
          y: h * 0.5,
          z: z + (hash - 0.5) * 3,
          w,
          h,
          d,
          color: glodokColors[colIdx]
        });

        // Atap pelana peranakan genteng merah
        glodokRoofItems.push({
          x: x + (hash - 0.5) * 3,
          y: h + 1.2,
          z: z + (hash - 0.5) * 3,
          w: w + 0.8,
          h: 2.2,
          d: d + 0.8
        });
      }
    }

    if (glodokBldItems.length > 0) {
      const bldMesh = new THREE.InstancedMesh(baseBoxGeo, glodokShophouseMat, glodokBldItems.length);
      bldMesh.receiveShadow = true;
      bldMesh.castShadow = true;

      glodokBldItems.forEach((b, idx) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        bldMesh.setMatrixAt(idx, dummy.matrix);
        bldMesh.setColorAt(idx, b.color);
      });

      bldMesh.instanceMatrix.needsUpdate = true;
      if (bldMesh.instanceColor) bldMesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(bldMesh);

      const roofMesh = new THREE.InstancedMesh(baseBoxGeo, glodokRoofMat, glodokRoofItems.length);
      roofMesh.receiveShadow = true;
      roofMesh.castShadow = true;

      glodokRoofItems.forEach((r, idx) => {
        dummy.position.set(r.x, r.y, r.z);
        dummy.scale.set(r.w, r.h, r.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        roofMesh.setMatrixAt(idx, dummy.matrix);
      });

      roofMesh.instanceMatrix.needsUpdate = true;
      this.proceduralGroup.add(roofMesh);
    }

    // =========================================================================
    // 2. RESIDENSIAL KLUSTER MODERN PURI INDAH & KEMBANGAN (1 Draw Call)
    // =========================================================================
    const residentialMat = new THREE.MeshStandardMaterial({
      roughness: 0.7,
      metalness: 0.15
    });

    const residentialColors = [
      new THREE.Color(0xf8fafc), // Pure White
      new THREE.Color(0xe2e8f0), // Light Gray
      new THREE.Color(0xcbd5e1), // Slate
      new THREE.Color(0xd97706), // Warm Timber Accent
      new THREE.Color(0x334155), // Charcoal Gray
      new THREE.Color(0x94a3b8)  // Modern Concrete
    ];

    const residentialItems = [];
    const residentialZones = [
      // Zona 1: Puri Indah Utara & Barat (sekitar Lippo Mall Puri & The St. Moritz)
      { minX: -1280, maxX: -1110, stepX: 20, minZ: -200, maxZ: -115, stepZ: 20, baseH: 8, maxH: 14 },
      // Zona 2: Puri Indah Selatan (sekitar Puri Indah Mall)
      { minX: -1080, maxX: -940, stepX: 18, minZ: -190, maxZ: -120, stepZ: 18, baseH: 7, maxH: 12 },
      // Zona 3: Kembangan Selatan / Perumahan Walikota
      { minX: -1120, maxX: -940, stepX: 18, minZ: -40, maxZ: 60, stepZ: 18, baseH: 7, maxH: 13 },
      // Zona 4: Meruya Utara / Kebon Jeruk Barat
      { minX: -1100, maxX: -910, stepX: 20, minZ: 85, maxZ: 180, stepZ: 20, baseH: 7, maxH: 12 },
      // Zona 5 (Void A): Greenville & Taman Ratu Indah (Residensial Mapan)
      { minX: -760, maxX: -600, stepX: 18, minZ: -250, maxZ: -130, stepZ: 18, baseH: 7.5, maxH: 12.5 },
      // Zona 6 (Void A): Sunrise Garden & Kedoya Baru (Barat Kali Pesanggrahan)
      { minX: -940, maxX: -795, stepX: 18, minZ: -280, maxZ: -150, stepZ: 18, baseH: 7.5, maxH: 13.0 },
      // Zona 7 (Void A): Kedoya Selatan & Sukabumi Utara (Antara Tol dan Kemanggisan)
      { minX: -760, maxX: -600, stepX: 18, minZ: -75, maxZ: 110, stepZ: 18, baseH: 7.0, maxH: 12.0 },
      // Zona 8 (Void A): Sukabumi Selatan & Pos Pengumben Timur/Barat
      { minX: -940, maxX: -600, stepX: 18, minZ: 130, maxZ: 280, stepZ: 18, baseH: 7.0, maxH: 12.5 }
    ];

    residentialZones.forEach((zone) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          // Lewati posisi landmark #58, #59, #60
          if (Math.abs(x - (-1040)) < 36 && Math.abs(z - (-90)) < 36) continue; // Walikota Jakbar
          if (Math.abs(x - (-1185)) < 55 && Math.abs(z - (-75)) < 50) continue; // Lippo Mall Puri
          if (Math.abs(x - (-1010)) < 45 && Math.abs(z - (-100)) < 40) continue; // Puri Indah Mall
          // Lewati koridor Tol JORR W1 dan Tol Tangerang
          if (Math.abs(x - (-1040)) < 16) continue;
          if (Math.abs(z - (-85)) < 16) continue;
          // Lewati landmark Void A (#70 s.d. #75) dan koridor Jl. Panjang
          if (Math.abs(x - (-775)) < 28 && Math.abs(z - (-260)) < 28) continue; // RS Graha Kedoya
          if (Math.abs(x - (-790)) < 26 && Math.abs(z - (-95)) < 26) continue;  // Wang Residence
          if (Math.abs(x - (-710)) < 28 && Math.abs(z - (-210)) < 28) continue; // IPEKA Greenville
          if (Math.abs(x - (-680)) < 26 && Math.abs(z - (-160)) < 26) continue; // Sentra Kuliner Greenville
          if (Math.abs(x - (-775)) < 28 && Math.abs(z - 210) < 28) continue;    // Sentra Pos Pengumben
          if (Math.abs(x - (-530)) < 36 && Math.abs(z - (-110)) < 36) continue; // Taman Cattleya
          if (Math.abs(x - (-785)) < 28 && Math.abs(z - 30) < 28) continue;     // RCTI MNC Studios
          if (Math.abs(x - (-775)) < 26 && Math.abs(z - 12) < 26) continue;     // Museum MACAN
          // Lewati koridor jalan arteri dan kanal sungai Void A
          if (Math.abs(x - (-775)) < 14) continue; // Jl. Panjang
          if (Math.abs(z - 210) < 14) continue;   // Jl. Pos Pengumben Raya
          if (Math.abs(z - (-180)) < 14 && x > -775 && x < -580) continue; // Jl. Greenville Raya
          if (Math.abs(z - (-45)) < 16) continue; // Koridor Tol Jakarta-Tangerang
          if (Math.abs(x - (-840)) < 12) continue; // Kali Pesanggrahan
          if (Math.abs(x - (-680)) < 12 && z > -250 && z < 220) continue; // Kali Sekretaris
          if (Math.abs(x - (-970)) < 16) continue; // Kali Angke
          if (x > -860 && x < -650 && z > -560 && z < 535) continue; // Ditangani infill padat Void T
          if (this.isNearVoidCRoad(x, z, 16)) continue; // Koridor jalan OSM Void C

          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233));
          const h = zone.baseH + hash * (zone.maxH - zone.baseH);
          const w = 12 + (hash * 4);
          const d = 13 + ((1 - hash) * 4);
          const colIdx = Math.floor(hash * residentialColors.length) % residentialColors.length;

          residentialItems.push({
            x: x + (hash - 0.5) * 4,
            y: h * 0.5,
            z: z + (hash - 0.5) * 4,
            w,
            h,
            d,
            color: residentialColors[colIdx]
          });
        }
      }
    });

    if (residentialItems.length > 0) {
      const resMesh = new THREE.InstancedMesh(baseBoxGeo, residentialMat, residentialItems.length);
      resMesh.receiveShadow = true;
      resMesh.castShadow = true;

      residentialItems.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        resMesh.setMatrixAt(idx, dummy.matrix);
        resMesh.setColorAt(idx, item.color);
      });

      resMesh.instanceMatrix.needsUpdate = true;
      if (resMesh.instanceColor) resMesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(resMesh);
    }

    // =========================================================================
    // 3. SENTRA RUKO & PERKANTORAN MODERN KEBON JERUK & DAAN MOGOT (1 Draw Call)
    // =========================================================================
    const commercialMat = new THREE.MeshStandardMaterial({
      roughness: 0.65,
      metalness: 0.3
    });

    const commercialColors = [
      new THREE.Color(0x1e293b), // Graphite Glass
      new THREE.Color(0x334155), // Steel Slate
      new THREE.Color(0x475569), // Corporate Blue-Gray
      new THREE.Color(0x0284c7), // Cyan Glass
      new THREE.Color(0xf1f5f9), // White Panel
      new THREE.Color(0x0f766e)  // Teal Accent
    ];

    const commercialItems = [];

    // Koridor Jl. Panjang & Kebon Jeruk Intercon (sekeliling RCTI & Museum MACAN; ditangani Void T infill)
    if (false) for (let z = -140; z <= 120; z += 22) {
      [-815, -735].forEach((x) => {
        // Hindari menabrak RCTI [-785, 30] dan Museum MACAN [-775, 12]
        if (Math.abs(x - (-785)) < 30 && Math.abs(z - 30) < 32) return;
        if (Math.abs(x - (-775)) < 26 && Math.abs(z - 12) < 28) return;
        if (Math.abs(z - (-45)) < 20) return; // Underpass Tol Tangerang

        const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233));
        const h = 14 + hash * 16; // 14m - 30m (4-8 lantai)
        const colIdx = Math.floor(hash * commercialColors.length) % commercialColors.length;

        commercialItems.push({
          x,
          y: h * 0.5,
          z,
          w: 16 + hash * 4,
          h,
          d: 15 + (1 - hash) * 4,
          color: commercialColors[colIdx]
        });
      });
    }

    // Koridor Gudang & Niaga Daan Mogot Pesing
    for (let x = -1150; x <= -680; x += 32) {
      if (x >= -860 && x <= -650) continue; // Ditangani infill Void T
      [-465, -400].forEach((z) => {
        // Lewati simpang flyover pesing
        if (Math.abs(x - (-650)) < 30 && Math.abs(z - (-420)) < 25) return;
        // Danau Rawa Buaya (landmark #80) — jangan menimbun badan air
        if (Math.abs(x - (-1080)) < 52 && Math.abs(z - (-400)) < 46) return;
        // Stasiun Kembangan (#85) — jaga koridor peron, JPO & jalur ganda
        if (Math.abs(x - (-955)) < 52 && Math.abs(z - (-437)) < 34) return;
        // Park and Ride Kembangan (#85) — forecourt transit di utara akses
        if (Math.abs(x - (-960)) < 48 && Math.abs(z - (-398)) < 16) return;
        if (this.isNearVoidCRoad(x, z, 26)) return; // Koridor jalan OSM Void C

        const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233));
        const h = 9 + hash * 8; // 9m - 17m
        const colIdx = Math.floor(hash * commercialColors.length) % commercialColors.length;

        commercialItems.push({
          x,
          y: h * 0.5,
          z,
          w: 22 + hash * 4,
          h,
          d: 16 + (1 - hash) * 4,
          color: commercialColors[colIdx]
        });
      });
    }

    // Koridor Ruko Modern Void A (Jl. Panjang & Sentra Pos Pengumben) - ditangani shophouse koridor Void T
    if (false) for (let z = -280; z <= 280; z += 20) {
      // Lewati underpass tol dan persimpangan arteri
      if (Math.abs(z - (-45)) < 18) continue;
      if (Math.abs(z - 210) < 16) continue;
      if (Math.abs(z - (-260)) < 24) continue; // RS Graha Kedoya
      if (Math.abs(z - (-95)) < 24) continue;  // Wang Residence
      if (Math.abs(z - 30) < 24) continue;    // MNC Studios
      if (Math.abs(z - 12) < 22) continue;    // Museum MACAN

      [-795, -755].forEach((x) => {
        const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233));
        const h = 12 + hash * 10; // 12m - 22m (3-5 lantai ruko)
        const colIdx = Math.floor(hash * commercialColors.length) % commercialColors.length;

        commercialItems.push({
          x,
          y: h * 0.5,
          z,
          w: 15 + hash * 3,
          h,
          d: 16 + (1 - hash) * 3,
          color: commercialColors[colIdx]
        });
      });
    }

    // Ruko Sepanjang Koridor Jl. Pos Pengumben Raya (Palmerah ke Joglo)
    for (let x = -980; x <= -600; x += 24) {
      if (x >= -860 && x <= -650) continue; // Ditangani shophouse koridor Void T
      if (Math.abs(x - (-775)) < 26) continue; // Simpang Jl. Panjang
      [195, 225].forEach((z) => {
        // Bendungan Polor (#86) — jaga badan Kali Angke dan tanggul pintu air
        if (Math.abs(x - (-970)) < 36 && Math.abs(z - 168) < 44) return;
        if (this.isNearVoidCRoad(x, z, 22)) return; // Koridor jalan OSM Void C

        const hash = Math.abs(Math.sin(x * 14.123 + z * 53.421));
        const h = 11 + hash * 9; // 11m - 20m
        const colIdx = Math.floor(hash * commercialColors.length) % commercialColors.length;

        commercialItems.push({
          x,
          y: h * 0.5,
          z,
          w: 18 + hash * 4,
          h,
          d: 14 + (1 - hash) * 3,
          color: commercialColors[colIdx]
        });
      });
    }

    if (commercialItems.length > 0) {
      const commMesh = new THREE.InstancedMesh(baseBoxGeo, commercialMat, commercialItems.length);
      commMesh.receiveShadow = true;
      commMesh.castShadow = true;

      commercialItems.forEach((c, idx) => {
        dummy.position.set(c.x, c.y, c.z);
        dummy.scale.set(c.w, c.h, c.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        commMesh.setMatrixAt(idx, dummy.matrix);
        commMesh.setColorAt(idx, c.color);
      });

      commMesh.instanceMatrix.needsUpdate = true;
      if (commMesh.instanceColor) commMesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(commMesh);
    }

    // =========================================================================
    // 4. VEGETASI PERKOTAAN TROPIS JAKARTA BARAT (Instanced Trees, 2 Draw Calls)
    // =========================================================================
    const palmTrunkMat = new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.8 });
    const treeFoliageMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85 });

    const treeTransforms = [];

    // Pohon Palem Raja di Median Boulevard Kembangan & Puri Indah
    for (let x = -1180; x <= -1020; x += 18) {
      treeTransforms.push({ x, z: -160, scale: 1.0, isPalm: true });
      treeTransforms.push({ x, z: -80, scale: 0.95, isPalm: true });
    }

    // Pohon Peneduh Angsana sepanjang koridor Jl. Panjang (Kebon Jeruk)
    for (let z = -140; z <= 240; z += 18) {
      if (Math.abs(z - (-45)) < 18) continue; // Jangan di underpass tol
      treeTransforms.push({ x: -762, z, scale: 1.1, isPalm: false });
      treeTransforms.push({ x: -788, z, scale: 1.1, isPalm: false });
    }

    // Pohon Peneduh sepanjang Jl. Daan Mogot Pesing
    for (let x = -1100; x <= -550; x += 26) {
      treeTransforms.push({ x, z: -418, scale: 1.05, isPalm: false });
    }

    // Pohon Peneduh Void A (Jl. Greenville Raya, Jl. Pos Pengumben & Kali Sekretaris) - koridor -860..-650 ditangani Void T
    for (let x = -760; x <= -590; x += 18) {
      if (x >= -860 && x <= -650) continue;
      treeTransforms.push({ x, z: -172, scale: 1.0, isPalm: false });
      treeTransforms.push({ x, z: -188, scale: 1.0, isPalm: false });
    }
    for (let x = -980; x <= -600; x += 22) {
      if (x >= -860 && x <= -650) continue;
      treeTransforms.push({ x, z: 202, scale: 1.05, isPalm: false });
      treeTransforms.push({ x, z: 218, scale: 1.05, isPalm: false });
    }
    for (let z = -260; z <= 240; z += 24) {
      // Bantaran Kali Sekretaris & Kali Pesanggrahan di -860..-650 ditangani Void T trees
    }

    if (treeTransforms.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.25, 0.45, 4.5, 6);
      const foliageGeo = new THREE.SphereGeometry(2.4, 8, 8);
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, palmTrunkMat, treeTransforms.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, treeFoliageMat, treeTransforms.length);

      trunkMesh.receiveShadow = true;
      foliageMesh.receiveShadow = true;

      treeTransforms.forEach((t, idx) => {
        // Trunk
        dummy.position.set(t.x, 2.25 * t.scale, t.z);
        dummy.scale.set(t.scale, t.scale, t.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        // Foliage canopy
        dummy.position.set(t.x, 5.0 * t.scale, t.z);
        dummy.scale.set(t.isPalm ? t.scale * 1.3 : t.scale * 1.0, t.scale * 0.85, t.isPalm ? t.scale * 1.3 : t.scale * 1.0);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.instanceMatrix.needsUpdate = true;
      foliageMesh.instanceMatrix.needsUpdate = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }
  }

  /**
   * Void B Tahap 2: Kali Mookervaart, perpanjangan Jl. Daan Mogot hingga Terminal Kalideres,
   * akses RSUD Cengkareng, Cengkareng Business City, dan Danau Rawa Buaya.
   *
   * Jalan dan kanal berasal dari OpenStreetMap, diproyeksikan dengan projectGpsToScene lalu
   * di-warp memakai transformasi affine yang mempertahankan enam anchor Void B. Seluruh
   * geometri digabung per material (10 draw call) dan PJU di sini hanya visual, tanpa
   * PointLight baru.
   */
  buildVoidBDaanMogot() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.8,
      metalness: 0.1
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      roughness: 0.8
    });
    const medianGrassMat = new THREE.MeshStandardMaterial({
      color: 0x15803d,
      roughness: 0.85
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.15,
      metalness: 0.8,
      side: THREE.DoubleSide
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const canalWallMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.75
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const medianGeos = [];
    const waterGeos = [];
    const wallGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const addRoadPolyline = (points, width, hasMedian = false, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
      if (hasMedian) {
        for (let i = 0; i < points.length - 1; i++) {
          const [x1, z1] = points[i];
          const [x2, z2] = points[i + 1];
          const dx = x2 - x1;
          const dz = z2 - z1;
          const len = Math.hypot(dx, dz);
          if (len < 0.5) continue;
          medianGeos.push(makeBox(3.4, 0.45, len + 0.1, (x1 + x2) * 0.5, 0.225, (z1 + z2) * 0.5, Math.atan2(dx, dz)));
        }
      }
    };

    const addPathPolyline = (points, width) => {
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        sidewalkGeos.push(
          makeBox(width, 0.3, len + 0.5, (x1 + x2) * 0.5, 0.15, (z1 + z2) * 0.5, angle)
        );
      }
    };

    const offsetPolyline = (points, offset) => points.map((p, i) => {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      const dx = next[0] - prev[0];
      const dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      return [p[0] + (-dz / len) * offset, p[1] + (dx / len) * offset];
    });

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addWaterPolyline = (points, width) => {
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        const mx = (x1 + x2) * 0.5;
        const mz = (z1 + z2) * 0.5;

        const water = new THREE.PlaneGeometry(width, len + 0.8);
        water.rotateX(-Math.PI / 2);
        water.rotateY(angle);
        water.translate(mx, 0.04, mz);
        waterGeos.push(water);

        [-1, 1].forEach((dir) => {
          const px = Math.cos(angle) * (width * 0.5 + 0.6) * dir;
          const pz = -Math.sin(angle) * (width * 0.5 + 0.6) * dir;
          wallGeos.push(makeBox(1.2, 0.7, len + 0.8, mx + px, 0.3, mz + pz, angle));
        });
      }
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const waterway = VOID_B_OSM.waterways[0];
    addWaterPolyline(waterway.points, waterway.width);
    addPathPolyline(offsetPolyline(waterway.points, waterway.width * 0.5 + 5), 3.4);
    addPathPolyline(offsetPolyline(waterway.points, -(waterway.width * 0.5 + 5)), 3.4);

    const roads = this.prepareCleanOsmRoads(VOID_B_OSM.roads, { excludeBusway: true, minLength: 4.0 }).map((road) => ({
      name: road.name,
      type: road.type,
      width: road.width,
      median: road.median === true,
      points: road.points
    }));
    // Konektor prosedural yang tidak tersedia sebagai jalan OSM.
    roads.push(
      {
        name: 'Akses RSUD Cengkareng',
        width: 10,
        points: [[-1145, -446], [-1142, -486], [-1144.9, -526.5]]
      },
      {
        name: 'Akses Cengkareng Business City',
        width: 10,
        points: [[-1200, -448], [-1204, -505], [-1200, -560]]
      },
      {
        name: 'Akses Danau Rawa Buaya',
        width: 8,
        points: [[-1066.7, -389.2], [-1072, -393], [-1080, -400]]
      }
    );

    roads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, road.median, renderWidth >= 12.0 && !isToll);
    });

    // Jembatan otomatis pada setiap perpotongan jalan dengan Kanal Mookervaart.
    const crossings = [];
    roads.forEach((road) => {
      const bridgeWidth = this.scaleOsmRoadWidth(road);
      for (let i = 0; i < road.points.length - 1; i++) {
        for (let j = 0; j < waterway.points.length - 1; j++) {
          const hit = segmentIntersection(
            road.points[i], road.points[i + 1],
            waterway.points[j], waterway.points[j + 1]
          );
          if (!hit) continue;
          if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) continue;
          const angle = Math.atan2(
            road.points[i + 1][0] - road.points[i][0],
            road.points[i + 1][1] - road.points[i][1]
          );
          crossings.push({ x: hit[0], z: hit[1], angle, width: bridgeWidth });
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const daanRoad = VOID_B_OSM.roads.find((road) => road.name === 'Jalan Daan Mogot');
    if (daanRoad) {
      [1, -1].forEach((side) => {
        samplePolyline(daanRoad.points, 95, 14.6 * side).forEach((p) => {
          addLampPost(p.x, p.z, p.angle, side);
        });
      });
    }
    samplePolyline(offsetPolyline(waterway.points, waterway.width * 0.5 + 8), 130).forEach((p) => {
      addLampPost(p.x, p.z, p.angle, 1);
    });

    // Vegetasi tepian kanal dan koridor Daan Mogot, dirender sebagai instanced mesh.
    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    if (daanRoad) {
      samplePolyline(daanRoad.points, 68, 21).forEach((p, i) => {
        addTree(p.x, p.z, 0.85 + (i % 3) * 0.08);
      });
      samplePolyline(daanRoad.points, 68, -21).forEach((p, i) => {
        addTree(p.x, p.z, 0.82 + (i % 4) * 0.06);
      });
    }
    [1, -1].forEach((side) => {
      samplePolyline(offsetPolyline(waterway.points, (waterway.width * 0.5 + 12) * side), 52).forEach((p, i) => {
        addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
      });
    });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, true, false);
    mergeAndAdd(medianGeos, medianGrassMat, true, false);
    mergeAndAdd(waterGeos, waterMat, false, false);
    mergeAndAdd(wallGeos, canalWallMat, true, false);
    mergeAndAdd(bridgeGeos, bridgeMat, true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, false, false);
  }

  /**
   * Void C Tahap 2: jaringan jalan Meruya-Kembangan Selatan-Joglo-Kreo dari data OSM,
   * jalur inspeksi Kali Angke, PJU, vegetasi tepi jalan, serta akses ke Stasiun
   * Kembangan dan Bendungan Polor.
   *
   * Seluruh geometri digabung per material: 7 draw call, tanpa PointLight baru.
   * Footprint enam anchor Void C sudah dipotong dari dataset, bukan dari mesh kota.
   */
  buildVoidCMeruya() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const addPathPolyline = (points, width) => {
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        sidewalkGeos.push(
          makeBox(width, 0.3, len + 0.5, (x1 + x2) * 0.5, 0.15, (z1 + z2) * 0.5, angle)
        );
      }
    };

    const offsetPolyline = (points, offset) => points.map((p, i) => {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      const dx = next[0] - prev[0];
      const dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      return [p[0] + (-dz / len) * offset, p[1] + (dx / len) * offset];
    });

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    // Kali Angke sudah menjadi mesh sungai di buildWaterways; builder ini hanya
    // menambah jalur inspeksi, PJU bantaran, dan jembatan pada perpotongan jalan OSM.
    const kaliAngke = [[-970, 200], [-970, -30], [-950, -220], [-890, -420]];
    const kaliWidth = 21;
    [1, -1].forEach((side) => {
      addPathPolyline(offsetPolyline(kaliAngke, (kaliWidth * 0.5 + 5) * side), 3.4);
    });

    const roads = this.prepareCleanOsmRoads(VOID_C_OSM.roads, { excludeBusway: true, minLength: 4.0 }).map((road) => ({
      name: road.name,
      type: road.type,
      width: road.width,
      points: road.points
    }));
    // Konektor prosedural yang tidak ada di dataset OSM.
    roads.push(
      { name: 'Akses Stasiun Kembangan', width: 10, points: VOID_C_CONNECTOR_PATHS[0] },
      { name: 'Akses Bendungan Polor', width: 8, points: VOID_C_CONNECTOR_PATHS[1] }
    );

    roads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    // Jembatan otomatis pada setiap perpotongan jalan dengan Kali Angke.
    // Perpotongan di dekat Bendungan Polor dilewati karena dek bendungan sudah
    // berfungsi sebagai penyeberangan.
    const crossings = [];
    roads.forEach((road) => {
      const bridgeWidth = this.scaleOsmRoadWidth(road);
      for (let i = 0; i < road.points.length - 1; i++) {
        for (let j = 0; j < kaliAngke.length - 1; j++) {
          const hit = segmentIntersection(
            road.points[i], road.points[i + 1],
            kaliAngke[j], kaliAngke[j + 1]
          );
          if (!hit) continue;
          if (Math.abs(hit[1] - 168) < 18 && Math.abs(hit[0] + 970) < 16) continue;
          if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) continue;
          const angle = Math.atan2(
            road.points[i + 1][0] - road.points[i][0],
            road.points[i + 1][1] - road.points[i][1]
          );
          crossings.push({ x: hit[0], z: hit[1], angle, width: bridgeWidth });
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Meruya Ilir',
      'Jalan Meruya Selatan',
      'Jalan Joglo Raya',
      'Jalan Kembangan Barat',
      'Jalan Raya Kembangan Selatan'
    ];
    roads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 95, (rw * 0.5 + 1.4) * side).forEach((p) => {
          addLampPost(p.x, p.z, p.angle, side);
        });
      });
    });
    samplePolyline(offsetPolyline(kaliAngke, kaliWidth * 0.5 + 8), 130).forEach((p) => {
      addLampPost(p.x, p.z, p.angle, 1);
    });

    // Vegetasi tepi jalan utama dan bantaran Kali Angke, dirender sebagai instanced mesh.
    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    roads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 72, (rw * 0.5 + 6) * side).forEach((p, i) => {
          addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
        });
      });
    });
    [1, -1].forEach((side) => {
      samplePolyline(offsetPolyline(kaliAngke, (kaliWidth * 0.5 + 12) * side), 54).forEach((p, i) => {
        addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
      });
    });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, true, false);
    mergeAndAdd(bridgeGeos, bridgeMat, true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, false, false);
  }

  getVoidCRoadSegments() {
    if (!this.voidCRoadSegments) {
      const segments = [];
      const addSegments = (points, halfWidth) => {
        for (let i = 0; i < points.length - 1; i++) {
          segments.push({
            ax: points[i][0],
            az: points[i][1],
            bx: points[i + 1][0],
            bz: points[i + 1][1],
            halfWidth
          });
        }
      };
      VOID_C_OSM.roads.forEach((road) => addSegments(road.points, road.width * 0.5));
      VOID_C_CONNECTOR_PATHS.forEach((points) => addSegments(points, 5));
      this.voidCRoadSegments = segments;
    }
    return this.voidCRoadSegments;
  }

  isNearVoidCRoad(x, z, clearance = 12) {
    for (const s of this.getVoidCRoadSegments()) {
      const pad = clearance + s.halfWidth;
      if (
        x < Math.min(s.ax, s.bx) - pad || x > Math.max(s.ax, s.bx) + pad ||
        z < Math.min(s.az, s.bz) - pad || z > Math.max(s.az, s.bz) + pad
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < pad) return true;
    }
    return false;
  }

  /**
   * Jendela malam infill Void C/D/E: satu InstancedMesh per kawasan.
   *
   * Dua jendela tipis menyala di fasad lokal +/-X tiap rumah dan ruko,
   * dengan hash deterministik untuk mematikan sebagian massa agar sebaran
   * cahaya tidak seragam. Material terdaftar di nightMaterials, sehingga
   * siang/intensitas golden mengikuti preset waktu tanpa PointLight baru.
   */
  addInfillNightWindows(items, name) {
    const dummy = new THREE.Object3D();
    const windows = [];

    items.forEach((item) => {
      const hash = Math.abs(Math.sin(item.x * 7.31 + item.z * 3.97 + (item.rotY || 0)));
      if (hash < 0.22) return;

      const rotY = item.rotY || 0;
      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);
      const winW = Math.min(1.9, item.d * 0.22);
      const winH = Math.min(1.5, item.h * 0.18);
      const winY = Math.min(4.4, item.h * 0.45);
      const slots = hash > 0.55 ? [-0.22, 0.22] : [0];

      [-1, 1].forEach((side) => {
        slots.forEach((slotT) => {
          const ox = side * (item.w * 0.5 + 0.09);
          const oz = item.d * slotT;
          windows.push({
            x: item.x + ox * cos + oz * sin,
            y: winY,
            z: item.z - ox * sin + oz * cos,
            w: winW,
            h: winH,
            rotY
          });
        });
      });
    });

    if (windows.length === 0) return 0;

    const material = this.registerNightMaterial(
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55 }),
      { emissive: 0xffc46b, nightIntensity: 0.72 }
    );
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, windows.length);
    mesh.name = name;
    windows.forEach((win, idx) => {
      dummy.position.set(win.x, win.y, win.z);
      dummy.scale.set(0.18, win.h, win.w);
      dummy.rotation.set(0, win.rotY, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    this.proceduralGroup.add(mesh);
    return windows.length;
  }

  /**
   * Void C Tahap 3: Infill urban fabric Meruya-Kembangan Selatan-Joglo-Kreo.
   *
   * 1. Rumah kampung/perumahan 2-3 lantai beratap pelana di lima zona.
   * 2. Ruko mengikuti rantai jalan OSM (Meruya Ilir, Meruya Selatan, Joglo Raya,
   *    Ciledug Raya, Puri Kembangan, Bojong Raya, Basmol Raya).
   * 3. Gudang ringan di klaster Bojong/Kembangan Selatan.
   * 4. Seluruh massa menjadi 5 InstancedMesh plus jendela malam; 6 draw call tanpa PointLight.
   */
  buildVoidCInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    // Prisma atap pelana: ridge sejajar sumbu Z lokal, alas di y=0.
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const segments = [];
    const addSegment = (a, b, half, way) => {
      segments.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], half, way });
    };
    VOID_C_OSM.roads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        addSegment(road.points[i], road.points[i + 1], road.width * 0.5 + 3, road);
      }
    });
    VOID_C_CONNECTOR_PATHS.forEach((points) => {
      for (let i = 0; i < points.length - 1; i++) {
        addSegment(points[i], points[i + 1], 8, null);
      }
    });
    const kaliAngke = [[-970, 200], [-970, -30], [-950, -220], [-890, -420]];
    for (let i = 0; i < kaliAngke.length - 1; i++) {
      addSegment(kaliAngke[i], kaliAngke[i + 1], 10.5 + 8, null);
    }

    const landmarkExclusions = [
      { x: -1325, z: 133, halfX: 63, halfZ: 52 },  // #82 UMB
      { x: -1347, z: -63, halfX: 54, halfZ: 46 },  // #83 RSUD Kembangan
      { x: -1298, z: 36, halfX: 52, halfZ: 42 },   // #84 Pasar Meruya
      { x: -955, z: -437, halfX: 52, halfZ: 34 },  // #85 Stasiun Kembangan
      { x: -970, z: 168, halfX: 36, halfZ: 44 },   // #86 Bendungan Polor
      { x: -1199, z: 202, halfX: 50, halfZ: 41 }   // #87 Kampung Makan Joglo
    ];
    const existingExclusions = [
      // Zona infill Jakarta Barat yang sudah ada (jangan dobel).
      { x: -1195, z: -157.5, halfX: 85, halfZ: 42.5 },
      { x: -1010, z: -155, halfX: 70, halfZ: 35 },
      { x: -1030, z: 10, halfX: 90, halfZ: 50 },
      { x: -1005, z: 132.5, halfX: 95, halfZ: 47.5 },
      // Deret gudang Daan Mogot dan ruko Pos Pengumben.
      { x: -915, z: -465, halfX: 235, halfZ: 18 },
      { x: -915, z: -400, halfX: 235, halfZ: 18 },
      { x: -790, z: 195, halfX: 190, halfZ: 16 },
      { x: -790, z: 225, halfX: 190, halfZ: 16 },
      // Koridor rel KRL Kembangan.
      { x: -1155, z: -442, halfX: 295, halfZ: 9 }
    ];

    const distToSegmentSq = (px, pz, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const lenSq = dx * dx + dz * dz;
      let t = lenSq > 0 ? ((px - s.ax) * dx + (pz - s.az) * dz) / lenSq : 0;
      t = Math.max(0, Math.min(1, t));
      const cx = s.ax + dx * t;
      const cz = s.az + dz * t;
      return (px - cx) ** 2 + (pz - cz) ** 2;
    };

    const isBlocked = (x, z, radius, ignoreWays) => {
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        const dSq = distToSegmentSq(x, z, s);
        const own = ignoreWays && s.way && ignoreWays.has(s.way);
        const limit = own ? s.half + radius - 2 : s.half + radius + 2;
        if (dSq < limit * limit) return true;
      }
      for (let i = 0; i < landmarkExclusions.length; i++) {
        const ex = landmarkExclusions[i];
        if (Math.abs(x - ex.x) < ex.halfX + radius && Math.abs(z - ex.z) < ex.halfZ + radius) return true;
      }
      for (let i = 0; i < existingExclusions.length; i++) {
        const ex = existingExclusions[i];
        if (Math.abs(x - ex.x) < ex.halfX + radius && Math.abs(z - ex.z) < ex.halfZ + radius) return true;
      }
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xd6d3d1),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x1e293b)
    ];

    // OSM memecah koridor menjadi way pendek; sambung agar deret ruko tidak putus.
    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Meruya Ilir',
      'Jalan Meruya Selatan',
      'Jalan Meruya Utara',
      'Jalan Joglo Raya',
      'Jalan Ciledug Raya',
      'Jalan Puri Kembangan',
      'Jalan Raya Kembangan Selatan',
      'Jalan Bojong Raya',
      'Jalan Basmol Raya'
    ]);
    const shophouseWaysByName = new Map();
    VOID_C_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreWays) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0; // kedalaman dari jalan
          const d = 5.2 + hash * 1.5; // lebar fasad sepanjang jalan
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreWays) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, chain.ways));
    });

    // Gudang ringan Bojong/Kembangan Selatan, dilayani Jl. Bojong Raya.
    const warehouseZones = [
      { minX: -1360, maxX: -1180, minZ: -370, maxZ: -270, stepX: 20, stepZ: 20 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 15 + hash * 4;
          const d = 16 + (1 - hash) * 5;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 2;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 2;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // Meruya Barat: Raden Saleh Raya s.d. KH Ahmad Dahlan
      { minX: -1450, maxX: -1300, minZ: -240, maxZ: 120, stepX: 7.2, stepZ: 7.2 },
      // Kembangan Selatan / Bojong: utara koridor Daan Mogot
      { minX: -1360, maxX: -980, minZ: -500, maxZ: -280, stepX: 7.0, stepZ: 7.0 },
      // Meruya Selatan / Intercon
      { minX: -1300, maxX: -1020, minZ: -120, maxZ: 100, stepX: 7.2, stepZ: 7.2 },
      // Meruya Selatan / Jeruk Joglo
      { minX: -1200, maxX: -1000, minZ: 90, maxZ: 330, stepX: 7.0, stepZ: 7.0 },
      // Joglo Utara & Srengseng Barat
      { minX: -1350, maxX: -1000, minZ: 180, maxZ: 330, stepX: 7.0, stepZ: 7.0 },
      // Joglo Selatan: antara Joglo Raya dan Jl. H. Sa'aba
      { minX: -1320, maxX: -1000, minZ: 330, maxZ: 440, stepX: 7.0, stepZ: 7.0 },
      // Kreo / Ciledug: blok selatan Joglo Raya
      { minX: -1450, maxX: -1080, minZ: 440, maxZ: 580, stepX: 7.2, stepZ: 7.2 },
      // Larangan & Perbatasan Tangerang Selatan
      { minX: -1450, maxX: -1200, minZ: 250, maxZ: 450, stepX: 7.2, stepZ: 7.2 }
    ];

    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidc-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidc-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidc-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidc-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.35 }),
      warehouseRoofItems,
      'voidc-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidc-night-windows'
    );

    this.voidCInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      trees: 0,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Kit kanopi halte bersama: atap gable dangkal, ridge, fascia eave, dan
   * trim tepi peron. Geometri hanya masuk ke array gabungan pemanggil supaya
   * jumlah draw call tetap. Dipakai 11 builder transit Void C-M.
   */
  addHalteCanopy(concreteGeos, steelGeos, hx, hz, angle, platformTop = 0.7) {
    const pushBox = (target, w, h, d, lx, ly, lz, rotZ = 0) => {
      const geometry = new THREE.BoxGeometry(w, h, d);
      if (rotZ !== 0) geometry.rotateZ(rotZ);
      geometry.translate(lx, ly, lz);
      geometry.rotateY(angle);
      geometry.translate(hx, 0, hz);
      target.push(geometry);
    };

    // Dua panel miring bertemu ridge; siluet tidak lagi terbaca pelat datar.
    const roofTilt = 0.16;
    [-1, 1].forEach((side) => {
      pushBox(concreteGeos, 1.55, 0.1, 12.6, side * 0.74, 3.44, 0, side * -roofTilt);
      pushBox(steelGeos, 0.1, 0.24, 12.7, side * 1.48, 3.26, 0);
      pushBox(steelGeos, 0.1, 0.1, 11.8, side * 1.24, platformTop + 0.05, 0);
    });
    pushBox(steelGeos, 0.16, 0.12, 12.7, 0, 3.53, 0);
    [-1, 1].forEach((end) => {
      pushBox(steelGeos, 2.6, 0.1, 0.1, 0, platformTop + 0.05, end * 5.95);
    });
  }

  /**
   * Skala lebar jalan OSM terstandar lintas seluruh Void & Core agar jalan
   * kampung tidak memblokir blok permukiman dan sambungan antar-void mulus.
   */
  scaleOsmRoadWidth(roadOrWidth, fallbackType = null) {
    const rawWidth = typeof roadOrWidth === 'number' ? roadOrWidth : (roadOrWidth?.width || 8);
    const type = (typeof roadOrWidth === 'object' && roadOrWidth !== null) ? roadOrWidth.type : fallbackType;
    if (type === 'motorway' || type === 'motorway_link') return 16.0;
    if (type === 'trunk' || type === 'primary') return Math.min(18.0, Math.max(15.0, rawWidth));
    if (type === 'secondary') return 13.0;
    if (type === 'tertiary') return 7.5;
    if (type === 'residential' || type === 'living_street' || type === 'unclassified' || type === 'service') {
      return 5.5;
    }
    if (rawWidth >= 14) return Math.min(18.0, Math.max(15.0, rawWidth));
    if (rawWidth >= 10) return 13.0;
    if (rawWidth >= 7.5) return 7.5;
    return 5.5;
  }

  /**
   * Deduplikasi jalur kembar (barcode/jalur lambat/busway), buang fragmen mikro
   * (< 4 unit), dan pertahankan koridor bernama terpanjang terlebih dahulu.
   */
  prepareCleanOsmRoads(roads, options = {}) {
    const {
      excludeToll = false,
      excludeBusway = true,
      minLength = 4.0,
      dedupeDist = 14
    } = options;
    const isTollRoad = (r) =>
      r.type === 'motorway' ||
      r.type === 'motorway_link' ||
      (r.name && r.name.toLowerCase().includes('tol'));
    const normRoadName = (name) => {
      if (!name) return '';
      return name
        .toLowerCase()
        .replace(/\b(jenderal|letnan|letjen|mayor|mayjen|kolonel|k\.?\s*haji|kh|profesor|prof|doktor|dr|sh|ir)\b/g, '')
        .replace(/[^a-z0-9]/g, '');
    };
    const polyLen = (points) => {
      let total = 0;
      for (let i = 0; i < points.length - 1; i++) {
        total += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
      }
      return total;
    };
    const distSqToSeg = (px, pz, x1, z1, x2, z2) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const l2 = dx * dx + dz * dz;
      if (l2 === 0) return (px - x1) * (px - x1) + (pz - z1) * (pz - z1);
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / l2));
      const projX = x1 + t * dx;
      const projZ = z1 + t * dz;
      return (px - projX) * (px - projX) + (pz - projZ) * (pz - projZ);
    };
    const distToPoly = (px, pz, points) => {
      let minDistSq = Infinity;
      for (let i = 0; i < points.length - 1; i++) {
        const dSq = distSqToSeg(px, pz, points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]);
        if (dSq < minDistSq) minDistSq = dSq;
      }
      return Math.sqrt(minDistSq);
    };

    const candidates = roads
      .filter((road) => {
        if (!road.points || road.points.length < 2) return false;
        if (excludeBusway && road.type === 'busway') return false;
        if (excludeToll && isTollRoad(road)) return false;
        return polyLen(road.points) >= minLength;
      })
      .sort((a, b) => polyLen(b.points) - polyLen(a.points));

    const rendered = [];
    for (const road of candidates) {
      const kName = normRoadName(road.name);
      if (kName) {
        const midX = road.points.reduce((s, p) => s + p[0], 0) / road.points.length;
        const midZ = road.points.reduce((s, p) => s + p[1], 0) / road.points.length;
        const isDupe = rendered.some((other) => {
          if (normRoadName(other.name) !== kName) return false;
          return distToPoly(midX, midZ, other.points) < dedupeDist;
        });
        if (isDupe) continue;
      }
      rendered.push(road);
    }
    return rendered;
  }

  /**
   * Segmen jalan standar tanpa speedbump: puncak aspal 0.26 di atas trotoar
   * flush 0.22 sehingga persimpangan bersih tanpa garis putih memotong badan jalan.
   */
  appendCleanRoadSegment(roadGeos, sidewalkGeos, x1, z1, x2, z2, width, hasSidewalk = true, skipCheck = null) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) return false;
    const mx = (x1 + x2) * 0.5;
    const mz = (z1 + z2) * 0.5;
    if (skipCheck && skipCheck(mx, mz)) return false;
    const angle = Math.atan2(dx, dz);

    const makeBox = (w, h, d, x, y, z) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (angle !== 0) g.rotateY(angle);
      g.translate(x, y, z);
      return g;
    };

    roadGeos.push(makeBox(width, 0.26, len + 0.15, mx, 0.13, mz));
    if (hasSidewalk && sidewalkGeos) {
      const sw = width >= 14 ? 2.6 : 2.0;
      [-1, 1].forEach((dir) => {
        const px = Math.cos(angle) * (width * 0.5 + sw * 0.5) * dir;
        const pz = -Math.sin(angle) * (width * 0.5 + sw * 0.5) * dir;
        sidewalkGeos.push(makeBox(sw, 0.22, len, mx + px, 0.11, mz + pz));
      });
    }
    return true;
  }

  appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk = true, skipCheck = null) {
    for (let i = 0; i < points.length - 1; i++) {
      const [x1, z1] = points[i];
      const [x2, z2] = points[i + 1];
      this.appendCleanRoadSegment(roadGeos, sidewalkGeos, x1, z1, x2, z2, width, hasSidewalk, skipCheck);
    }
  }

  renderCleanSeamConnectors(connectors, roadGeos, sidewalkGeos, skipCheck = null) {
    const placed = [];
    for (const connector of connectors) {
      const mx = (connector.from[0] + connector.to[0]) * 0.5;
      const mz = (connector.from[1] + connector.to[1]) * 0.5;
      if (placed.some((p) => Math.hypot(p.x - mx, p.z - mz) < 10)) continue;
      placed.push({ x: mx, z: mz });
      const sw = this.scaleOsmRoadWidth(connector.width);
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, [connector.from, connector.to], sw, sw >= 12.0, skipCheck);
    }
  }

  /**
   * Dek jembatan bersama: slab sempit, pita aspal, fascia girder, curb, dan
   * railing. Geometri hanya masuk ke array gabungan pemanggil supaya jumlah
   * draw call tetap. Dipakai 12 builder jalan OSM Void B-M.
   */
  addBridgeDeck(bridgeGeos, roadGeos, bridge) {
    const deckWidth = bridge.width + 6;
    const deckLength = Math.max(24, (bridge.waterWidth || 0) + 12);
    const push = (target, w, h, d, lx, ly, lz) => {
      const geometry = new THREE.BoxGeometry(w, h, d);
      if (bridge.angle !== 0) geometry.rotateY(bridge.angle);
      geometry.translate(lx, ly, lz);
      target.push(geometry);
    };
    push(bridgeGeos, deckWidth, 0.42, deckLength, bridge.x, 0.49, bridge.z);
    push(roadGeos, deckWidth - 4.8, 0.08, deckLength + 0.4, bridge.x, 0.74, bridge.z);
    [-1, 1].forEach((dir) => {
      const px = Math.cos(bridge.angle) * (deckWidth * 0.5 - 0.18) * dir;
      const pz = -Math.sin(bridge.angle) * (deckWidth * 0.5 - 0.18) * dir;
      push(bridgeGeos, 0.36, 0.6, deckLength, bridge.x + px, 0.42, bridge.z + pz);
      push(bridgeGeos, 0.3, 0.24, deckLength, bridge.x + px, 0.82, bridge.z + pz);
      push(bridgeGeos, 0.14, 0.8, deckLength, bridge.x + px, 1.34, bridge.z + pz);
      push(bridgeGeos, 0.22, 0.1, deckLength, bridge.x + px, 1.79, bridge.z + pz);
    });
  }

  /**
   * Void C Tahap 4: transit kawasan Meruya-Kembangan.
   *
   * 1. Park and Ride Kembangan di forecourt utara Stasiun Kembangan:
   *    plaza beton, 12 slot parkir, dua shelter, totem, dan enam pohon.
   * 2. Empat feeder halte di koridor OSM: Meruya Ilir, Joglo Raya,
   *    Ciledug Raya, dan Puri Kembangan. Posisi dan rotasi halte
   *    diturunkan dari segmen jalan terdekat, bukan koordinat hardcode.
   * 3. Tiga mesh gabungan (beton, baja, papan) plus dua InstancedMesh
   *    pohon = 5 draw call, tanpa PointLight dan material malam baru.
   */
  buildVoidCTransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE KEMBANGAN
    // Plaza di utara akses stasiun (z -407..-387), tepat di seberang
    // tangga JPO. Deret niaga Daan Mogot di sisi timur sudah dimasker
    // oleh koridor akses sehingga lahan ini kosong.
    // =========================================================================
    const prCenterX = -960;
    const prCenterZ = -397;
    makeBox(84, 0.35, 20, prCenterX, 0.175, prCenterZ);

    // 12 slot parkir di sisi utara plaza, dua garis tepi membujur.
    const bayCount = 12;
    const bayWidth = 2.5;
    const bayStartX = -998;
    const bayCenterZ = -402.8;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, bayStartX + (bayCount * bayWidth) / 2, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, bayStartX + (bayCount * bayWidth) / 2, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    // Dua shelter penumpang di sisi selatan plaza.
    [-953, -926].forEach((sx) => {
      const sz = -392.8;
      const halfW = 6;
      const halfD = 1.6;
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, concreteGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(
            0.25, 2.85, 0.25,
            sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5),
            0, steelGeos
          );
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    // Totem park-and-ride di pintu masuk timur plaza.
    const totemX = -919.4;
    const totemZ = -403;
    makeBox(0.3, 3.4, 0.3, totemX, 2.05, totemZ, 0, steelGeos);
    makeBox(0.26, 1.7, 5.2, totemX, 3.6, totemZ, 0, signGeos);

    // Enam pohon peneduh di tepi selatan plaza.
    [-998, -982, -966, -950, -934, -918].forEach((tx, idx) => {
      treePositions.push({ x: tx, z: -385.6, scale: 0.88 + (idx % 3) * 0.07 });
    });

    // =========================================================================
    // 2. EMPAT FEEDER HALTE DI KORIDOR OSM
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte Meruya Ilir', shortName: 'Meruya Ilir', road: 'Jalan Meruya Ilir', near: [-1124, 39], side: 1 },
      { name: 'Halte Joglo Raya', shortName: 'Joglo Raya', road: 'Jalan Joglo Raya', near: [-1253, 354], side: -1 },
      { name: 'Halte Ciledug Raya', shortName: 'Ciledug Raya', road: 'Jalan Ciledug Raya', near: [-1257, 538], side: 1 },
      { name: 'Halte Puri Kembangan', shortName: 'Puri Kembangan', road: 'Jalan Puri Kembangan', near: [-1046, -220], side: -1 }
    ];

    const findRoadPoint = (roadName, near) => {
      let best = null;
      VOID_C_OSM.roads.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      // Peron masuk bahu jalan; fasad ruko mulai pada half + 2,2 sehingga
      // kanopi tetap 1 m di depan bangunan tanpa menembus dinding.
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      // Peron 12 m x 2,6 m sejajar jalan, kanopi gable di empat kolom.
      makeBox(2.6, 0.5, 12, hx, 0.25, hz, road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * Math.cos(road.angle) + lz * Math.sin(road.angle);
          const pz = hz - lx * Math.sin(road.angle) + lz * Math.cos(road.angle);
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle, 0.5);

      // Bangku beton dan papan rute di ujung peron.
      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.725, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * Math.sin(road.angle);
      const postZ = hz + 4.8 * Math.cos(road.angle);
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      // Anchor label DOM mengambang 3,1 unit di atas kanopi (puncak y 3,61).
      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidc-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidc-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidc-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voidc-transit-tree-trunks';
      foliageMesh.name = 'voidc-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidCTransitLabels = [
      {
        name: 'Park and Ride Kembangan',
        shortName: 'P&R Kembangan',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidCTransitStats = {
      parkAndRide: 'Park and Ride Kembangan',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      drawCalls: 5
    };
  }

  /**
   * Void D Tahap 2: jaringan jalan, tata air, dan infrastruktur pesisir
   * Kamal Muara-PIK-Kapuk-Teluk Gong-Muara Baru dari dataset OSM.
   *
   * 1. 201 ruas jalan terkurasi dengan trotoar untuk jalan >= 10 unit.
   * 2. 31 waterway dan 19 poligon air berwarna sama dengan laut PIK Tahap 1.
   * 3. Jembatan otomatis pada setiap perpotongan jalan-air.
   * 4. PJU memakai pjuBulbMat bersama dan pohon peneduh instanced.
   * 5. Delapan mesh gabungan, tanpa PointLight dan material malam baru.
   */
  buildVoidDPenjaringan() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    // Tapak enam anchor menutupi jalan di bawahnya, jadi geometri jalan tetap
    // utuh; hanya lampu, pohon, dan jembatan yang dihindarkan agar tidak
    // menembus slab tapak.
    const anchorSites = [
      [-1165, -1055, -1335, -1245],
      [-1192, -1068, -1455, -1343],
      [-1037, -913, -1287, -1183],
      [-1277, -1183, -1252, -1178],
      [-630, -526, -852, -778],
      [-498, -362, -1303, -1207]
    ];
    const insideAnchorSite = (x, z) => anchorSites.some(
      ([x1, x2, z1, z2]) => x >= x1 && x <= x2 && z >= z1 && z <= z2
    );

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_D_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    VOID_D_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    VOID_D_OSM.waterPolygons.forEach((polygon) => {
      if (polygon.points.length < 3) return;
      const shape = new THREE.Shape();
      shape.moveTo(polygon.points[0][0], -polygon.points[0][1]);
      for (let i = 1; i < polygon.points.length; i++) {
        shape.lineTo(polygon.points[i][0], -polygon.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterGeos.push(geometry);
    });

    const crossings = [];
    renderedRoads.forEach((road) => {
      const bridgeWidth = this.scaleOsmRoadWidth(road);
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_D_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (!hit) continue;
            if (insideAnchorSite(hit[0], hit[1])) continue;
            if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) continue;
            crossings.push({
              x: hit[0],
              z: hit[1],
              angle: Math.atan2(
                road.points[i + 1][0] - road.points[i][0],
                road.points[i + 1][1] - road.points[i][1]
              ),
              width: bridgeWidth
            });
          }
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Pantai Indah Kapuk',
      'Jalan Pantai Indah Selatan 1',
      'Jalan Kapuk Raya',
      'Jalan Teluk Gong Raya',
      'Jalan Marina Indah'
    ];
    let lampCount = 0;
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 95, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 72, (rw * 0.5 + 6) * side).forEach((p, i) => {
          addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
        });
      });
    });
    VOID_D_OSM.waterways
      .filter((waterway) => waterway.name === 'Cengkareng Drain' || waterway.name === 'Angke')
      .forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 54, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidd-tree-trunks';
      foliageMesh.name = 'voidd-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidd-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidd-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidd-water', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidd-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidd-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidd-pju-bulbs', false, false);

    this.voidDOsmStats = {
      roads: VOID_D_OSM.roads.length,
      roadPoints: VOID_D_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_D_OSM.waterways.length,
      waterPolygons: VOID_D_OSM.waterPolygons.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      drawCalls: 8
    };
  }

  getVoidDRoadSegments() {
    if (!this.voidDRoadSegments) {
      const segments = [];
      VOID_D_OSM.roads.forEach((road) => {
        for (let i = 0; i < road.points.length - 1; i++) {
          segments.push({
            ax: road.points[i][0],
            az: road.points[i][1],
            bx: road.points[i + 1][0],
            bz: road.points[i + 1][1],
            halfWidth: road.width * 0.5,
            way: road
          });
        }
      });
      this.voidDRoadSegments = segments;
    }
    return this.voidDRoadSegments;
  }

  isNearVoidDRoad(x, z, clearance = 12) {
    for (const s of this.getVoidDRoadSegments()) {
      const pad = clearance + s.halfWidth;
      if (
        x < Math.min(s.ax, s.bx) - pad || x > Math.max(s.ax, s.bx) + pad ||
        z < Math.min(s.az, s.bz) - pad || z > Math.max(s.az, s.bz) + pad
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < pad) return true;
    }
    return false;
  }

  /**
   * Void E Tahap 2: Jaringan jalan, tata air & infrastruktur Cilincing–Marunda.
   *
   * 1. 148 ruas jalan OSM, trotoar pada jalan selebar >= 10, dan waterway
   *    Kanal Banjir Timur-Cakung-Blencong-Tiram-Rawa Malang.
   * 2. Jembatan otomatis pada setiap perpotongan jalan-waterway, kecuali di
   *    dalam tapak anchor.
   * 3. Konektor "Akses Rusunawa Nagrak" ke Jalan Komplek Militer karena tapak
   *    Nagrak berada 79,8 unit dari jalan OSM terdekat.
   * 4. PJU memakai pjuBulbMat bersama dan pohon peneduh instanced.
   * 5. Delapan mesh gabungan, tanpa PointLight dan material malam baru.
   */
  buildVoidECilincing() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    // Material kanal bersama dengan KBT prosedural agar air menyatu di kepala
    // badan air OSM (2.088,6; -478,4) tanpa garis warna siang maupun malam.
    const waterMat = createCanalWaterMaterial();
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    // Tapak enam anchor menutupi jalan di bawahnya, jadi geometri jalan tetap
    // utuh; hanya lampu, pohon, dan jembatan yang dihindarkan agar tidak
    // menembus slab tapak.
    const anchorSites = [
      [1912, 2058, -1474, -1356],
      [1837, 1903, -1464, -1412],
      [1652, 1788, -1177, -1073],
      [1713, 1817, -1036, -954],
      [1486, 1634, -774, -666],
      [1818, 1952, -749, -651]
    ];
    const insideAnchorSite = (x, z) => anchorSites.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_E_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    // Akses Rusunawa Nagrak ke Jalan Komplek Militer: tapak berada 79,8 unit
    // dari jalan OSM terdekat, jadi konektor ini memotong jarak ke ~58 unit.
    const nagrakAccess = [[1813, -1028], [1827.7, -1044.4]];
    addRoadPolyline(nagrakAccess, 7.5, false);

    VOID_E_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    const crossings = [];
    renderedRoads.forEach((road) => {
      const bridgeWidth = this.scaleOsmRoadWidth(road);
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_E_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (!hit) continue;
            if (insideAnchorSite(hit[0], hit[1])) continue;
            if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) continue;
            crossings.push({
              x: hit[0],
              z: hit[1],
              angle: Math.atan2(
                road.points[i + 1][0] - road.points[i][0],
                road.points[i + 1][1] - road.points[i][1]
              ),
              width: bridgeWidth,
              waterWidth: waterway.width
            });
          }
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Raya Cilincing',
      'Jalan Cakung Cilincing Timur',
      'Jalan Cakung Cilincing Barat',
      'Jalan Raya Cilincing Koja',
      'Jalan Rusun Marunda',
      'Jalan Rorotan XI',
      'Jalan Komplek Militer'
    ];
    let lampCount = 0;
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 95, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });
    samplePolyline(nagrakAccess, 12, 0).forEach((p) => {
      if (insideAnchorSite(p.x, p.z)) return;
      addLampPost(p.x, p.z, p.angle, 1);
      lampCount++;
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 72, (rw * 0.5 + 6) * side).forEach((p, i) => {
          addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
        });
      });
    });
    VOID_E_OSM.waterways
      .filter((waterway) => waterway.name === 'Kanal Banjir Timur' || waterway.name === 'Cakung')
      .forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 54, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voide-tree-trunks';
      foliageMesh.name = 'voide-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voide-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voide-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voide-water', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voide-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voide-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voide-pju-bulbs', false, false);

    this.voidEOsmStats = {
      roads: VOID_E_OSM.roads.length,
      roadPoints: VOID_E_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_E_OSM.waterways.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: 1,
      drawCalls: 8
    };
  }

  /**
   * Void F Tahap 2: jaringan jalan dan tata air Cakung-Klender-Duren Sawit-Pulo Gebang.
   *
   * Jalan dan kali berasal dari dataset OSM terkurasi; Kanal Banjir Timur tetap
   * prosedural dan dilintasi jembatan otomatis. Delapan draw call: merged road,
   * sidewalk, water, bridge, PJU pole, PJU bulb, plus dua InstancedMesh pohon.
   */
  buildVoidFCakung() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
      // FrontSide, bukan DoubleSide: air berupa box tipis di atas tanah dan
      // DoubleSide + transparent membuat three.js merender dua pass per mesh.
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    // Tapak enam anchor menutupi jalan di bawahnya, jadi geometri jalan tetap
    // utuh; hanya lampu, pohon, dan jembatan yang dihindarkan agar tidak
    // menembus slab tapak.
    const insideAnchorSite = (x, z) => this.isInsideVoidFAnchorSite(x, z);

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_F_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    VOID_F_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    // Kanal Banjir Timur digambar prosedural; dek jembatan dihitung dari
    // perpotongan jalan OSM dengan centerline kanal.
    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_F_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
        for (let j = 0; j < VOID_F_KBT_CORRIDOR.length - 1; j++) {
          const hit = segmentIntersection(
            road.points[i], road.points[i + 1],
            VOID_F_KBT_CORRIDOR[j], VOID_F_KBT_CORRIDOR[j + 1]
          );
          if (hit) addCrossing(hit, road, i, 26);
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Dokter KRT Radjiman Widyodiningrat',
      'Jalan Pangeran Komarudin',
      'Jalan Bekasi Raya',
      'Jalan Kolonel Soegiono',
      'Jalan Pulokambing Raya',
      'Jalan Jenderal Polisi RS. Soekanto'
    ];
    let lampCount = 0;
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 120, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          if (distanceToCikarangRail(p.x, p.z) < 12) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (distanceToCikarangRail(x, z) < 12) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    ['Jalan Dokter KRT Radjiman Widyodiningrat', 'Jalan Pangeran Komarudin'].forEach((name) => {
      renderedRoads.filter((road) => road.name === name).forEach((road) => {
        const rw = this.scaleOsmRoadWidth(road);
        [1, -1].forEach((side) => {
          samplePolyline(road.points, 76, (rw * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
          });
        });
      });
    });
    VOID_F_OSM.waterways
      .filter((waterway) => waterway.name === 'Buaran' || waterway.name === 'Sunter')
      .forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidf-tree-trunks';
      foliageMesh.name = 'voidf-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidf-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidf-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidf-water', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidf-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidf-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidf-pju-bulbs', false, false);

    this.voidFOsmStats = {
      roads: VOID_F_OSM.roads.length,
      roadPoints: VOID_F_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_F_OSM.waterways.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: 0,
      drawCalls: 8
    };
  }

  /**
   * Void K Tahap 2 — jaringan jalan, tata air, dan infrastruktur
   * Cakung–Penggilingan–Ujung Menteng–Pulo Gebang.
   *
   * 1. Jalan OSM pada koridor L antara Void E dan Void F, trotoar, dan jembatan.
   * 2. Kali Cakung–Rawa Malang plus kolam/situ sebagai polygon.
   * 3. PJU dan pohon pada koridor utama; lampu masuk pool PJU gabungan.
   * Total: sembilan draw call, tanpa PointLight baru.
   */
  buildVoidK() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    // Tapak anchor menutupi jalan di bawahnya; hanya lampu, pohon, dan
    // jembatan yang dihindarkan agar tidak menembus slab tapak.
    const insideAnchorSite = (x, z) => this.isInsideVoidKAnchorSite(x, z);

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_K_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    const seamRoadConnectors = [
      ...collectRoadSeamConnectors(VOID_E_OSM.roads, VOID_K_OSM.roads, SEAM_EK, SEAM_ROAD_STITCH_MAX),
      ...collectRoadSeamConnectors(VOID_K_OSM.roads, VOID_F_OSM.roads, SEAM_KF_HORIZONTAL, SEAM_ROAD_STITCH_MAX),
      ...collectRoadSeamConnectors(VOID_F_OSM.roads, VOID_K_OSM.roads, SEAM_KF_VERTICAL, SEAM_ROAD_STITCH_MAX)
    ].filter((connector) => !insideAnchorSite(connector.from[0], connector.from[1]));
    this.renderCleanSeamConnectors(seamRoadConnectors, roadGeos, sidewalkGeos);

    VOID_K_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    const seamWaterConnectors = [
      ...collectSeamConnectors(VOID_K_OSM.waterways, VOID_E_OSM.waterways, SEAM_EK, SEAM_WATER_STITCH_MAX),
      ...collectSeamConnectors(VOID_K_OSM.waterways, VOID_F_OSM.waterways, SEAM_KF_HORIZONTAL, SEAM_WATER_STITCH_MAX),
      ...collectSeamConnectors(VOID_F_OSM.waterways, VOID_K_OSM.waterways, SEAM_KF_VERTICAL, SEAM_WATER_STITCH_MAX)
    ];
    seamWaterConnectors.forEach((connector) => {
      const [x1, z1] = connector.from;
      const [x2, z2] = connector.to;
      const length = Math.hypot(x2 - x1, z2 - z1);
      waterGeos.push(
        makeBox(connector.width, 0.08, length + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
      );
    });

    VOID_K_OSM.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_K_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Bekasi Raya',
      'Jalan I Gusti Ngurah Rai',
      'Jalan Sultan Agung',
      'Jalan Cakung Cilincing Barat',
      'Jalan Tipar Cakung'
    ];
    let lampCount = 0;
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 120, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          if (distanceToCikarangRail(p.x, p.z) < 12) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (distanceToCikarangRail(x, z) < 12) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    ['Jalan Bekasi Raya', 'Jalan Sultan Agung', 'Jalan I Gusti Ngurah Rai'].forEach((name) => {
      renderedRoads.filter((road) => road.name === name).forEach((road) => {
        const rw = this.scaleOsmRoadWidth(road);
        [1, -1].forEach((side) => {
          samplePolyline(road.points, 76, (rw * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
          });
        });
      });
    });
    VOID_K_OSM.waterways
      .filter((waterway) => waterway.name === 'Cakung' || waterway.name === 'Rawa Malang')
      .forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidk-tree-trunks';
      foliageMesh.name = 'voidk-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidk-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidk-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidk-waterways', false, false);
    mergeAndAdd(waterBodyGeos, waterMat, 'voidk-water-bodies', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidk-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidk-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidk-pju-bulbs', false, false);

    this.voidKOsmStats = {
      roads: VOID_K_OSM.roads.length,
      roadPoints: VOID_K_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_K_OSM.waterways.length,
      waterPoints: VOID_K_OSM.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterBodies: VOID_K_OSM.waterBodies.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: 0,
      seamRoads: seamRoadConnectors.length,
      seamWaterways: seamWaterConnectors.length,
      drawCalls: 9
    };
  }

  /**
   * Void L Tahap 2 — jaringan jalan, air, dan infrastruktur Cipinang Melayu–
   * Pondok Kelapa–Kalimalang dari snapshot OSM.
   *
   * 1. Seluruh way arteri bernama dan 100 koridor permukiman terpanjang.
   * 2. Kali Buaran, Kali Sunter, Kali Malang, dan saluran sekunder.
   * 3. Jembatan otomatis pada perpotongan jalan–air, PJU merged, dan pohon.
   * 4. Jahitan F–L di z=560 memakai helper seam yang sama seperti S1–S3.
   */
  buildVoidL() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const insideAnchorSite = (x, z) => this.isInsideVoidLAnchorSite(x, z);

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_L_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    const seamRoadConnectors = collectRoadSeamConnectors(VOID_F_OSM.roads, VOID_L_OSM.roads, SEAM_FL, SEAM_ROAD_STITCH_MAX)
      .filter((connector) => !insideAnchorSite(connector.from[0], connector.from[1]));
    this.renderCleanSeamConnectors(seamRoadConnectors, roadGeos, sidewalkGeos);

    VOID_L_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    const seamWaterConnectors = collectSeamConnectors(VOID_F_OSM.waterways, VOID_L_OSM.waterways, SEAM_FL, SEAM_WATER_STITCH_MAX);
    seamWaterConnectors.forEach((connector) => {
      const [x1, z1] = connector.from;
      const [x2, z2] = connector.to;
      const length = Math.hypot(x2 - x1, z2 - z1);
      waterGeos.push(
        makeBox(connector.width, 0.08, length + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
      );
    });

    VOID_L_OSM.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_L_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    // OSM memecah way di tepi jembatan, sehingga banyak ruas berhenti di bank.
    // Sambungkan pasangan ujung yang berhadapan melintasi air dan beri dek jembatan.
    const waterSegments = [];
    VOID_L_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          width: waterway.width
        });
      }
    });

    const nearestWater = (x, z) => {
      let best = Infinity;
      let hit = null;
      for (let idx = 0; idx < waterSegments.length; idx++) {
        const seg = waterSegments[idx];
        const dx = seg.bx - seg.ax;
        const dz = seg.bz - seg.az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - seg.ax) * dx + (z - seg.az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const px = seg.ax + dx * t;
        const pz = seg.az + dz * t;
        const dist = Math.hypot(x - px, z - pz);
        if (dist < best) {
          best = dist;
          hit = { x: px, z: pz, width: seg.width, idx };
        }
      }
      return { best, hit };
    };

    const bankEndpoints = [];
    renderedRoads.forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [road.points[0], road.points[road.points.length - 1]].forEach((point) => {
        const near = nearestWater(point[0], point[1]);
        if (!near.hit || near.best > near.hit.width * 0.5 + 3) return;
        bankEndpoints.push({ x: point[0], z: point[1], width: rw, waterIdx: near.hit.idx });
      });
    });

    const bankCandidates = [];
    for (let i = 0; i < bankEndpoints.length; i++) {
      for (let j = i + 1; j < bankEndpoints.length; j++) {
        const a = bankEndpoints[i];
        const b = bankEndpoints[j];
        const gap = Math.hypot(b.x - a.x, b.z - a.z);
        if (gap < 3 || gap > 26) continue;
        if (Math.abs(a.waterIdx - b.waterIdx) > 1) continue;
        const midX = (a.x + b.x) * 0.5;
        const midZ = (a.z + b.z) * 0.5;
        if (insideAnchorSite(midX, midZ)) continue;
        let crossing = null;
        let crossingIdx = -1;
        for (let k = 0; k < waterSegments.length; k++) {
          const seg = waterSegments[k];
          const hit = segmentIntersection([a.x, a.z], [b.x, b.z], [seg.ax, seg.az], [seg.bx, seg.bz]);
          if (hit) {
            crossing = { x: hit[0], z: hit[1], width: seg.width };
            crossingIdx = k;
            break;
          }
        }
        if (!crossing) continue;
        if (crossingIdx !== a.waterIdx && crossingIdx !== b.waterIdx) continue;
        bankCandidates.push({ a, b, gap, crossing });
      }
    }
    bankCandidates.sort((p, q) => p.gap - q.gap);

    const usedBank = new Set();
    let bridgeConnectors = 0;
    for (const candidate of bankCandidates) {
      const { a, b, crossing } = candidate;
      const keyA = `${a.x.toFixed(1)}:${a.z.toFixed(1)}`;
      const keyB = `${b.x.toFixed(1)}:${b.z.toFixed(1)}`;
      if (usedBank.has(keyA) || usedBank.has(keyB)) continue;
      usedBank.add(keyA);
      usedBank.add(keyB);
      const width = this.scaleOsmRoadWidth(Math.max(6, Math.min(a.width, b.width)));
      addRoadPolyline([[a.x, a.z], [b.x, b.z]], width, width >= 12.0);
      if (!crossings.some((c) => Math.hypot(c.x - crossing.x, c.z - crossing.z) < 12)) {
        crossings.push({
          x: crossing.x,
          z: crossing.z,
          angle: Math.atan2(b.x - a.x, b.z - a.z),
          width,
          waterWidth: crossing.width
        });
      }
      bridgeConnectors++;
    }

    const snapBridgeEndpoint = (point) => {
      let snapped = point;
      let bestDistance = 6;
      renderedRoads.forEach((road) => {
        [road.points[0], road.points[road.points.length - 1]].forEach((endpoint) => {
          const distance = Math.hypot(endpoint[0] - point[0], endpoint[1] - point[1]);
          if (distance < bestDistance) {
            bestDistance = distance;
            snapped = endpoint;
          }
        });
      });
      return snapped;
    };

    VOID_L_OSM.bridges.forEach((bridge) => {
      const start = snapBridgeEndpoint(bridge.points[0]);
      const end = snapBridgeEndpoint(bridge.points[bridge.points.length - 1]);
      const path = [start, ...bridge.points.slice(1, -1), end].filter((point, index, all) => (
        index === 0 || point[0] !== all[index - 1][0] || point[1] !== all[index - 1][1]
      ));
      const bw = this.scaleOsmRoadWidth(bridge);
      addRoadPolyline(path, bw, bw >= 12.0);
      const midX = (start[0] + end[0]) * 0.5;
      const midZ = (start[1] + end[1]) * 0.5;
      if (crossings.some((c) => Math.hypot(c.x - midX, c.z - midZ) < 12)) return;
      crossings.push({
        x: midX,
        z: midZ,
        angle: Math.atan2(end[0] - start[0], end[1] - start[1]),
        width: bw,
        waterWidth: bridge.waterWidth
      });
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Laksamana Malahayati',
      'Jalan Raya Kalimalang',
      'Jalan Jati Utama Raya',
      'Jalan Jati Waringin',
      'Jalan Inspeksi Tarum Barat'
    ];
    let lampCount = 0;
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 120, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };

    ['Jalan Laksamana Malahayati', 'Jalan Raya Kalimalang', 'Jalan Jati Utama Raya'].forEach((name) => {
      renderedRoads.filter((road) => road.name === name).forEach((road) => {
        const rw = this.scaleOsmRoadWidth(road);
        [1, -1].forEach((side) => {
          samplePolyline(road.points, 76, (rw * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
          });
        });
      });
    });
    VOID_L_OSM.waterways
      .filter((waterway) => waterway.name === 'Buaran' || waterway.name === 'Kali Malang' || waterway.name === 'Kali Sunter')
      .forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidl-tree-trunks';
      foliageMesh.name = 'voidl-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidl-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidl-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidl-waterways', false, false);
    mergeAndAdd(waterBodyGeos, waterMat, 'voidl-water-bodies', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidl-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidl-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidl-pju-bulbs', false, false);

    this.voidLOsmStats = {
      roads: VOID_L_OSM.roads.length,
      roadPoints: VOID_L_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_L_OSM.waterways.length,
      waterPoints: VOID_L_OSM.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterBodies: VOID_L_OSM.waterBodies.length,
      bridges: crossings.length,
      curatedBridges: VOID_L_OSM.bridges.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: bridgeConnectors,
      seamRoads: seamRoadConnectors.length,
      seamWaterways: seamWaterConnectors.length,
      drawCalls: 9
    };
  }

  /**
   * Void M Tahap 2 — jaringan jalan, tata air & infrastruktur Jatiwaringin–
   * Pondok Gede.
   *
   * Dataset OSM dikurasi pada klip x 960-1800 / z 960-1375. Seam utara
   * (z=960) menjahit jalan dan air Void L; seam selatan (z=1375) hanya
   * menjahit Jalan Hankam Raya ke Void G karena klip G berhenti di x=1450.
   * Terminal Pinang Ranti berada di barat klip sehingga dilayani konektor
   * akses khusus. Sembilan draw call, tanpa PointLight baru.
   */
  buildVoidM() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const insideAnchorSite = (x, z) => this.isInsideVoidMAnchorSite(x, z);

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_M_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    addRoadPolyline(VOID_M_TERMINAL_LINK, 13.0, true);

    const seamRoadConnectors = collectRoadSeamConnectors(VOID_L_OSM.roads, VOID_M_OSM.roads, SEAM_LM, SEAM_ROAD_STITCH_MAX)
      .filter((connector) => !insideAnchorSite(connector.from[0], connector.from[1]));
    this.renderCleanSeamConnectors(seamRoadConnectors, roadGeos, sidewalkGeos);

    const seamMgRoadConnectors = collectRoadSeamConnectors(VOID_M_OSM.roads, VOID_G_OSM.roads, SEAM_MG, SEAM_ROAD_STITCH_MAX)
      .filter((connector) => !insideAnchorSite(connector.from[0], connector.from[1]));
    this.renderCleanSeamConnectors(seamMgRoadConnectors, roadGeos, sidewalkGeos);

    VOID_M_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    const seamWaterConnectors = collectSeamConnectors(VOID_L_OSM.waterways, VOID_M_OSM.waterways, SEAM_LM, SEAM_WATER_STITCH_MAX);
    seamWaterConnectors.forEach((connector) => {
      const [x1, z1] = connector.from;
      const [x2, z2] = connector.to;
      const length = Math.hypot(x2 - x1, z2 - z1);
      waterGeos.push(
        makeBox(connector.width, 0.08, length + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
      );
    });

    const seamMgWaterConnectors = collectSeamConnectors(VOID_M_OSM.waterways, VOID_G_OSM.waterways, SEAM_MG, SEAM_WATER_STITCH_MAX);
    seamMgWaterConnectors.forEach((connector) => {
      const [x1, z1] = connector.from;
      const [x2, z2] = connector.to;
      const length = Math.hypot(x2 - x1, z2 - z1);
      waterGeos.push(
        makeBox(connector.width, 0.08, length + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
      );
    });

    VOID_M_OSM.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_M_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    const waterSegments = [];
    VOID_M_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          width: waterway.width
        });
      }
    });

    const nearestWater = (x, z) => {
      let best = Infinity;
      let hit = null;
      for (let idx = 0; idx < waterSegments.length; idx++) {
        const seg = waterSegments[idx];
        const dx = seg.bx - seg.ax;
        const dz = seg.bz - seg.az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - seg.ax) * dx + (z - seg.az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const px = seg.ax + dx * t;
        const pz = seg.az + dz * t;
        const dist = Math.hypot(x - px, z - pz);
        if (dist < best) {
          best = dist;
          hit = { x: px, z: pz, width: seg.width, idx };
        }
      }
      return { best, hit };
    };

    const bankEndpoints = [];
    renderedRoads.forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [road.points[0], road.points[road.points.length - 1]].forEach((point) => {
        const near = nearestWater(point[0], point[1]);
        if (!near.hit || near.best > near.hit.width * 0.5 + 3) return;
        bankEndpoints.push({ x: point[0], z: point[1], width: rw, waterIdx: near.hit.idx });
      });
    });

    const bankCandidates = [];
    for (let i = 0; i < bankEndpoints.length; i++) {
      for (let j = i + 1; j < bankEndpoints.length; j++) {
        const a = bankEndpoints[i];
        const b = bankEndpoints[j];
        const gap = Math.hypot(b.x - a.x, b.z - a.z);
        if (gap < 3 || gap > 26) continue;
        if (Math.abs(a.waterIdx - b.waterIdx) > 1) continue;
        const midX = (a.x + b.x) * 0.5;
        const midZ = (a.z + b.z) * 0.5;
        if (insideAnchorSite(midX, midZ)) continue;
        let crossing = null;
        let crossingIdx = -1;
        for (let k = 0; k < waterSegments.length; k++) {
          const seg = waterSegments[k];
          const hit = segmentIntersection([a.x, a.z], [b.x, b.z], [seg.ax, seg.az], [seg.bx, seg.bz]);
          if (hit) {
            crossing = { x: hit[0], z: hit[1], width: seg.width };
            crossingIdx = k;
            break;
          }
        }
        if (!crossing) continue;
        if (crossingIdx !== a.waterIdx && crossingIdx !== b.waterIdx) continue;
        bankCandidates.push({ a, b, gap, crossing });
      }
    }
    bankCandidates.sort((p, q) => p.gap - q.gap);

    const usedBank = new Set();
    let bridgeConnectors = 0;
    for (const candidate of bankCandidates) {
      const { a, b, crossing } = candidate;
      const keyA = `${a.x.toFixed(1)}:${a.z.toFixed(1)}`;
      const keyB = `${b.x.toFixed(1)}:${b.z.toFixed(1)}`;
      if (usedBank.has(keyA) || usedBank.has(keyB)) continue;
      usedBank.add(keyA);
      usedBank.add(keyB);
      const width = this.scaleOsmRoadWidth(Math.max(6, Math.min(a.width, b.width)));
      addRoadPolyline([[a.x, a.z], [b.x, b.z]], width, width >= 12.0);
      if (!crossings.some((c) => Math.hypot(c.x - crossing.x, c.z - crossing.z) < 12)) {
        crossings.push({
          x: crossing.x,
          z: crossing.z,
          angle: Math.atan2(b.x - a.x, b.z - a.z),
          width,
          waterWidth: crossing.width
        });
      }
      bridgeConnectors++;
    }

    const snapBridgeEndpoint = (point) => {
      let snapped = point;
      let bestDistance = 6;
      renderedRoads.forEach((road) => {
        [road.points[0], road.points[road.points.length - 1]].forEach((endpoint) => {
          const distance = Math.hypot(endpoint[0] - point[0], endpoint[1] - point[1]);
          if (distance < bestDistance) {
            bestDistance = distance;
            snapped = endpoint;
          }
        });
      });
      return snapped;
    };

    VOID_M_OSM.bridges.forEach((bridge) => {
      const start = snapBridgeEndpoint(bridge.points[0]);
      const end = snapBridgeEndpoint(bridge.points[bridge.points.length - 1]);
      const path = [start, ...bridge.points.slice(1, -1), end].filter((point, index, all) => (
        index === 0 || point[0] !== all[index - 1][0] || point[1] !== all[index - 1][1]
      ));
      const bw = this.scaleOsmRoadWidth(bridge);
      addRoadPolyline(path, bw, bw >= 12.0);
      const midX = (start[0] + end[0]) * 0.5;
      const midZ = (start[1] + end[1]) * 0.5;
      if (crossings.some((c) => Math.hypot(c.x - midX, c.z - midZ) < 12)) return;
      crossings.push({
        x: midX,
        z: midZ,
        angle: Math.atan2(end[0] - start[0], end[1] - start[1]),
        width: bw,
        waterWidth: bridge.waterWidth
      });
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampKeywords = ['Jati Waringin', 'Jatiwaringin', 'Pondok Gede', 'Hankam', 'Jati Makmur', 'Lubang Buaya', 'Raya Bogor'];
    const lampNames = new Set(
      renderedRoads
        .filter((road) => lampKeywords.some((keyword) => road.name.includes(keyword)))
        .map((road) => road.name)
    );
    let lampCount = 0;
    renderedRoads.filter((road) => lampNames.has(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 120, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };

    const treeRoadKeywords = ['Jati Waringin', 'Jatiwaringin', 'Hankam', 'Jati Makmur'];
    const treeRoadNames = new Set(
      renderedRoads
        .filter((road) => treeRoadKeywords.some((keyword) => road.name.includes(keyword)))
        .map((road) => road.name)
    );
    renderedRoads.filter((road) => treeRoadNames.has(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 76, (rw * 0.5 + 6) * side).forEach((p, i) => {
          addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
        });
      });
    });
    VOID_M_OSM.waterways
      .filter((waterway) => /Sunter|Buaran|Cipinang|Cakung/.test(waterway.name))
      .forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidm-tree-trunks';
      foliageMesh.name = 'voidm-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidm-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidm-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidm-waterways', false, false);
    mergeAndAdd(waterBodyGeos, waterMat, 'voidm-water-bodies', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidm-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidm-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidm-pju-bulbs', false, false);

    this.voidMOsmStats = {
      roads: VOID_M_OSM.roads.length,
      roadPoints: VOID_M_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_M_OSM.waterways.length,
      waterPoints: VOID_M_OSM.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterBodies: VOID_M_OSM.waterBodies.length,
      bridges: crossings.length,
      curatedBridges: VOID_M_OSM.bridges.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: bridgeConnectors,
      seamRoads: seamRoadConnectors.length,
      seamWaterways: seamWaterConnectors.length,
      seamMgRoads: seamMgRoadConnectors.length,
      seamMgWaterways: seamMgWaterConnectors.length,
      terminalLinks: 1,
      drawCalls: 9
    };
  }

  /**
   * Void N Tahap 1 — Fabric Extension N: jaringan OSM Cempaka Putih-Rawasari-
   * Pulomas-Jatinegara mengisi lubang internal antara core, Void J, Void F,
   * dan Void L. Tanpa anchor baru; tapak empat anchor lama dilindungi.
   */
  buildVoidNFabric() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const insideAnchorSite = (x, z) => this.isInsideVoidNAnchorSite(x, z);

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk, insideAnchorSite);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_N_OSM.roads, { excludeToll: true, excludeBusway: true, minLength: 4.0 });

    // Hierarki lebar jalan terstandar lintas seluruh Void & Core
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0);
    });

    const seamCoreRoadConnectors = collectRoadSeamConnectors(VOID_N_OSM.seamCore.roads, VOID_N_OSM.roads, SEAM_N_CORE, SEAM_ROAD_STITCH_MAX)
      .filter((connector) => !insideAnchorSite(connector.from[0], connector.from[1]));
    this.renderCleanSeamConnectors(seamCoreRoadConnectors, roadGeos, sidewalkGeos, insideAnchorSite);

    const seamJRoadConnectors = collectRoadSeamConnectors(VOID_N_OSM.roads, VOID_J_OSM.roads, SEAM_N_J, SEAM_ROAD_STITCH_MAX)
      .filter((connector) => !insideAnchorSite(connector.from[0], connector.from[1]));
    this.renderCleanSeamConnectors(seamJRoadConnectors, roadGeos, sidewalkGeos, insideAnchorSite);

    const seamFRoadConnectors = collectRoadSeamConnectors(VOID_N_OSM.roads, VOID_F_OSM.roads, SEAM_N_F, SEAM_ROAD_STITCH_MAX)
      .filter((connector) => !insideAnchorSite(connector.from[0], connector.from[1]));
    this.renderCleanSeamConnectors(seamFRoadConnectors, roadGeos, sidewalkGeos, insideAnchorSite);

    VOID_N_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    const addWaterConnector = (connector) => {
      const [x1, z1] = connector.from;
      const [x2, z2] = connector.to;
      const length = Math.hypot(x2 - x1, z2 - z1);
      waterGeos.push(
        makeBox(connector.width, 0.08, length + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
      );
    };

    const seamCoreWaterConnectors = collectSeamConnectors(VOID_N_OSM.seamCore.waterways, VOID_N_OSM.waterways, SEAM_N_CORE, SEAM_WATER_STITCH_MAX);
    seamCoreWaterConnectors.forEach(addWaterConnector);
    const seamJWaterConnectors = collectSeamConnectors(VOID_N_OSM.waterways, VOID_J_OSM.waterways, SEAM_N_J, SEAM_WATER_STITCH_MAX);
    seamJWaterConnectors.forEach(addWaterConnector);
    const seamFWaterConnectors = collectSeamConnectors(VOID_N_OSM.waterways, VOID_F_OSM.waterways, SEAM_N_F, SEAM_WATER_STITCH_MAX);
    seamFWaterConnectors.forEach(addWaterConnector);

    VOID_N_OSM.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: road.width,
        waterWidth
      });
    };

    VOID_N_OSM.roads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_N_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    const waterSegments = [];
    VOID_N_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          width: waterway.width
        });
      }
    });

    const nearestWater = (x, z) => {
      let best = Infinity;
      let hit = null;
      for (let idx = 0; idx < waterSegments.length; idx++) {
        const seg = waterSegments[idx];
        const dx = seg.bx - seg.ax;
        const dz = seg.bz - seg.az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - seg.ax) * dx + (z - seg.az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const px = seg.ax + dx * t;
        const pz = seg.az + dz * t;
        const dist = Math.hypot(x - px, z - pz);
        if (dist < best) {
          best = dist;
          hit = { x: px, z: pz, width: seg.width, idx };
        }
      }
      return { best, hit };
    };

    const bankEndpoints = [];
    VOID_N_OSM.roads.forEach((road) => {
      [road.points[0], road.points[road.points.length - 1]].forEach((point) => {
        const near = nearestWater(point[0], point[1]);
        if (!near.hit || near.best > near.hit.width * 0.5 + 3) return;
        bankEndpoints.push({ x: point[0], z: point[1], width: road.width, waterIdx: near.hit.idx });
      });
    });

    const bankCandidates = [];
    for (let i = 0; i < bankEndpoints.length; i++) {
      for (let j = i + 1; j < bankEndpoints.length; j++) {
        const a = bankEndpoints[i];
        const b = bankEndpoints[j];
        const gap = Math.hypot(b.x - a.x, b.z - a.z);
        if (gap < 3 || gap > 26) continue;
        if (Math.abs(a.waterIdx - b.waterIdx) > 1) continue;
        const midX = (a.x + b.x) * 0.5;
        const midZ = (a.z + b.z) * 0.5;
        if (insideAnchorSite(midX, midZ)) continue;
        let crossing = null;
        let crossingIdx = -1;
        for (let k = 0; k < waterSegments.length; k++) {
          const seg = waterSegments[k];
          const hit = segmentIntersection([a.x, a.z], [b.x, b.z], [seg.ax, seg.az], [seg.bx, seg.bz]);
          if (hit) {
            crossing = { x: hit[0], z: hit[1], width: seg.width };
            crossingIdx = k;
            break;
          }
        }
        if (!crossing) continue;
        if (crossingIdx !== a.waterIdx && crossingIdx !== b.waterIdx) continue;
        bankCandidates.push({ a, b, gap, crossing });
      }
    }
    bankCandidates.sort((p, q) => p.gap - q.gap);

    const usedBank = new Set();
    let bridgeConnectors = 0;
    for (const candidate of bankCandidates) {
      const { a, b, crossing } = candidate;
      const keyA = `${a.x.toFixed(1)}:${a.z.toFixed(1)}`;
      const keyB = `${b.x.toFixed(1)}:${b.z.toFixed(1)}`;
      if (usedBank.has(keyA) || usedBank.has(keyB)) continue;
      usedBank.add(keyA);
      usedBank.add(keyB);
      const width = Math.max(6, Math.min(a.width, b.width));
      addRoadPolyline([[a.x, a.z], [b.x, b.z]], width, width >= 14);
      if (!crossings.some((c) => Math.hypot(c.x - crossing.x, c.z - crossing.z) < 12)) {
        crossings.push({
          x: crossing.x,
          z: crossing.z,
          angle: Math.atan2(b.x - a.x, b.z - a.z),
          width,
          waterWidth: crossing.width
        });
      }
      bridgeConnectors++;
    }

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampKeywords = ['Suprapto', 'Pemuda', 'Rawasari', 'Cempaka', 'Jatinegara'];
    const lampNames = new Set(
      VOID_N_OSM.roads
        .filter((road) => road.name && lampKeywords.some((keyword) => road.name.includes(keyword)))
        .map((road) => road.name)
    );
    let lampCount = 0;
    renderedRoads.filter((road) => lampNames.has(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 120, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };

    const treeRoadKeywords = ['Suprapto', 'Pemuda', 'Rawasari'];
    const treeRoadNames = new Set(
      renderedRoads
        .filter((road) => road.name && treeRoadKeywords.some((keyword) => road.name.includes(keyword)))
        .map((road) => road.name)
    );
    renderedRoads.filter((road) => treeRoadNames.has(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 76, (rw * 0.5 + 6) * side).forEach((p, i) => {
          addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
        });
      });
    });
    VOID_N_OSM.waterways
      .filter((waterway) => /Sunter|Cipinang/.test(waterway.name))
      .forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidn-tree-trunks';
      foliageMesh.name = 'voidn-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidn-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidn-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidn-waterways', false, false);
    mergeAndAdd(waterBodyGeos, waterMat, 'voidn-water-bodies', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidn-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidn-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidn-pju-bulbs', false, false);

    this.voidNOsmStats = {
      roads: VOID_N_OSM.roads.length,
      roadPoints: VOID_N_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_N_OSM.waterways.length,
      waterPoints: VOID_N_OSM.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterBodies: VOID_N_OSM.waterBodies.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: bridgeConnectors,
      seamCoreRoads: seamCoreRoadConnectors.length,
      seamCoreWaterways: seamCoreWaterConnectors.length,
      seamJRoads: seamJRoadConnectors.length,
      seamJWaterways: seamJWaterConnectors.length,
      seamFRoads: seamFRoadConnectors.length,
      seamFWaterways: seamFWaterConnectors.length,
      drawCalls: 9
    };
  }

  /**
   * Void O Tahap 1 — Fabric Extension O Depok utara (Kampus UI-Pondok Cina-
   * Margonda-Depok Lama). Perpanjangan selatan Void H tanpa anchor baru:
   * jaringan OSM penuh band, jahitan seam H (z=2230) dan G (x=380), PJU enam
   * koridor utama, pohon tepi Ciliwung dan cincin danau Kampus UI.
   */
  buildVoidOFabric() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_O_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    const seamHRoadConnectors = collectRoadSeamConnectors(VOID_O_OSM.roads, VOID_H_OSM.roads, SEAM_O_H, SEAM_ROAD_STITCH_MAX);
    this.renderCleanSeamConnectors(seamHRoadConnectors, roadGeos, sidewalkGeos);

    const seamGRoadConnectors = collectRoadSeamConnectors(VOID_O_OSM.roads, VOID_G_OSM.roads, SEAM_O_G, SEAM_ROAD_STITCH_MAX);
    this.renderCleanSeamConnectors(seamGRoadConnectors, roadGeos, sidewalkGeos);

    VOID_O_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    const addWaterConnector = (connector) => {
      const [x1, z1] = connector.from;
      const [x2, z2] = connector.to;
      const length = Math.hypot(x2 - x1, z2 - z1);
      waterGeos.push(
        makeBox(connector.width, 0.08, length + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
      );
    };

    const seamHWaterConnectors = collectSeamConnectors(VOID_O_OSM.waterways, VOID_H_OSM.waterways, SEAM_O_H, SEAM_WATER_STITCH_MAX);
    seamHWaterConnectors.forEach(addWaterConnector);
    const seamGWaterConnectors = collectSeamConnectors(VOID_O_OSM.waterways, VOID_G_OSM.waterways, SEAM_O_G, SEAM_WATER_STITCH_MAX);
    seamGWaterConnectors.forEach(addWaterConnector);

    VOID_O_OSM.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_O_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    const waterSegments = [];
    VOID_O_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          width: waterway.width
        });
      }
    });

    const nearestWater = (x, z) => {
      let best = Infinity;
      let hit = null;
      for (let idx = 0; idx < waterSegments.length; idx++) {
        const seg = waterSegments[idx];
        const dx = seg.bx - seg.ax;
        const dz = seg.bz - seg.az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - seg.ax) * dx + (z - seg.az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const px = seg.ax + dx * t;
        const pz = seg.az + dz * t;
        const dist = Math.hypot(x - px, z - pz);
        if (dist < best) {
          best = dist;
          hit = { x: px, z: pz, width: seg.width, idx };
        }
      }
      return { best, hit };
    };

    const bankEndpoints = [];
    renderedRoads.forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [road.points[0], road.points[road.points.length - 1]].forEach((point) => {
        const near = nearestWater(point[0], point[1]);
        if (!near.hit || near.best > near.hit.width * 0.5 + 3) return;
        bankEndpoints.push({ x: point[0], z: point[1], width: rw, waterIdx: near.hit.idx });
      });
    });

    const bankCandidates = [];
    for (let i = 0; i < bankEndpoints.length; i++) {
      for (let j = i + 1; j < bankEndpoints.length; j++) {
        const a = bankEndpoints[i];
        const b = bankEndpoints[j];
        const gap = Math.hypot(b.x - a.x, b.z - a.z);
        if (gap < 3 || gap > 26) continue;
        if (Math.abs(a.waterIdx - b.waterIdx) > 1) continue;
        let crossing = null;
        let crossingIdx = -1;
        for (let k = 0; k < waterSegments.length; k++) {
          const seg = waterSegments[k];
          const hit = segmentIntersection([a.x, a.z], [b.x, b.z], [seg.ax, seg.az], [seg.bx, seg.bz]);
          if (hit) {
            crossing = { x: hit[0], z: hit[1], width: seg.width };
            crossingIdx = k;
            break;
          }
        }
        if (!crossing) continue;
        if (crossingIdx !== a.waterIdx && crossingIdx !== b.waterIdx) continue;
        bankCandidates.push({ a, b, gap, crossing });
      }
    }
    bankCandidates.sort((p, q) => p.gap - q.gap);

    const usedBank = new Set();
    let bridgeConnectors = 0;
    for (const candidate of bankCandidates) {
      const { a, b, crossing } = candidate;
      const keyA = `${a.x.toFixed(1)}:${a.z.toFixed(1)}`;
      const keyB = `${b.x.toFixed(1)}:${b.z.toFixed(1)}`;
      if (usedBank.has(keyA) || usedBank.has(keyB)) continue;
      usedBank.add(keyA);
      usedBank.add(keyB);
      const width = this.scaleOsmRoadWidth(Math.max(6, Math.min(a.width, b.width)));
      addRoadPolyline([[a.x, a.z], [b.x, b.z]], width, width >= 12.0);
      if (!crossings.some((c) => Math.hypot(c.x - crossing.x, c.z - crossing.z) < 12)) {
        crossings.push({
          x: crossing.x,
          z: crossing.z,
          angle: Math.atan2(b.x - a.x, b.z - a.z),
          width,
          waterWidth: crossing.width
        });
      }
      bridgeConnectors++;
    }

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    // Nama koridor mengikuti OSM apa adanya (Raya Margonda, bukan Margonda Raya).
    const lampNames = new Set([
      'Jalan Raya Margonda',
      'Jalan Lenteng Agung Raya',
      'Jalan Insinyur Haji Juanda',
      'Jalan Arif Rahman Hakim',
      'Jalan Kukusan Raya',
      'Jalan Nusantara Raya'
    ]);
    let lampCount = 0;
    renderedRoads.filter((road) => lampNames.has(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 120, (rw * 0.5 + 1.4) * side).forEach((p) => {
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };

    VOID_O_OSM.waterways
      .filter((waterway) => /Ci Liwung|Ciliwung/.test(waterway.name))
      .forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });

    // Cincin pohon di tepi luar lima danau Kampus UI; arah radial dari centroid
    // supaya pohon tidak jatuh ke tengah air.
    VOID_O_OSM.waterBodies
      .filter((body) => /Danau/.test(body.name))
      .forEach((body) => {
        const ring = body.points;
        let cx = 0;
        let cz = 0;
        for (let i = 0; i < ring.length - 1; i++) {
          cx += ring[i][0];
          cz += ring[i][1];
        }
        cx /= ring.length - 1;
        cz /= ring.length - 1;
        let next = 15;
        let travelled = 0;
        for (let i = 0; i < ring.length - 1; i++) {
          const [x1, z1] = ring[i];
          const [x2, z2] = ring[i + 1];
          const dx = x2 - x1;
          const dz = z2 - z1;
          const len = Math.hypot(dx, dz);
          if (len < 0.5) continue;
          while (next <= travelled + len) {
            const t = (next - travelled) / len;
            const sx = x1 + dx * t;
            const sz = z1 + dz * t;
            const ox = sx - cx;
            const oz = sz - cz;
            const od = Math.hypot(ox, oz) || 1;
            addTree(sx + (ox / od) * 7, sz + (oz / od) * 7, 0.9 + (i % 4) * 0.05);
            next += 30;
          }
          travelled += len;
        }
      });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voido-tree-trunks';
      foliageMesh.name = 'voido-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voido-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voido-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voido-waterways', false, false);
    mergeAndAdd(waterBodyGeos, waterMat, 'voido-water-bodies', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voido-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voido-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voido-pju-bulbs', false, false);

    this.voidOOsmStats = {
      roads: VOID_O_OSM.roads.length,
      roadPoints: VOID_O_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_O_OSM.waterways.length,
      waterPoints: VOID_O_OSM.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterBodies: VOID_O_OSM.waterBodies.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: bridgeConnectors,
      seamHRoads: seamHRoadConnectors.length,
      seamHWaterways: seamHWaterConnectors.length,
      seamGRoads: seamGRoadConnectors.length,
      seamGWaterways: seamGWaterConnectors.length,
      drawCalls: 9
    };
  }

  /**
   * Void O Tahap 2 — infill urban fabric Depok utara (Margonda–Depok Lama).
   *
   * 1. Ruko menyusur sepuluh koridor OSM non-tol, kedua sisi jalan.
   * 2. Gudang ringan di kantong Depok Timur, timur Margonda.
   * 3. Rumah kampung dipindai seluruh band pada grid 13 unit; mask jalan/air
   *    yang menyaring, bukan zona manual.
   *
   * Kampus UI disisihkan lewat VOID_O_CAMPUS_RECT; band O tanpa anchor,
   * landmark, atau blok infill legacy.
   */
  buildVoidOInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const roadSegments = [];
    VOID_O_OSM.roads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        roadSegments.push({
          ax: road.points[i][0],
          az: road.points[i][1],
          bx: road.points[i + 1][0],
          bz: road.points[i + 1][1],
          halfWidth: road.width * 0.5,
          way: road
        });
      }
    });

    const waterSegments = [];
    VOID_O_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidOWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    const isInsideWaterBody = (x, z, margin) => VOID_O_OSM.waterBodies.some((body) => {
      let inside = false;
      const points = body.points;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, zi] = points[i];
        const [xj, zj] = points[j];
        const intersects = (zi > z) !== (zj > z) &&
          x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
        if (intersects) inside = !inside;
      }
      if (inside) return true;
      if (margin <= 0) return false;
      return points.some(([px, pz]) => Math.hypot(px - x, pz - z) <= margin);
    });

    const campusRects = [VOID_O_CAMPUS_RECT];
    const insideRects = (rects, x, z, margin) => rects.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Ruko berdiri di tepi koridornya sendiri; segmen koridor lain tetap
    // memblokir. Buffer 12 unit menjaga seam O-H (z=2230) dan O-G (x=380);
    // tepi barat x=-240 dan selatan z=2790 tanpa seam cukup margin klip 4.
    const isBlocked = (x, z, radius, ignoreRoadNames) => {
      for (const s of roadSegments) {
        const pad = ignoreRoadNames && ignoreRoadNames.has(s.way.name)
          ? s.halfWidth + radius - 2
          : s.halfWidth + radius + 1;
        if (distanceToSegment(x, z, s) < pad) return true;
      }
      if (isNearVoidOWater(x, z)) return true;
      if (isInsideWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (insideRects(campusRects, x, z, radius * 0.5)) return true;
      if (x - radius < VOID_O_CLIP_BOX.minX + 4 || x + radius > VOID_O_CLIP_BOX.maxX - 12) return true;
      if (z - radius < SEAM_O_H.value + 12) return true;
      if (z + radius > VOID_O_CLIP_BOX.maxZ - 4) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Raya Margonda',
      'Jalan Tanah Baru',
      'Jalan Kelapa Dua Raya',
      'Jalan K. Haji Mohammed Usman',
      'Jalan Kukusan Raya',
      'Jalan Insinyur Haji Juanda',
      'Jalan Srengseng Sawah',
      'Jalan Nusantara Raya',
      'Jalan Mohammed Yusuf',
      'Jalan Arif Rahman Hakim'
    ]);
    const shophouseWaysByName = new Map();
    VOID_O_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreRoadNames) => {
      visitChain(chain, 5.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 6.8 + (1 - hash) * 1.8;
          const d = 4.8 + hash * 1.2;
          const h = 8.5 + hash * 4.2;
          const roadPad = 1.0;
          const px = bx + nx * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const pz = bz + nz * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreRoadNames) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.6 + hash * 0.6;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, shophouseRoads));
    });

    const warehouseZones = [
      // W1 Depok Timur: gudang ringan kantong antara Margonda dan tepi
      // timur band, selatan Situ Rawa Besar.
      { minX: 292, maxX: 364, minZ: 2612, maxZ: 2708, stepX: 28, stepZ: 26 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      const stepX = 14;
      const stepZ = 14;
      for (let x = zone.minX; x <= zone.maxX; x += stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 13 + hash * 4;
          const d = 15 + (1 - hash) * 4;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.5;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 1.5;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialStep = 13;
    const subOffsets = [
      [-3.8, -3.8],
      [0, -3.8],
      [3.8, -3.8],
      [-3.8, 0],
      [0, 0],
      [3.8, 0],
      [-3.8, 3.8],
      [0, 3.8],
      [3.8, 3.8]
    ];
    for (let x = VOID_O_CLIP_BOX.minX + 6; x <= VOID_O_CLIP_BOX.maxX - 6; x += residentialStep) {
      for (let z = VOID_O_CLIP_BOX.minZ + 6; z <= VOID_O_CLIP_BOX.maxZ - 6; z += residentialStep) {
        for (let s = 0; s < subOffsets.length; s++) {
          const [ox, oz] = subOffsets[s];
          const hash = Math.abs(Math.sin((x + ox) * 12.9898 + (z + oz) * 78.233 + s * 3.7));
          const w = 4.4 + hash * 1.6;
          const d = 4.8 + (1 - hash) * 1.6;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + ox + (hash - 0.5) * 0.5;
          const pz = z + oz + (((hash * 7.31) % 1) - 0.5) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.4 + hash * 0.7;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    }

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voido-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voido-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voido-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voido-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voido-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voido-night-windows'
    );

    this.voidOInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Builder jaringan OSM bersama (jalan bebas barcode, trotoar flush tanpa
   * speedbump, waterway, waterBodies, jembatan otomatis + bankConnectors, PJU,
   * pohon tepi jalan/kali) dengan anggaran tetap 9 draw call per band.
   */
  buildVoidOsmFabric(cfg) {
    const {
      prefix,
      dataset,
      anchorSites = [],
      excludeToll = false,
      roadSeams = [],
      waterSeams = [],
      lampRoads = [],
      treeRoadNames = [],
      treeWaterRegex,
      statsProp
    } = cfg;

    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const insideAnchorSite = (x, z) => anchorSites.some(
      ([x1, x2, z1, z2]) => x >= x1 && x <= x2 && z >= z1 && z <= z2
    );

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk, insideAnchorSite);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(dataset.roads, { excludeToll, excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    let totalSeamRoads = 0;
    roadSeams.forEach(({ a, b, seam }) => {
      const conns = collectRoadSeamConnectors(a, b, seam, SEAM_ROAD_STITCH_MAX)
        .filter((c) => !insideAnchorSite(c.from[0], c.from[1]) && !insideAnchorSite(c.to[0], c.to[1]));
      this.renderCleanSeamConnectors(conns, roadGeos, sidewalkGeos, insideAnchorSite);
      totalSeamRoads += conns.length;
    });

    dataset.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
        );
      }
    });

    let totalSeamWaterways = 0;
    waterSeams.forEach(({ a, b, seam }) => {
      const conns = collectSeamConnectors(a, b, seam, SEAM_WATER_STITCH_MAX);
      conns.forEach((connector) => {
        const [x1, z1] = connector.from;
        const [x2, z2] = connector.to;
        const length = Math.hypot(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(connector.width, 0.08, length + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
        );
      });
      totalSeamWaterways += conns.length;
    });

    dataset.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of dataset.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    const waterSegments = [];
    dataset.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          width: waterway.width
        });
      }
    });

    const nearestWater = (x, z) => {
      let best = Infinity;
      let hit = null;
      for (let idx = 0; idx < waterSegments.length; idx++) {
        const seg = waterSegments[idx];
        const dx = seg.bx - seg.ax;
        const dz = seg.bz - seg.az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - seg.ax) * dx + (z - seg.az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const px = seg.ax + dx * t;
        const pz = seg.az + dz * t;
        const dist = Math.hypot(x - px, z - pz);
        if (dist < best) {
          best = dist;
          hit = { x: px, z: pz, width: seg.width, idx };
        }
      }
      return { best, hit };
    };

    const bankEndpoints = [];
    renderedRoads.forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [road.points[0], road.points[road.points.length - 1]].forEach((point) => {
        const near = nearestWater(point[0], point[1]);
        if (!near.hit || near.best > near.hit.width * 0.5 + 3) return;
        bankEndpoints.push({ x: point[0], z: point[1], width: rw, waterIdx: near.hit.idx });
      });
    });

    const bankCandidates = [];
    for (let i = 0; i < bankEndpoints.length; i++) {
      for (let j = i + 1; j < bankEndpoints.length; j++) {
        const a = bankEndpoints[i];
        const b = bankEndpoints[j];
        const gap = Math.hypot(b.x - a.x, b.z - a.z);
        if (gap < 3 || gap > 26) continue;
        if (Math.abs(a.waterIdx - b.waterIdx) > 1) continue;
        const midX = (a.x + b.x) * 0.5;
        const midZ = (a.z + b.z) * 0.5;
        if (insideAnchorSite(midX, midZ)) continue;
        let crossing = null;
        let crossingIdx = -1;
        for (let k = 0; k < waterSegments.length; k++) {
          const seg = waterSegments[k];
          const hit = segmentIntersection([a.x, a.z], [b.x, b.z], [seg.ax, seg.az], [seg.bx, seg.bz]);
          if (hit) {
            crossing = { x: hit[0], z: hit[1], width: seg.width };
            crossingIdx = k;
            break;
          }
        }
        if (!crossing) continue;
        if (crossingIdx !== a.waterIdx && crossingIdx !== b.waterIdx) continue;
        bankCandidates.push({ a, b, gap, crossing });
      }
    }
    bankCandidates.sort((p, q) => p.gap - q.gap);

    const usedBank = new Set();
    let bridgeConnectors = 0;
    for (const candidate of bankCandidates) {
      const { a, b, crossing } = candidate;
      const keyA = `${a.x.toFixed(1)}:${a.z.toFixed(1)}`;
      const keyB = `${b.x.toFixed(1)}:${b.z.toFixed(1)}`;
      if (usedBank.has(keyA) || usedBank.has(keyB)) continue;
      usedBank.add(keyA);
      usedBank.add(keyB);
      const width = this.scaleOsmRoadWidth(Math.max(6, Math.min(a.width, b.width)));
      addRoadPolyline([[a.x, a.z], [b.x, b.z]], width, width >= 12.0);
      if (!crossings.some((c) => Math.hypot(c.x - crossing.x, c.z - crossing.z) < 12)) {
        crossings.push({
          x: crossing.x,
          z: crossing.z,
          angle: Math.atan2(b.x - a.x, b.z - a.z),
          width,
          waterWidth: crossing.width
        });
      }
      bridgeConnectors++;
    }

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampNameSet = new Set(lampRoads);
    let lampCount = 0;
    renderedRoads.filter((road) => lampNameSet.has(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 120, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };

    const treeRoadSet = new Set(treeRoadNames);
    renderedRoads.filter((road) => treeRoadSet.has(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 76, (rw * 0.5 + 6) * side).forEach((p, i) => {
          addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
        });
      });
    });
    if (treeWaterRegex) {
      dataset.waterways
        .filter((waterway) => treeWaterRegex.test(waterway.name))
        .forEach((waterway) => {
          [1, -1].forEach((side) => {
            samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
              addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
            });
          });
        });
    }

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = `${prefix}-tree-trunks`;
      foliageMesh.name = `${prefix}-tree-foliage`;

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, `${prefix}-roads`, true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, `${prefix}-sidewalks`, true, false);
    mergeAndAdd(waterGeos, waterMat, `${prefix}-waterways`, false, false);
    mergeAndAdd(waterBodyGeos, waterMat, `${prefix}-water-bodies`, false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, `${prefix}-bridges`, true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, `${prefix}-pju-poles`, true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, `${prefix}-pju-bulbs`, false, false);

    this[statsProp] = {
      roads: dataset.roads.length,
      renderedRoads: renderedRoads.length,
      roadPoints: dataset.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: dataset.waterways.length,
      waterPoints: dataset.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterBodies: dataset.waterBodies.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: bridgeConnectors,
      seamRoads: totalSeamRoads,
      seamWaterways: totalSeamWaterways,
      drawCalls: 9
    };
  }

  /**
   * Builder infill padat bersama (ruko koridor + gudang ringan + fullBoxScan
   * 3x3 rumah kampung beratap pelana + jendela malam) dalam 6 draw call per band.
   */
  buildVoidDenseInfill(cfg) {
    const {
      prefix,
      dataset,
      clipBox,
      insideFn = null,
      anchorSites = [],
      legacyRects = [],
      landmarkIds = [],
      borderBuffers = { left: 12, right: 12, top: 12, bottom: 12 },
      shophouseRoads = new Set(),
      warehouseZones = [],
      statsProp
    } = cfg;

    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const roadSegments = [];
    dataset.roads.forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      const halfWidth = rw * 0.5 + (rw >= 12.0 ? 2.4 : 0.4);
      for (let i = 0; i < road.points.length - 1; i++) {
        roadSegments.push({
          ax: road.points[i][0],
          az: road.points[i][1],
          bx: road.points[i + 1][0],
          bz: road.points[i + 1][1],
          halfWidth,
          way: road
        });
      }
    });

    const waterSegments = [];
    dataset.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    const isInsideWaterBody = (x, z, margin) => dataset.waterBodies.some((body) => {
      let inside = false;
      const points = body.points;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, zi] = points[i];
        const [xj, zj] = points[j];
        const intersects = (zi > z) !== (zj > z) &&
          x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
        if (intersects) inside = !inside;
      }
      if (inside) return true;
      if (margin <= 0) return false;
      return points.some(([px, pz]) => Math.hypot(px - x, pz - z) <= margin);
    });

    const insideRects = (rects, x, z, margin) => rects.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );
    const landmarkGuards = landmarkIds
      .map((id) => JAKARTA_LANDMARKS.find((l) => l.id === id)?.position)
      .filter(Boolean);

    const isBlocked = (x, z, radius, ignoreRoadNames) => {
      for (const s of roadSegments) {
        const pad = ignoreRoadNames && ignoreRoadNames.has(s.way.name)
          ? s.halfWidth + radius - 1.5
          : s.halfWidth + radius + 1.0;
        if (distanceToSegment(x, z, s) < pad) return true;
      }
      if (isNearWater(x, z)) return true;
      if (isInsideWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (insideRects(anchorSites, x, z, radius * 0.5 + 2)) return true;
      if (insideRects(legacyRects, x, z, radius * 0.5 + 2)) return true;
      if (landmarkGuards.some((guard) => Math.hypot(x - guard[0], z - guard[2]) < 30 + radius)) return true;
      if (x - radius < clipBox.minX + borderBuffers.left) return true;
      if (x + radius > clipBox.maxX - borderBuffers.right) return true;
      if (z - radius < clipBox.minZ + borderBuffers.top) return true;
      if (z + radius > clipBox.maxZ - borderBuffers.bottom) return true;
      if (insideFn && !insideFn(x, z, radius)) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const shophouseColors = [
      new THREE.Color(0xfef08a),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfdba74),
      new THREE.Color(0x99f6e4),
      new THREE.Color(0xfecdd3)
    ];
    const roofColors = [
      new THREE.Color(0x9a3412),
      new THREE.Color(0x7c2d12),
      new THREE.Color(0x334155),
      new THREE.Color(0xb45309)
    ];
    const warehouseColors = [
      new THREE.Color(0xcbd5e1),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0xbfdbfe)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x475569),
      new THREE.Color(0x1e3a8a),
      new THREE.Color(0x64748b)
    ];

    const pointKey = (point) => `${point[0].toFixed(1)}:${point[1].toFixed(1)}`;
    const buildRoadChains = (ways) => {
      const remaining = ways.map((way) => ({
        points: way.points,
        startKey: pointKey(way.points[0]),
        endKey: pointKey(way.points[way.points.length - 1])
      }));
      const chains = [];
      while (remaining.length > 0) {
        const seed = remaining.shift();
        const chain = seed.points.slice();
        let extended = true;
        while (extended) {
          extended = false;
          const tailKey = pointKey(chain[chain.length - 1]);
          const tailIdx = remaining.findIndex((w) => w.startKey === tailKey || w.endKey === tailKey);
          if (tailIdx >= 0) {
            const match = remaining.splice(tailIdx, 1)[0];
            const append = match.startKey === tailKey ? match.points.slice(1) : match.points.slice(0, -1).reverse();
            chain.push(...append);
            extended = true;
          }
          const headKey = pointKey(chain[0]);
          const headIdx = remaining.findIndex((w) => w.endKey === headKey || w.startKey === headKey);
          if (headIdx >= 0) {
            const match = remaining.splice(headIdx, 1)[0];
            const prepend = match.endKey === headKey ? match.points.slice(0, -1) : match.points.slice(1).reverse();
            chain.unshift(...prepend);
            extended = true;
          }
        }
        chains.push({ points: chain });
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseWaysByName = new Map();
    dataset.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreRoadNames) => {
      visitChain(chain, 5.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 6.8 + (1 - hash) * 1.8;
          const d = 4.8 + hash * 1.2;
          const h = 8.5 + hash * 4.2;
          const roadPad = 1.6;
          const px = bx + nx * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const pz = bz + nz * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreRoadNames) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: 1.6 + hash * 0.6,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => this.scaleOsmRoadWidth(road)));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, shophouseRoads));
    });

    warehouseZones.forEach((zone, zoneIndex) => {
      const stepX = 14;
      const stepZ = 14;
      for (let x = zone.minX; x <= zone.maxX; x += stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 13 + hash * 4;
          const d = 15 + (1 - hash) * 4;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.5;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 1.5;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: 1.6 + hash * 1.2,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialStep = 13;
    const subOffsets = [
      [-3.8, -3.8], [0, -3.8], [3.8, -3.8],
      [-3.8, 0], [0, 0], [3.8, 0],
      [-3.8, 3.8], [0, 3.8], [3.8, 3.8]
    ];
    for (let x = clipBox.minX + 6; x <= clipBox.maxX - 6; x += residentialStep) {
      for (let z = clipBox.minZ + 6; z <= clipBox.maxZ - 6; z += residentialStep) {
        for (let s = 0; s < subOffsets.length; s++) {
          const [ox, oz] = subOffsets[s];
          const hash = Math.abs(Math.sin((x + ox) * 12.9898 + (z + oz) * 78.233 + s * 3.7));
          const w = 4.4 + hash * 1.6;
          const d = 4.8 + (1 - hash) * 1.6;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + ox + (hash - 0.5) * 0.5;
          const pz = z + oz + (((hash * 7.31) % 1) - 0.5) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: 1.4 + hash * 0.7,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    }

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(baseBoxGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }), residentialItems, `${prefix}-infill-houses`);
    addInstanced(baseBoxGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }), shophouseItems, `${prefix}-infill-shophouses`);
    addInstanced(roofGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), roofItems, `${prefix}-infill-house-roofs`);
    addInstanced(baseBoxGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }), warehouseItems, `${prefix}-infill-warehouses`);
    addInstanced(roofGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }), warehouseRoofItems, `${prefix}-infill-warehouse-roofs`);

    const nightWindows = this.addInfillNightWindows([...residentialItems, ...shophouseItems], `${prefix}-night-windows`);

    this[statsProp] = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  buildVoidPFabric() {
    this.buildVoidOsmFabric({
      prefix: 'voidp',
      dataset: VOID_P_OSM,
      anchorSites: VOID_P_ANCHOR_SITES,
      excludeToll: false,
      roadSeams: [
        { a: VOID_P_OSM.seamCore.roads, b: VOID_P_OSM.roads, seam: SEAM_P_CORE },
        { a: VOID_N_OSM.roads, b: VOID_P_OSM.roads, seam: SEAM_P_N },
        { a: VOID_P_OSM.roads, b: VOID_I_OSM.roads, seam: SEAM_PI },
        { a: VOID_P_OSM.roads, b: VOID_H_OSM.roads, seam: SEAM_PH },
        { a: VOID_P_OSM.roads, b: VOID_Q_OSM.roads, seam: SEAM_PQ }
      ],
      waterSeams: [
        { a: VOID_P_OSM.seamCore.waterways, b: VOID_P_OSM.waterways, seam: SEAM_P_CORE },
        { a: VOID_N_OSM.waterways, b: VOID_P_OSM.waterways, seam: SEAM_P_N },
        { a: VOID_P_OSM.waterways, b: VOID_I_OSM.waterways, seam: SEAM_PI },
        { a: VOID_P_OSM.waterways, b: VOID_H_OSM.waterways, seam: SEAM_PH },
        { a: VOID_P_OSM.waterways, b: VOID_Q_OSM.waterways, seam: SEAM_PQ }
      ],
      lampRoads: [
        'Jalan Kemang Raya',
        'Jalan Pangeran Antasari',
        'Jalan Prapanca Raya',
        'Jalan Buncit Raya',
        'Jalan Mampang Prapatan Raya',
        'Jalan Kapten Tendean',
        'Jalan Robert Wolter Monginsidi',
        'Jalan Profesor Dokter Supomo SH',
        'Jalan TMP Kalibata'
      ],
      treeRoadNames: ['Jalan Kemang Raya', 'Jalan Prapanca Raya', 'Jalan Kapten Tendean'],
      treeWaterRegex: /Krukut|Mampang|Cideng/,
      statsProp: 'voidPOsmStats'
    });
  }

  buildVoidPInfill() {
    this.buildVoidDenseInfill({
      prefix: 'voidp',
      dataset: VOID_P_OSM,
      clipBox: VOID_P_CLIP_BOX,
      anchorSites: VOID_P_ANCHOR_SITES,
      legacyRects: VOID_P_LEGACY_RECTS,
      landmarkIds: ['kemang-village-lifestyle'],
      borderBuffers: { left: 12, right: 12, top: 12, bottom: 12 },
      shophouseRoads: new Set([
        'Jalan Kemang Raya',
        'Jalan Pangeran Antasari',
        'Jalan Prapanca Raya',
        'Jalan Buncit Raya',
        'Jalan Mampang Prapatan Raya',
        'Jalan Kapten Tendean',
        'Jalan Robert Wolter Monginsidi',
        'Jalan Profesor Dokter Supomo SH',
        'Jalan TMP Kalibata',
        'Jalan Letnan Jenderal MT Haryono'
      ]),
      warehouseZones: [
        { minX: 160, maxX: 250, minZ: 880, maxZ: 980 },
        { minX: 240, maxX: 330, minZ: 680, maxZ: 760 }
      ],
      statsProp: 'voidPInfillStats'
    });
  }

  buildVoidQFabric() {
    this.buildVoidOsmFabric({
      prefix: 'voidq',
      dataset: VOID_Q_OSM,
      anchorSites: VOID_Q_ANCHOR_SITES,
      excludeToll: true,
      roadSeams: [
        { a: VOID_N_OSM.roads, b: VOID_Q_OSM.roads, seam: SEAM_QN },
        { a: VOID_H_OSM.roads, b: VOID_Q_OSM.roads, seam: SEAM_QH },
        { a: VOID_Q_OSM.roads, b: VOID_G_OSM.roads, seam: SEAM_QG },
        { a: VOID_Q_OSM.roads, b: VOID_L_OSM.roads, seam: SEAM_QL },
        { a: VOID_Q_OSM.roads, b: VOID_M_OSM.roads, seam: SEAM_QM }
      ],
      waterSeams: [
        { a: VOID_N_OSM.waterways, b: VOID_Q_OSM.waterways, seam: SEAM_QN },
        { a: VOID_H_OSM.waterways, b: VOID_Q_OSM.waterways, seam: SEAM_QH },
        { a: VOID_Q_OSM.waterways, b: VOID_G_OSM.waterways, seam: SEAM_QG },
        { a: VOID_Q_OSM.waterways, b: VOID_L_OSM.waterways, seam: SEAM_QL },
        { a: VOID_Q_OSM.waterways, b: VOID_M_OSM.waterways, seam: SEAM_QM }
      ],
      lampRoads: [
        'Jalan Raya Bogor',
        'Jalan Mayor Jenderal Sutoyo',
        'Jalan D. I. Panjaitan',
        'Jalan Otto Iskandar Dinata',
        'Jalan Dewi Sartika',
        'Jalan Pondok Gede',
        'Jalan TMP Kalibata',
        'Jalan Letnan Jenderal MT Haryono',
        'Jalan Rawa Jati Timur'
      ],
      treeRoadNames: ['Jalan Raya Bogor', 'Jalan Dewi Sartika', 'Jalan TMP Kalibata'],
      treeWaterRegex: /Liwung|Ciliwung|Pinang|Cipinang|Malang/,
      statsProp: 'voidQOsmStats'
    });
  }

  buildVoidQInfill() {
    this.buildVoidDenseInfill({
      prefix: 'voidq',
      dataset: VOID_Q_OSM,
      clipBox: VOID_Q_CLIP_BOX,
      anchorSites: VOID_Q_ANCHOR_SITES,
      legacyRects: VOID_Q_LEGACY_RECTS,
      landmarkIds: ['simpang-susun-cawang', 'bandara-halim-perdanakusuma', 'terminal-pinang-ranti'],
      borderBuffers: { left: 12, right: 12, top: 12, bottom: 12 },
      shophouseRoads: new Set([
        'Jalan Raya Bogor',
        'Jalan Mayor Jenderal Sutoyo',
        'Jalan D. I. Panjaitan',
        'Jalan Otto Iskandar Dinata',
        'Jalan Dewi Sartika',
        'Jalan Pondok Gede',
        'Jalan TMP Kalibata',
        'Jalan Letnan Jenderal MT Haryono',
        'Jalan Rawa Jati Timur',
        "Jalan Haji Bokir Bin Dji'un"
      ]),
      warehouseZones: [
        { minX: 520, maxX: 660, minZ: 1080, maxZ: 1220 },
        { minX: 660, maxX: 780, minZ: 780, maxZ: 880 }
      ],
      statsProp: 'voidQInfillStats'
    });
  }

  buildVoidRFabric() {
    this.buildVoidOsmFabric({
      prefix: 'voidr',
      dataset: VOID_R_OSM,
      anchorSites: VOID_R_ANCHOR_SITES,
      excludeToll: true,
      roadSeams: [
        { a: VOID_R_OSM.seamCore.roads, b: VOID_R_OSM.roads, seam: SEAM_R_CORE },
        { a: VOID_D_OSM.roads, b: VOID_R_OSM.roads, seam: SEAM_R_D_VERT },
        { a: VOID_D_OSM.roads, b: VOID_R_OSM.roads, seam: SEAM_R_D_HORIZ },
        { a: VOID_R_OSM.roads, b: VOID_J_OSM.roads, seam: SEAM_R_J_VERT },
        { a: VOID_J_OSM.roads, b: VOID_R_OSM.roads, seam: SEAM_R_J_HORIZ },
        { a: VOID_R_OSM.roads, b: VOID_N_OSM.roads, seam: SEAM_R_N },
        { a: VOID_R_OSM.roads, b: VOID_T_OSM.roads, seam: SEAM_R_T }
      ],
      waterSeams: [
        { a: VOID_R_OSM.seamCore.waterways, b: VOID_R_OSM.waterways, seam: SEAM_R_CORE },
        { a: VOID_D_OSM.waterways, b: VOID_R_OSM.waterways, seam: SEAM_R_D_VERT },
        { a: VOID_D_OSM.waterways, b: VOID_R_OSM.waterways, seam: SEAM_R_D_HORIZ },
        { a: VOID_R_OSM.waterways, b: VOID_J_OSM.waterways, seam: SEAM_R_J_VERT },
        { a: VOID_J_OSM.waterways, b: VOID_R_OSM.waterways, seam: SEAM_R_J_HORIZ },
        { a: VOID_R_OSM.waterways, b: VOID_N_OSM.waterways, seam: SEAM_R_N },
        { a: VOID_R_OSM.waterways, b: VOID_T_OSM.waterways, seam: SEAM_R_T }
      ],
      lampRoads: [
        'Jalan Gajah Mada',
        'Jalan Hayam Wuruk',
        'Jalan Mangga Dua Raya',
        'Jalan Gunung Sahari Raya',
        'Jalan Lodan Raya',
        'Jalan Gedong Panjang',
        'Jalan Pangeran Tubagus Angke',
        'Jalan Profesor Dokter Latumeten',
        'Jalan Angkasa Raya',
        'Jalan Industri Raya',
        'Jalan Pakin',
        'Jalan Asemka'
      ],
      treeRoadNames: ['Jalan Gajah Mada', 'Jalan Hayam Wuruk', 'Jalan Mangga Dua Raya', 'Jalan Gunung Sahari Raya'],
      treeWaterRegex: /Kali Besar|Molenvliet|Krukut|Ciliwung|Liwung|Kanal|Ancol|Angke/,
      statsProp: 'voidROsmStats'
    });
  }

  buildVoidRInfill() {
    this.buildVoidDenseInfill({
      prefix: 'voidr',
      dataset: VOID_R_OSM,
      clipBox: VOID_R_CLIP_BOX,
      insideFn: (x, z, r) => (
        !(x - r < -348 && z - r < -728) &&
        !(x + r > 48 && z - r < -603) &&
        !(x - r < -638 && z + r > -572)
      ),
      anchorSites: VOID_R_ANCHOR_SITES,
      legacyRects: VOID_R_LEGACY_RECTS,
      landmarkIds: ['glodok-chinatown', 'jembatan-kota-intan', 'sunda-kelapa', 'menara-atc-kemayoran'],
      borderBuffers: { left: 12, right: 12, top: 12, bottom: 12 },
      shophouseRoads: new Set([
        'Jalan Gajah Mada',
        'Jalan Hayam Wuruk',
        'Jalan Mangga Dua Raya',
        'Jalan Gunung Sahari Raya',
        'Jalan Pangeran Tubagus Angke',
        'Jalan Gedong Panjang',
        'Jalan Asemka',
        'Jalan Kunir',
        'Jalan Kemukus',
        'Jalan Industri Raya',
        'Jalan Angkasa Raya',
        'Jalan Lodan Raya'
      ]),
      warehouseZones: [
        { minX: -275, maxX: -195, minZ: -950, maxZ: -860 },
        { minX: -820, maxX: -720, minZ: -710, maxZ: -620 }
      ],
      statsProp: 'voidRInfillStats'
    });
  }

  buildVoidSFabric() {
    this.buildVoidOsmFabric({
      prefix: 'voids',
      dataset: VOID_S_OSM,
      anchorSites: VOID_S_ANCHOR_SITES,
      excludeToll: true,
      roadSeams: [
        { a: VOID_N_OSM.roads, b: VOID_S_OSM.roads, seam: SEAM_S_N },
        { a: VOID_J_OSM.roads, b: VOID_S_OSM.roads, seam: SEAM_S_J },
        { a: VOID_S_OSM.roads, b: VOID_F_OSM.roads, seam: SEAM_S_F },
        { a: VOID_S_OSM.roads, b: VOID_E_OSM.roads, seam: SEAM_S_E },
        { a: VOID_S_OSM.roads, b: VOID_K_OSM.roads, seam: SEAM_S_K }
      ],
      waterSeams: [
        { a: VOID_N_OSM.waterways, b: VOID_S_OSM.waterways, seam: SEAM_S_N },
        { a: VOID_J_OSM.waterways, b: VOID_S_OSM.waterways, seam: SEAM_S_J },
        { a: VOID_S_OSM.waterways, b: VOID_F_OSM.waterways, seam: SEAM_S_F },
        { a: VOID_S_OSM.waterways, b: VOID_E_OSM.waterways, seam: SEAM_S_E },
        { a: VOID_S_OSM.waterways, b: VOID_K_OSM.waterways, seam: SEAM_S_K }
      ],
      lampRoads: [
        'Jalan Boulevard Raya',
        'Jalan Bulevar Utara Kelapa Gading',
        'Jalan Boulevard Barat',
        'Jalan Boulevard Barat Raya',
        'Boulevard Timur',
        'Jalan Perintis Kemerdekaan',
        'Jalan Arteri Kelapa Gading',
        'Jalan Raya Kayu Putih',
        'Jalan Pegangsaan Dua',
        'Jalan Bukit Gading Raya Boulevard',
        'Jalan Kelapa Nias'
      ],
      treeRoadNames: ['Jalan Boulevard Raya', 'Boulevard Timur', 'Jalan Boulevard Barat Raya', 'Jalan Raya Kayu Putih'],
      treeWaterRegex: /Sunter|Betik|Kali/,
      statsProp: 'voidSOsmStats'
    });
  }

  buildVoidSInfill() {
    this.buildVoidDenseInfill({
      prefix: 'voids',
      dataset: VOID_S_OSM,
      clipBox: VOID_S_CLIP_BOX,
      anchorSites: VOID_S_ANCHOR_SITES,
      legacyRects: [],
      landmarkIds: ['mall-kelapa-gading'],
      borderBuffers: { left: 12, right: 12, top: 12, bottom: 12 },
      shophouseRoads: new Set([
        'Jalan Boulevard Raya',
        'Jalan Bulevar Utara Kelapa Gading',
        'Jalan Boulevard Barat',
        'Jalan Boulevard Barat Raya',
        'Boulevard Timur',
        'Jalan Perintis Kemerdekaan',
        'Jalan Arteri Kelapa Gading',
        'Jalan Raya Kayu Putih',
        'Jalan Pegangsaan Dua',
        'Jalan Kelapa Nias',
        'Jalan Raya Kelapa Nias'
      ]),
      warehouseZones: [
        { minX: 1245, maxX: 1315, minZ: -310, maxZ: -175 }
      ],
      statsProp: 'voidSInfillStats'
    });
  }

  buildVoidTFabric() {
    this.buildVoidOsmFabric({
      prefix: 'voidt',
      dataset: VOID_T_OSM,
      anchorSites: VOID_T_ANCHOR_SITES,
      excludeToll: true,
      roadSeams: [
        { a: VOID_T_OSM.seamCore.roads, b: VOID_T_OSM.roads, seam: SEAM_T_CORE },
        { a: VOID_C_OSM.roads, b: VOID_T_OSM.roads, seam: SEAM_T_C },
        { a: VOID_R_OSM.roads, b: VOID_T_OSM.roads, seam: SEAM_T_R },
        { a: VOID_T_OSM.roads, b: VOID_I_OSM.roads, seam: SEAM_T_I }
      ],
      waterSeams: [
        { a: VOID_T_OSM.seamCore.waterways, b: VOID_T_OSM.waterways, seam: SEAM_T_CORE },
        { a: VOID_R_OSM.waterways, b: VOID_T_OSM.waterways, seam: SEAM_T_R },
        { a: VOID_T_OSM.waterways, b: VOID_I_OSM.waterways, seam: SEAM_T_I }
      ],
      lampRoads: [
        'Jalan Panjang Raya',
        'Jalan Panjang',
        'Jalan Daan Mogot',
        'Jalan Pos Pengumben',
        'Jalan Arjuna Selatan',
        'Jalan Arjuna Utara',
        'Jalan Kedoya Raya',
        'Jalan Pejuangan Raya',
        'Jalan Meruya Ilir',
        'Jalan Lapangan Bola'
      ],
      treeRoadNames: ['Jalan Panjang Raya', 'Jalan Pos Pengumben', 'Jalan Kedoya Raya', 'Jalan Daan Mogot'],
      treeWaterRegex: /Sekretaris|Pesanggrahan|Angke|Mookervaart/,
      statsProp: 'voidTOsmStats'
    });
  }

  buildVoidTInfill() {
    this.buildVoidDenseInfill({
      prefix: 'voidt',
      dataset: VOID_T_OSM,
      clipBox: VOID_T_CLIP_BOX,
      anchorSites: VOID_T_ANCHOR_SITES,
      legacyRects: [],
      landmarkIds: [
        'rs-graha-kedoya',
        'wang-residence-kedoya',
        'ipeka-puri-greenville',
        'sentra-kuliner-greenville',
        'mnc-studios-kebon-jeruk',
        'museum-macan',
        'sentra-pos-pengumben'
      ],
      borderBuffers: { left: 12, right: 12, top: 12, bottom: 12 },
      shophouseRoads: new Set([
        'Jalan Panjang Raya',
        'Jalan Panjang',
        'Jalan Daan Mogot',
        'Jalan Pos Pengumben',
        'Jalan Kedoya Raya',
        'Jalan Pejuangan Raya',
        'Jalan Arjuna Selatan',
        'Jalan Arjuna Utara',
        'Jalan Meruya Ilir',
        'Jalan Lapangan Bola'
      ]),
      warehouseZones: [
        { minX: -845, maxX: -760, minZ: -520, maxZ: -450 }
      ],
      statsProp: 'voidTInfillStats'
    });
  }

  buildVoidUFabric() {
    this.buildVoidOsmFabric({
      prefix: 'voidu',
      dataset: VOID_U_OSM,
      anchorSites: VOID_U_ANCHOR_SITES,
      excludeToll: false,
      roadSeams: [
        { a: VOID_D_OSM.roads, b: VOID_U_OSM.roads, seam: SEAM_U_D_HORIZ },
        { a: VOID_U_OSM.roads, b: VOID_D_OSM.roads, seam: SEAM_U_D_VERT },
        { a: VOID_U_OSM.roads, b: VOID_C_OSM.roads, seam: SEAM_U_C },
        { a: VOID_U_OSM.roads, b: VOID_R_OSM.roads, seam: SEAM_U_R }
      ],
      waterSeams: [
        { a: VOID_D_OSM.waterways, b: VOID_U_OSM.waterways, seam: SEAM_U_D_HORIZ },
        { a: VOID_U_OSM.waterways, b: VOID_D_OSM.waterways, seam: SEAM_U_D_VERT },
        { a: VOID_U_OSM.waterways, b: VOID_R_OSM.waterways, seam: SEAM_U_R }
      ],
      lampRoads: [
        'Jalan Daan Mogot',
        'Jalan Lingkar Barat',
        'Jalan Kapuk Pulo',
        'Jalan Tol Lingkar Luar Jakarta',
        'Jalan Taman Surya Boulevard',
        'Jalan Bumi Cengkareng Indah',
        'Jalan Pedongkelan Raya',
        'Jalan Bambu Larangan',
        'Jalan Kemuning Raya',
        'Jalan Bangun Nusa Raya'
      ],
      treeRoadNames: ['Jalan Lingkar Barat', 'Jalan Taman Surya Boulevard', 'Jalan Daan Mogot', 'Jalan Kapuk Pulo'],
      treeWaterRegex: /Cengkareng|Angke|Mookervaart|Kamal/,
      statsProp: 'voidUOsmStats'
    });
  }

  buildVoidUInfill() {
    this.buildVoidDenseInfill({
      prefix: 'voidu',
      dataset: VOID_U_OSM,
      clipBox: VOID_U_CLIP_BOX,
      insideFn: (x, z, r) => !(x + r > -1352 && z - r < -728),
      anchorSites: VOID_U_ANCHOR_SITES,
      legacyRects: [],
      landmarkIds: ['cengkareng-business-city'],
      borderBuffers: { left: 12, right: 12, top: 12, bottom: 12 },
      shophouseRoads: new Set([
        'Jalan Daan Mogot',
        'Jalan Lingkar Barat',
        'Jalan Kapuk Pulo',
        'Jalan Taman Surya Boulevard',
        'Jalan Bumi Cengkareng Indah',
        'Jalan Pedongkelan Raya',
        'Jalan Bambu Larangan',
        'Jalan Kemuning Raya',
        'Jalan Bangun Nusa Raya'
      ]),
      warehouseZones: [
        { minX: -1480, maxX: -1365, minZ: -860, maxZ: -640 },
        { minX: -1290, maxX: -1150, minZ: -710, maxZ: -590 }
      ],
      statsProp: 'voidUInfillStats'
    });
  }

  buildVoidVFabric() {
    this.buildVoidOsmFabric({
      prefix: 'voidv',
      dataset: VOID_V_OSM,
      anchorSites: VOID_V_ANCHOR_SITES,
      excludeToll: false,
      roadSeams: [
        { a: VOID_V_OSM.roads, b: VOID_J_OSM.roads, seam: SEAM_V_J },
        { a: VOID_V_OSM.roads, b: VOID_E_OSM.roads, seam: SEAM_V_E }
      ],
      waterSeams: [
        { a: VOID_V_OSM.waterways, b: VOID_J_OSM.waterways, seam: SEAM_V_J },
        { a: VOID_V_OSM.waterways, b: VOID_E_OSM.waterways, seam: SEAM_V_E }
      ],
      lampRoads: [
        'Jalan Jampea',
        'Jalan Yos Sudarso',
        'Jalan Raya Cilincing Koja',
        'Jalan Enggano',
        'Jalan Raya Pelabuhan',
        'Jalan Sulawesi',
        'Jalan Deli',
        'Jalan Warakas Raya',
        'Jalan Tol Akses Tanjung Priok'
      ],
      treeRoadNames: ['Jalan Enggano', 'Jalan Yos Sudarso', 'Jalan Jampea'],
      treeWaterRegex: /Sunter|Kali/,
      statsProp: 'voidVOsmStats'
    });
  }

  buildVoidVInfill() {
    this.buildVoidDenseInfill({
      prefix: 'voidv',
      dataset: VOID_V_OSM,
      clipBox: VOID_V_CLIP_BOX,
      insideFn: (x, z, r) => z - r > getJakartaShorelineZ(x) + 8,
      anchorSites: VOID_V_ANCHOR_SITES,
      legacyRects: VOID_V_LEGACY_RECTS,
      landmarkIds: ['tanjung-priok'],
      borderBuffers: { left: 12, right: 12, top: 8, bottom: 12 },
      shophouseRoads: new Set([
        'Jalan Jampea',
        'Jalan Yos Sudarso',
        'Jalan Raya Cilincing Koja',
        'Jalan Enggano',
        'Jalan Raya Pelabuhan',
        'Jalan Sulawesi',
        'Jalan Deli',
        'Jalan Warakas Raya'
      ]),
      warehouseZones: [
        { minX: 1020, maxX: 1220, minZ: -1260, maxZ: -1125 }
      ],
      statsProp: 'voidVInfillStats'
    });
  }

  buildVoidNInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const roadSegments = [];
    VOID_N_OSM.roads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        roadSegments.push({
          ax: road.points[i][0],
          az: road.points[i][1],
          bx: road.points[i + 1][0],
          bz: road.points[i + 1][1],
          halfWidth: road.width * 0.5,
          way: road
        });
      }
    });

    const waterSegments = [];
    VOID_N_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidNWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    const isInsideWaterBody = (x, z, margin) => VOID_N_OSM.waterBodies.some((body) => {
      let inside = false;
      const points = body.points;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, zi] = points[i];
        const [xj, zj] = points[j];
        const intersects = (zi > z) !== (zj > z) &&
          x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
        if (intersects) inside = !inside;
      }
      if (inside) return true;
      if (margin <= 0) return false;
      return points.some(([px, pz]) => Math.hypot(px - x, pz - z) <= margin);
    });

    const legacyRects = VOID_N_LEGACY_RECTS;
    const insideRects = (rects, x, z, margin) => rects.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );
    const landmarkGuards = [
      'menara-saidah',
      'stasiun-jatinegara',
      'jakarta-international-velodrome',
      'wisma-atlet-kemayoran'
    ].map((id) => JAKARTA_LANDMARKS.find((l) => l.id === id).position);

    // Ruko berdiri di tepi koridornya sendiri; segmen koridor lain tetap
    // memblokir. Buffer 12 unit menjaga seam N-core (x=317), N-F (x=960),
    // dan N-J (z=-615); tepi selatan z=560 tanpa seam cukup margin klip 4.
    // Bangunan core OSM berhenti di x=317, jadi buffer seam sekaligus
    // menutup jalan/rel core yang menjorok ke band.
    const isBlocked = (x, z, radius, ignoreRoadNames) => {
      for (const s of roadSegments) {
        const pad = ignoreRoadNames && ignoreRoadNames.has(s.way.name)
          ? s.halfWidth + radius - 2
          : s.halfWidth + radius + 1;
        if (distanceToSegment(x, z, s) < pad) return true;
      }
      if (isNearVoidNWater(x, z)) return true;
      if (isInsideWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (this.isInsideVoidNAnchorSite(x, z)) return true;
      if (insideRects(legacyRects, x, z, radius * 0.5)) return true;
      for (const guard of landmarkGuards) {
        if (Math.hypot(x - guard[0], z - guard[2]) < 30) return true;
      }
      if (x - radius < VOID_N_CLIP_BOX.minX + 12 || x + radius > VOID_N_CLIP_BOX.maxX - 12) return true;
      if (z - radius < SEAM_N_J.value + 12) return true;
      if (z + radius > VOID_N_CLIP_BOX.maxZ - 4) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Perintis Kemerdekaan',
      'Jalan Benyamin Sueb',
      'Jalan Percetakan Negara',
      "Jalan K. Haji Abdul Syafi'ie",
      'Jalan Salemba Raya',
      'Jalan Angkasa Raya',
      'Jalan Yos Sudarso',
      'Jalan Jenderal Ahmad Yani',
      'Jalan Dokter Saharjo',
      'Jalan Pemuda',
      'Jalan Pramuka'
    ]);
    const shophouseWaysByName = new Map();
    VOID_N_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreRoadNames) => {
      visitChain(chain, 5.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 6.8 + (1 - hash) * 1.8;
          const d = 4.8 + hash * 1.2;
          const h = 8.5 + hash * 4.2;
          const roadPad = 1.0;
          const px = bx + nx * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const pz = bz + nz * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreRoadNames) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.6 + hash * 0.6;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, shophouseRoads));
    });

    const warehouseZones = [
      // W1 Rawasari: gudang ringan kawasan percetakan, kantong antara
      // koridor Ahmad Yani dan Percetakan Negara.
      { minX: 680, maxX: 820, minZ: -40, maxZ: 120, stepX: 28, stepZ: 26 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      const stepX = 14;
      const stepZ = 14;
      for (let x = zone.minX; x <= zone.maxX; x += stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 13 + hash * 4;
          const d = 15 + (1 - hash) * 4;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.5;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 1.5;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialStep = 13;
    const subOffsets = [
      [-3.5, -3.5],
      [0, -3.5],
      [3.5, -3.5],
      [-3.5, 3.5],
      [0, 3.5],
      [3.5, 3.5]
    ];
    for (let x = VOID_N_CLIP_BOX.minX + 6; x <= VOID_N_CLIP_BOX.maxX - 6; x += residentialStep) {
      for (let z = VOID_N_CLIP_BOX.minZ + 6; z <= VOID_N_CLIP_BOX.maxZ - 6; z += residentialStep) {
        for (let s = 0; s < subOffsets.length; s++) {
          const [ox, oz] = subOffsets[s];
          const hash = Math.abs(Math.sin((x + ox) * 12.9898 + (z + oz) * 78.233 + s * 3.7));
          const w = 4.6 + hash * 1.6;
          const d = 5.0 + (1 - hash) * 1.6;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + ox + (hash - 0.5) * 0.6;
          const pz = z + oz + (((hash * 7.31) % 1) - 0.5) * 0.6;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.4 + hash * 0.7;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    }

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidn-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidn-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidn-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidn-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voidn-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidn-night-windows'
    );

    this.voidNInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  buildVoidMInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const roadSegments = [];
    VOID_M_OSM.roads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        roadSegments.push({
          ax: road.points[i][0],
          az: road.points[i][1],
          bx: road.points[i + 1][0],
          bz: road.points[i + 1][1],
          halfWidth: road.width * 0.5,
          way: road
        });
      }
    });

    const waterSegments = [];
    VOID_M_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidMWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    const isInsideWaterBody = (x, z, margin) => VOID_M_OSM.waterBodies.some((body) => {
      let inside = false;
      const points = body.points;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, zi] = points[i];
        const [xj, zj] = points[j];
        const intersects = (zi > z) !== (zj > z) &&
          x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
        if (intersects) inside = !inside;
      }
      if (inside) return true;
      if (margin <= 0) return false;
      return points.some(([px, pz]) => Math.hypot(px - x, pz - z) <= margin);
    });

    const transitReservations = [VOID_M_PR_PLOT, VOID_M_PR_DRIVEWAY].map(({ x, z, w, d }) => [
      x - w / 2, x + w / 2, z - d / 2, z + d / 2
    ]);
    const insideRects = (rects, x, z, margin) => rects.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Ruko berdiri di tepi koridornya sendiri; segmen koridor lain tetap
    // memblokir. Buffer 12 unit menjaga seam L-M (z=960) dan M-G (z=1.375)
    // agar infill tidak menjahit kedua sisi seam secara visual.
    const isBlocked = (x, z, radius, ignoreRoadNames) => {
      for (const s of roadSegments) {
        const pad = ignoreRoadNames && ignoreRoadNames.has(s.way.name)
          ? s.halfWidth + radius - 2
          : s.halfWidth + radius + 1;
        if (distanceToSegment(x, z, s) < pad) return true;
      }
      if (isNearVoidMWater(x, z)) return true;
      if (isInsideWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (this.isInsideVoidMAnchorSite(x, z)) return true;
      if (insideRects(transitReservations, x, z, radius * 0.5)) return true;
      if (x - radius < VOID_M_CLIP_BOX.minX + 4 || x + radius > VOID_M_CLIP_BOX.maxX - 4) return true;
      if (z - radius < SEAM_LM.value + 12) return true;
      if (z + radius > SEAM_MG.value - 12) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Raya Jati Makmur',
      'Jalan Jati Waringin',
      'Jalan Pondok Gede',
      'Jalan Kemang Sari Raya',
      'Jalan Hankam Raya',
      'Jalan Raya Jatikramat',
      'Jalan Lubang Buaya Raya',
      'Jalan Sejati Raya',
      'Jalan Klamono'
    ]);
    const shophouseWaysByName = new Map();
    VOID_M_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreRoadNames) => {
      visitChain(chain, 5.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 6.8 + (1 - hash) * 1.8;
          const d = 4.8 + hash * 1.2;
          const h = 8.5 + hash * 4.2;
          const roadPad = 1.0;
          const px = bx + nx * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const pz = bz + nz * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreRoadNames) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.6 + hash * 0.6;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, shophouseRoads));
    });

    const warehouseZones = [
      // W1 Jatiwaringin barat: gudang ringan di kantong antara koridor
      // Jati Waringin dan badan air Kalibaru.
      { minX: 1000, maxX: 1090, minZ: 1000, maxZ: 1072, stepX: 28, stepZ: 26 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      const stepX = 14;
      const stepZ = 14;
      for (let x = zone.minX; x <= zone.maxX; x += stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 13 + hash * 3;
          const d = 14 + (1 - hash) * 4;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.5;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 1.5;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // R1 Jatiwaringin utara: rumah di timur koridor Jati Waringin.
      { minX: 1120, maxX: 1330, minZ: 975, maxZ: 1110, step: 13 },
      // R2 Klamono utara: kampung antara Jalan Klamono dan clip utara.
      { minX: 1320, maxX: 1450, minZ: 972, maxZ: 1060, step: 13 },
      // R3 Jatikramat utara: permukiman di utara Jalan Raya Jatikramat.
      { minX: 1440, maxX: 1790, minZ: 972, maxZ: 1110, step: 13 },
      // R4 Bumi Jatiwaringin: kantong rumah di barat Jalan Raya Jati Makmur.
      { minX: 1100, maxX: 1360, minZ: 1090, maxZ: 1210, step: 13 },
      // R5 Jati Makmur tengah: rumah petak antara Kemang Sari dan Jatikramat.
      { minX: 1350, maxX: 1690, minZ: 1100, maxZ: 1220, step: 13 },
      // R6 Ratna utara: permukiman tepi barat Jalan Dokter Ratna.
      { minX: 1680, maxX: 1795, minZ: 1100, maxZ: 1220, step: 13 },
      // R7 Jatikramat selatan: kampung di selatan Jalan Raya Jatikramat.
      { minX: 1560, maxX: 1795, minZ: 1200, maxZ: 1365, step: 13 },
      // R8 Hankam selatan: rumah di timur Jalan Hankam Raya.
      { minX: 1330, maxX: 1560, minZ: 1220, maxZ: 1365, step: 13 },
      // R9 Pinang Ranti timur: permukiman antara Pondok Gede dan Pasar Gardu.
      { minX: 1030, maxX: 1210, minZ: 1200, maxZ: 1365, step: 13 },
      // R10 Pasar Gardu utara: kantong rumah di barat Jalan Pondok Gede.
      { minX: 970, maxX: 1035, minZ: 1230, maxZ: 1300, step: 13 },
      // R11 Pondok Gede selatan: rumah petak di selatan koridor utama.
      { minX: 1190, maxX: 1340, minZ: 1260, maxZ: 1365, step: 13 },
      // R12 Jati Makmur tenggara: kampung di selatan Jalan Raya Jati Makmur.
      { minX: 965, maxX: 1130, minZ: 1070, maxZ: 1220, step: 13 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      const step = 3.8;
      for (let x = zone.minX; x <= zone.maxX; x += step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 4.8 + hash * 1.8;
          const d = 5.2 + (1 - hash) * 1.8;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.4;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.4;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.4 + hash * 0.7;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidm-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidm-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidm-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidm-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voidm-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidm-night-windows'
    );

    this.voidMInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

    buildVoidMTransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE PINANG RANTI
    // Lahan sudah direservasi infill lewat VOID_M_PR_PLOT; driveway menyentuh
    // Jalan Gatotkaca Dirgantara II di sisi timur laut.
    // =========================================================================
    const prCenterX = VOID_M_PR_PLOT.x;
    const prCenterZ = VOID_M_PR_PLOT.z;
    makeBox(VOID_M_PR_PLOT.w, 0.35, VOID_M_PR_PLOT.d, prCenterX, 0.175, prCenterZ);

    makeBox(
      VOID_M_PR_DRIVEWAY.w + 0.5,
      0.32,
      VOID_M_PR_DRIVEWAY.d,
      VOID_M_PR_DRIVEWAY.x,
      0.16,
      VOID_M_PR_DRIVEWAY.z
    );

    const bayCount = 8;
    const bayWidth = 2.6;
    const bayStartX = prCenterX - (bayCount * bayWidth) / 2;
    const bayCenterZ = prCenterZ - 4;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    [prCenterX - 9, prCenterX + 9].forEach((sx) => {
      const sz = prCenterZ + 3.5;
      const halfW = 4.5;
      const halfD = 1.6;
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, steelGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(0.25, 2.85, 0.25, sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5), 0, steelGeos);
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    makeBox(0.3, 3.75, 0.3, prCenterX + 12, 1.875, prCenterZ, 0, steelGeos);
    makeBox(4.4, 1.6, 0.24, prCenterX + 12, 3.55, prCenterZ, 0, signGeos);

    // Enam pohon di dalam batas plaza agar tidak menembus massa infill di luar.
    [
      { x: prCenterX - 11.5, z: prCenterZ - 8, scale: 0.92 },
      { x: prCenterX, z: prCenterZ - 8, scale: 0.98 },
      { x: prCenterX + 11.5, z: prCenterZ - 8, scale: 1.0 },
      { x: prCenterX - 11.5, z: prCenterZ + 8, scale: 0.9 },
      { x: prCenterX, z: prCenterZ + 8, scale: 1.02 },
      { x: prCenterX + 11.5, z: prCenterZ + 8, scale: 0.94 }
    ].forEach((tree) => treePositions.push(tree));

    const bollardCount = 8;
    const bollardInsetX = VOID_M_PR_PLOT.w * 0.5 - 1.6;
    const bollardInsetZ = VOID_M_PR_PLOT.d * 0.5 - 1.4;
    for (let i = 0; i < bollardCount; i++) {
      const bx = prCenterX + (i < bollardCount / 2 ? -bollardInsetX : bollardInsetX);
      const bz = prCenterZ + ((i % 4) / 3 - 0.5) * 2 * bollardInsetZ;
      makeBox(0.18, 1.3, 0.18, bx, 0.85, bz, 0, steelGeos);
      makeBox(0.34, 0.22, 0.34, bx, 1.55, bz, 0, signGeos);
    }

    // =========================================================================
    // 2. ENAM FEEDER HALTE
    // Terminal Pinang Ranti memakai akses Tahap 2 karena Jalan Pondok Gede di
    // depan terminal berada di dalam tapak Pasar Gardu. Lima halte lain
    // menempel koridor OSM di luar seluruh tapak anchor.
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte Universitas Krisnadwipayana', shortName: 'Universitas Krisnadwipayana', road: 'Jalan Jati Waringin', near: [1245, 971], side: -1 },
      { name: 'Halte Terminal Pinang Ranti', shortName: 'Terminal Pinang Ranti', link: VOID_M_TERMINAL_LINK, t: 0.6, side: -1 },
      { name: 'Halte Pasar Gardu', shortName: 'Pasar Gardu', road: 'Jalan Bacang', near: [1043, 1332], side: -1 },
      { name: 'Halte Kecamatan Pondok Gede', shortName: 'Kecamatan Pondok Gede', road: 'Jalan Raya Jati Makmur', near: [1330, 1278], side: -1 },
      { name: 'Halte Puskesmas Jati Makmur', shortName: 'Puskesmas Jati Makmur', road: 'Jalan Pulau Tanabala', near: [1485, 1142], side: -1 },
      { name: 'Halte Kelurahan Jatimakmur', shortName: 'Kelurahan Jatimakmur', road: 'Jalan Raya Jati Makmur', near: [1510, 1255], side: 1 }
    ];

    const roadNetwork = VOID_M_OSM.roads;
    const findRoadPoint = (roadName, near) => {
      let best = null;
      roadNetwork.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      let hx;
      let hz;
      let angle;
      if (spec.link) {
        const [start, end] = spec.link;
        const dx = end[0] - start[0];
        const dz = end[1] - start[1];
        angle = Math.atan2(dx, dz);
        const cx = start[0] + dx * spec.t;
        const cz = start[1] + dz * spec.t;
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        hx = cx + nx * 6 * spec.side;
        hz = cz + nz * 6 * spec.side;
      } else {
        const road = findRoadPoint(spec.road, spec.near);
        if (!road) return;
        angle = road.angle;
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        const offset = road.width * 0.5 - 0.2;
        hx = road.x + nx * offset * spec.side;
        hz = road.z + nz * offset * spec.side;
      }

      makeBox(2.6, 0.7, 12, hx, 0.35, hz, angle);
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, angle);

      makeBox(0.7, 0.45, 3.6, hx - Math.cos(angle) * 0.35, 0.925, hz + Math.sin(angle) * 0.35, angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, angle, signGeos);

      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidm-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidm-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidm-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voidm-transit-tree-trunks';
      foliageMesh.name = 'voidm-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidMTransitLabels = [
      {
        name: 'Park and Ride Pinang Ranti',
        shortName: 'P&R Pinang Ranti',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidMTransitStats = {
      parkAndRide: 'Park and Ride Pinang Ranti',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      gardenLights: bollardCount,
      drawCalls: 5
    };
  }

  /**
   * Void K Tahap 3 — infill urban fabric Cakung–Penggilingan–Ujung Menteng–
   * Pulo Gebang.
   *
   * 1. Rumah kampung dan perumahan di sepuluh kantong antara Cakung dan
   *    Pulo Gebang.
   * 2. Ruko menyusur tiga belas koridor OSM, kedua sisi jalan.
   * 3. Gudang ringan di klaster Cakung Tengah dan Penggilingan.
   * 4. Lima InstancedMesh plus jendela malam; enam draw call tanpa PointLight.
   */
  buildVoidKInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const waterSegments = [];
    VOID_K_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidKWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    const insideRects = (rects, x, z, margin) => rects.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    const prRects = [VOID_K_PR_PLOT, VOID_K_PR_DRIVEWAY].map(({ x, z, w, d }) => [
      x - w / 2, x + w / 2, z - d / 2, z + d / 2
    ]);

    const isBlocked = (x, z, radius, ignoreRoadNames) => {
      if (ignoreRoadNames) {
        for (const s of this.getVoidKRoadSegments()) {
          const pad = ignoreRoadNames.has(s.way.name) ? s.halfWidth + radius - 2 : s.halfWidth + radius + 1;
          if (distanceToSegment(x, z, s) < pad) return true;
        }
      } else if (this.isNearVoidKRoad(x, z, radius + 2)) {
        return true;
      }
      if (isNearVoidKWater(x, z)) return true;
      if (this.isInsideVoidKWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (this.isInsideVoidKAnchorSite(x, z)) return true;
      if (insideRects(VOID_K_LEGACY_INFILL_RECTS, x, z, radius * 0.5)) return true;
      if (insideRects(prRects, x, z, radius * 0.5)) return true;
      if (distanceToCikarangRail(x, z) < 16 + radius) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Bekasi Raya',
      'Jalan Sultan Agung',
      'Jalan I Gusti Ngurah Rai',
      'Jalan Tipar Cakung',
      'Jalan Jakarta Garden City Boulevard',
      'Jalan Harapan Indah Bulevar',
      'Jalan Valeria Boulevard',
      'Jalan Bintara Raya',
      'Jalan Rawa Bebek',
      'Jalan Syech Nawawi Al Bantani',
      'Jalan Menteng Niaga',
      'Jalan Balai Rakyat',
      'Jalan Metland Ujung Menteng'
    ]);
    const shophouseWaysByName = new Map();
    VOID_K_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreRoadNames) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0;
          const d = 5.2 + hash * 1.5;
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreRoadNames) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, shophouseRoads));
    });

    const warehouseZones = [
      // W1 Cakung Tengah: gudang ringan di selatan koridor Bekasi Raya.
      { minX: 1580, maxX: 1780, minZ: -470, maxZ: -360, stepX: 18, stepZ: 18 },
      // W2 Penggilingan: gudang kecil di tepi Jakarta Garden City.
      { minX: 1760, maxX: 1990, minZ: -470, maxZ: -360, stepX: 18, stepZ: 18 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 15 + hash * 4;
          const d = 16 + (1 - hash) * 5;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 2;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 2;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // R1 Cakung Barat: kampung padat di utara koridor Bekasi Raya.
      { minX: 1330, maxX: 1600, minZ: -470, maxZ: -150, step: 4.8 },
      // R2 Cakung Tengah: permukiman antara Bekasi Raya dan Rawa Malang.
      { minX: 1580, maxX: 1780, minZ: -470, maxZ: -320, step: 4.8 },
      // R3 Rawa Malang: rumah di barat Situ Rawa Rorotan.
      { minX: 1760, maxX: 1995, minZ: -470, maxZ: -320, step: 4.8 },
      // R4 Penggilingan: permukiman di selatan Jakarta Garden City.
      { minX: 1580, maxX: 1850, minZ: -330, maxZ: -150, step: 4.8 },
      // R5 Tipar Cakung: kantong rumah di barat laut Pasar Ujung Menteng.
      { minX: 1840, maxX: 1995, minZ: -330, maxZ: -150, step: 4.8 },
      // R6 Cakung Selatan: rumah di barat Kolam Cakung.
      { minX: 1700, maxX: 1995, minZ: -250, maxZ: -150, step: 4.8 },
      // R7 Ujung Menteng Barat: rumah di barat Jalan I Gusti Ngurah Rai.
      { minX: 1995, maxX: 2145, minZ: -470, maxZ: -100, step: 4.8 },
      // R8 Ujung Menteng Timur: permukiman di timur koridor utama.
      { minX: 1995, maxX: 2145, minZ: -120, maxZ: 120, step: 4.8 },
      // R9 Pulo Gebang Timur: rumah di timur Terminal Pulo Gebang.
      { minX: 1995, maxX: 2145, minZ: 100, maxZ: 340, step: 4.8 },
      // R10 Pulo Gebang Utara: kampung di utara koridor I Gusti Ngurah Rai.
      { minX: 1995, maxX: 2145, minZ: 320, maxZ: 560, step: 4.8 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidk-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidk-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidk-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidk-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voidk-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidk-night-windows'
    );

    this.voidKInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Void L Tahap 4: transit kawasan Cipinang Melayu–Pondok Kelapa.
   *
   * 1. Park-and-Ride Cipinang Melayu pada lahan 30x18 yang sudah dipesan infill.
   * 2. Enam feeder halte: tiga gerbang anchor dan tiga simpul kawasan.
   * 3. Lima draw call, papan menyala malam, tanpa PointLight baru.
   */
  buildVoidLTransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE CIPINANG MELAYU
    // Lahan sudah direservasi infill lewat VOID_L_PR_PLOT; driveway menyentuh
    // tepi barat Jalan Haji Naman.
    // =========================================================================
    const prCenterX = VOID_L_PR_PLOT.x;
    const prCenterZ = VOID_L_PR_PLOT.z;
    makeBox(VOID_L_PR_PLOT.w, 0.35, VOID_L_PR_PLOT.d, prCenterX, 0.175, prCenterZ);

    makeBox(
      VOID_L_PR_DRIVEWAY.w + 1,
      0.32,
      VOID_L_PR_DRIVEWAY.d,
      VOID_L_PR_DRIVEWAY.x + 0.5,
      0.16,
      VOID_L_PR_DRIVEWAY.z
    );

    const bayCount = 8;
    const bayWidth = 2.6;
    const bayStartX = prCenterX - (bayCount * bayWidth) / 2;
    const bayCenterZ = prCenterZ - 4;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    [prCenterX - 9, prCenterX + 9].forEach((sx) => {
      const sz = prCenterZ + 3.5;
      const halfW = 4.5;
      const halfD = 1.6;
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, steelGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(0.25, 2.85, 0.25, sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5), 0, steelGeos);
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    makeBox(0.3, 3.75, 0.3, prCenterX + 12, 1.875, prCenterZ, 0, steelGeos);
    makeBox(4.4, 1.6, 0.24, prCenterX + 12, 3.55, prCenterZ, 0, signGeos);

    // Enam pohon di dalam batas plaza agar tidak menembus massa infill di luar.
    [
      { x: prCenterX - 11.5, z: prCenterZ - 8, scale: 0.92 },
      { x: prCenterX, z: prCenterZ - 8, scale: 0.98 },
      { x: prCenterX + 11.5, z: prCenterZ - 8, scale: 1.0 },
      { x: prCenterX - 11.5, z: prCenterZ + 8, scale: 0.9 },
      { x: prCenterX, z: prCenterZ + 8, scale: 1.02 },
      { x: prCenterX + 11.5, z: prCenterZ + 8, scale: 0.94 }
    ].forEach((tree) => treePositions.push(tree));

    const bollardCount = 8;
    const bollardInsetX = VOID_L_PR_PLOT.w * 0.5 - 1.6;
    const bollardInsetZ = VOID_L_PR_PLOT.d * 0.5 - 1.4;
    for (let i = 0; i < bollardCount; i++) {
      const bx = prCenterX + (i < bollardCount / 2 ? -bollardInsetX : bollardInsetX);
      const bz = prCenterZ + ((i % 4) / 3 - 0.5) * 2 * bollardInsetZ;
      makeBox(0.18, 1.3, 0.18, bx, 0.85, bz, 0, steelGeos);
      makeBox(0.34, 0.22, 0.34, bx, 1.55, bz, 0, signGeos);
    }

    // =========================================================================
    // 2. ENAM FEEDER HALTE
    // Tiga di gerbang anchor, tiga di simpul kawasan. Titik sudah diaudit agar
    // peron tidak menembus tapak anchor, waterway, atau badan air.
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte Universitas Borobudur', shortName: 'Universitas Borobudur', road: 'Jalan Inspeksi Tarum Barat', near: [1110.6, 713.4], side: 1 },
      { name: 'Halte RS Harum Sisma Medika', shortName: 'RS Harum', road: 'Jalan Inspeksi Tarum Barat', near: [1177.3, 737.1], side: 1 },
      { name: 'Halte Puskesmas Duren Sawit', shortName: 'Puskesmas Duren Sawit', road: 'Jalan Haji Dogol', near: [1228.3, 698.1], side: -1 },
      { name: 'Halte Jati Waringin', shortName: 'Jati Waringin', road: 'Jalan Jati Waringin', near: [1215.1, 819.7], side: -1 },
      { name: 'Halte Radin Inten II', shortName: 'Radin Inten II', road: 'Jalan Radin Inten II', near: [1387.8, 647.4], side: -1 },
      { name: 'Halte Pondok Kelapa Timur', shortName: 'Pondok Kelapa Timur', road: 'Jalan Pondok Kelapa Timur', near: [1595.1, 680.2], side: -1 }
    ];

    const roadNetwork = VOID_L_OSM.roads;
    const findRoadPoint = (roadName, near) => {
      let best = null;
      roadNetwork.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      makeBox(2.6, 0.7, 12, hx, 0.35, hz, road.angle);
      const cosA = Math.cos(road.angle);
      const sinA = Math.sin(road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle);

      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.925, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidl-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidl-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidl-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voidl-transit-tree-trunks';
      foliageMesh.name = 'voidl-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidLTransitLabels = [
      {
        name: 'Park and Ride Cipinang Melayu',
        shortName: 'P&R Cipinang Melayu',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidLTransitStats = {
      parkAndRide: 'Park and Ride Cipinang Melayu',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      gardenLights: bollardCount,
      drawCalls: 5
    };
  }

  /**
   * Void K Tahap 4: transit kawasan Cakung–Ujung Menteng.
   *
   * 1. Park-and-Ride Ujung Menteng pada lahan 30x18 yang sudah dipesan infill.
   * 2. Enam feeder halte: tiga gerbang anchor dan tiga simpul kawasan.
   * 3. Lima draw call, papan menyala malam, tanpa PointLight baru.
   */
  buildVoidKTransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE UJUNG MENTENG
    // Lahan sudah direservasi infill lewat VOID_K_PR_PLOT; apron menyentuh
    // tepi selatan Jalan Satria Raya.
    // =========================================================================
    const prCenterX = VOID_K_PR_PLOT.x;
    const prCenterZ = VOID_K_PR_PLOT.z;
    makeBox(VOID_K_PR_PLOT.w, 0.35, VOID_K_PR_PLOT.d, prCenterX, 0.175, prCenterZ);

    makeBox(
      VOID_K_PR_DRIVEWAY.w,
      0.32,
      VOID_K_PR_DRIVEWAY.d + 1,
      VOID_K_PR_DRIVEWAY.x,
      0.16,
      VOID_K_PR_DRIVEWAY.z - 0.5
    );

    const bayCount = 8;
    const bayWidth = 2.6;
    const bayStartX = prCenterX - (bayCount * bayWidth) / 2;
    const bayCenterZ = prCenterZ - 4;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    [prCenterX - 9, prCenterX + 9].forEach((sx) => {
      const sz = prCenterZ + 3.5;
      const halfW = 4.5;
      const halfD = 1.6;
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, steelGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(0.25, 2.85, 0.25, sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5), 0, steelGeos);
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    makeBox(0.3, 3.75, 0.3, prCenterX + 12, 1.875, prCenterZ, 0, steelGeos);
    makeBox(4.4, 1.6, 0.24, prCenterX + 12, 3.55, prCenterZ, 0, signGeos);

    // Enam pohon di dalam batas plaza agar tidak menembus massa infill di luar.
    [
      { x: prCenterX - 11.5, z: prCenterZ - 8, scale: 0.92 },
      { x: prCenterX, z: prCenterZ - 8, scale: 0.98 },
      { x: prCenterX + 11.5, z: prCenterZ - 8, scale: 1.0 },
      { x: prCenterX - 11.5, z: prCenterZ + 8, scale: 0.9 },
      { x: prCenterX, z: prCenterZ + 8, scale: 1.02 },
      { x: prCenterX + 11.5, z: prCenterZ + 8, scale: 0.94 }
    ].forEach((tree) => treePositions.push(tree));

    const bollardCount = 8;
    const bollardInsetX = VOID_K_PR_PLOT.w * 0.5 - 1.6;
    const bollardInsetZ = VOID_K_PR_PLOT.d * 0.5 - 1.4;
    for (let i = 0; i < bollardCount; i++) {
      const bx = prCenterX + (i < bollardCount / 2 ? -bollardInsetX : bollardInsetX);
      const bz = prCenterZ + ((i % 4) / 3 - 0.5) * 2 * bollardInsetZ;
      makeBox(0.18, 1.3, 0.18, bx, 0.85, bz, 0, steelGeos);
      makeBox(0.34, 0.22, 0.34, bx, 1.55, bz, 0, signGeos);
    }

    // =========================================================================
    // 2. ENAM FEEDER HALTE
    // Tiga di gerbang anchor, tiga di simpul kawasan. Titik sudah diaudit agar
    // peron tidak menembus tapak anchor, waterway, atau badan air.
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte Pasar Cakung', shortName: 'Pasar Cakung', road: 'Jalan Tipar Cakung', near: [1580.924, -206.31], side: 1 },
      { name: 'Halte Rusun Pinus Elok', shortName: 'Rusun Pinus Elok', road: 'Jalan Komarudin Lama', near: [1693.004, 52.013], side: 1 },
      { name: 'Halte Pasar Ujung Menteng', shortName: 'Pasar Ujung Menteng', road: 'Jalan Satria', near: [2042.781, -107.414], side: 1 },
      { name: 'Halte Penggilingan', shortName: 'Penggilingan', road: 'Jalan Jakarta Garden City', near: [1851.488, -248.956], side: 1 },
      { name: 'Halte Cakung Tengah', shortName: 'Cakung Tengah', road: 'Jalan Kayu Tinggi', near: [1780.46, -288.382], side: 1 },
      { name: 'Halte Pulo Gebang', shortName: 'Pulo Gebang', road: 'Jalan Menteng Kencana', near: [2044.718, -266.467], side: -1 }
    ];

    const roadNetwork = [...VOID_K_OSM.roads, ...VOID_F_OSM.roads];
    const findRoadPoint = (roadName, near) => {
      let best = null;
      roadNetwork.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      makeBox(2.6, 0.7, 12, hx, 0.35, hz, road.angle);
      const cosA = Math.cos(road.angle);
      const sinA = Math.sin(road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle);

      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.925, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidk-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidk-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidk-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voidk-transit-tree-trunks';
      foliageMesh.name = 'voidk-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidKTransitLabels = [
      {
        name: 'Park and Ride Ujung Menteng',
        shortName: 'P&R Ujung Menteng',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidKTransitStats = {
      parkAndRide: 'Park and Ride Ujung Menteng',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      gardenLights: bollardCount,
      drawCalls: 5
    };
  }

  getVoidERoadSegments() {
    if (!this.voidERoadSegments) {
      const segments = [];
      VOID_E_OSM.roads.forEach((road) => {
        for (let i = 0; i < road.points.length - 1; i++) {
          segments.push({
            ax: road.points[i][0],
            az: road.points[i][1],
            bx: road.points[i + 1][0],
            bz: road.points[i + 1][1],
            halfWidth: road.width * 0.5,
            way: road
          });
        }
      });
      this.voidERoadSegments = segments;
    }
    return this.voidERoadSegments;
  }

  isNearVoidERoad(x, z, clearance = 12) {
    for (const s of this.getVoidERoadSegments()) {
      const pad = clearance + s.halfWidth;
      if (
        x < Math.min(s.ax, s.bx) - pad || x > Math.max(s.ax, s.bx) + pad ||
        z < Math.min(s.az, s.bz) - pad || z > Math.max(s.az, s.bz) + pad
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < pad) return true;
    }
    return false;
  }

  getVoidFRoadSegments() {
    if (!this.voidFRoadSegments) {
      const segments = [];
      VOID_F_OSM.roads.forEach((road) => {
        for (let i = 0; i < road.points.length - 1; i++) {
          segments.push({
            ax: road.points[i][0],
            az: road.points[i][1],
            bx: road.points[i + 1][0],
            bz: road.points[i + 1][1],
            halfWidth: road.width * 0.5,
            way: road
          });
        }
      });
      this.voidFRoadSegments = segments;
    }
    return this.voidFRoadSegments;
  }

  /**
   * Void L Tahap 3: infill urban fabric Cipinang Melayu–Pondok Kelapa.
   *
   * 1. Ruko dua sisi di sembilan koridor jalan OSM.
   * 2. Rumah kampung di dua belas zona permukiman.
   * 3. Klaster gudang ringan di tepi barat Jalan Raya Kalimalang.
   * 4. Mask jalan, kali, badan air, enam anchor, lahan P&R, dan pita seam F-L.
   * Total: lima InstancedMesh massa + jendela malam = 6 draw call.
   */
  buildVoidLInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const roadSegments = [];
    VOID_L_OSM.roads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        roadSegments.push({
          ax: road.points[i][0],
          az: road.points[i][1],
          bx: road.points[i + 1][0],
          bz: road.points[i + 1][1],
          halfWidth: road.width * 0.5,
          way: road
        });
      }
    });

    const waterSegments = [];
    VOID_L_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidLWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    const isInsideWaterBody = (x, z, margin) => VOID_L_OSM.waterBodies.some((body) => {
      let inside = false;
      const points = body.points;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, zi] = points[i];
        const [xj, zj] = points[j];
        const intersects = (zi > z) !== (zj > z) &&
          x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
        if (intersects) inside = !inside;
      }
      if (inside) return true;
      if (margin <= 0) return false;
      return points.some(([px, pz]) => Math.hypot(px - x, pz - z) <= margin);
    });

    const transitReservations = [VOID_L_PR_PLOT, VOID_L_PR_DRIVEWAY].map(({ x, z, w, d }) => [
      x - w / 2, x + w / 2, z - d / 2, z + d / 2
    ]);
    const insideRects = (rects, x, z, margin) => rects.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Ruko berdiri di tepi koridornya sendiri; segmen koridor lain tetap
    // memblokir. Pita seam F-L dijaga 12 unit agar tidak menembus infill Void F.
    const isBlocked = (x, z, radius, ignoreRoadNames) => {
      for (const s of roadSegments) {
        const pad = ignoreRoadNames && ignoreRoadNames.has(s.way.name)
          ? s.halfWidth + radius - 2
          : s.halfWidth + radius + 1;
        if (distanceToSegment(x, z, s) < pad) return true;
      }
      if (isNearVoidLWater(x, z)) return true;
      if (isInsideWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (this.isInsideVoidLAnchorSite(x, z)) return true;
      if (insideRects(transitReservations, x, z, radius * 0.5)) return true;
      if (z - radius < SEAM_FL.value + 12) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Laksamana Malahayati',
      'Jalan Raya Kalimalang',
      'Jalan Jati Waringin',
      'Jalan Radin Inten II',
      'Jalan Jati Utama Raya',
      'Jalan Swadaya Raya',
      'Jalan Pondok Kelapa Timur',
      'Jalan Bintara Jaya',
      'Jalan Taman Duren Sawit'
    ]);
    const shophouseWaysByName = new Map();
    VOID_L_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreRoadNames) => {
      visitChain(chain, 5.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 6.8 + (1 - hash) * 1.8;
          const d = 4.8 + hash * 1.2;
          const h = 8.5 + hash * 4.2;
          const roadPad = 1.0;
          const px = bx + nx * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const pz = bz + nz * (roadWidth * 0.5 + d * 0.5 + roadPad) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreRoadNames) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.6 + hash * 0.6;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, shophouseRoads));
    });

    const warehouseZones = [
      // W1 Cipinang Melayu barat: gudang ringan di tepi barat Kalimalang.
      { minX: 970, maxX: 1060, minZ: 780, maxZ: 820, stepX: 28, stepZ: 26 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      const stepX = 14;
      const stepZ = 14;
      for (let x = zone.minX; x <= zone.maxX; x += stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 13 + hash * 3;
          const d = 14 + (1 - hash) * 4;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.5;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 1.5;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // R1 Cipinang Melayu selatan: kantong rumah di barat Situ Rawa Rorotan.
      { minX: 970, maxX: 1120, minZ: 820, maxZ: 955, step: 13 },
      // R2 Cipinang Melayu barat: permukiman antara Kalimalang dan waterway.
      { minX: 1040, maxX: 1240, minZ: 740, maxZ: 950, step: 13 },
      // R3 Cipinang Melayu utara: kampung tepi Jalan Pahlawan Revolusi.
      { minX: 965, maxX: 1180, minZ: 565, maxZ: 760, step: 13 },
      // R4 Duren Sawit tenggara: rumah di selatan Jalan Swadaya Raya.
      { minX: 1320, maxX: 1520, minZ: 780, maxZ: 950, step: 13 },
      // R5 Pondok Kelapa selatan: kampung antara Kalimalang dan Jati Utama.
      { minX: 1460, maxX: 1620, minZ: 760, maxZ: 940, step: 13 },
      // R6 Pondok Kelapa tenggara: permukiman tepi Jalan Pondok Kelapa Timur.
      { minX: 1550, maxX: 1740, minZ: 740, maxZ: 920, step: 13 },
      // R7 Bintara Jaya: rumah di timur Jalan Haji Naman.
      { minX: 1660, maxX: 1795, minZ: 620, maxZ: 820, step: 13 },
      // R8 Jati Utama: rumah petak di selatan Jalan Jati Utama Raya.
      { minX: 1420, maxX: 1720, minZ: 860, maxZ: 955, step: 13 },
      // R9 Jati Waringin selatan: permukiman di barat setu Jati Waringin.
      { minX: 1200, maxX: 1440, minZ: 860, maxZ: 955, step: 13 },
      // R10 Cipinang Melayu timur: kampung antara Radin Inten II dan Laut Arafuru.
      { minX: 1180, maxX: 1360, minZ: 560, maxZ: 640, step: 13 },
      // R11 Pondok Bambu: rumah di barat Jalan Radin Inten II.
      { minX: 1320, maxX: 1520, minZ: 560, maxZ: 680, step: 13 },
      // R12 Duren Sawit tengah: kantong rumah di antara koridor kolektor.
      { minX: 1220, maxX: 1540, minZ: 620, maxZ: 820, step: 13 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      const step = 3.8;
      for (let x = zone.minX; x <= zone.maxX; x += step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 4.8 + hash * 1.8;
          const d = 5.2 + (1 - hash) * 1.8;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.4;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.4;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.4 + hash * 0.7;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidl-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidl-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidl-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidl-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voidl-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidl-night-windows'
    );

    this.voidLInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

    isNearVoidFRoad(x, z, clearance = 12) {
    for (const s of this.getVoidFRoadSegments()) {
      const pad = clearance + s.halfWidth;
      if (
        x < Math.min(s.ax, s.bx) - pad || x > Math.max(s.ax, s.bx) + pad ||
        z < Math.min(s.az, s.bz) - pad || z > Math.max(s.az, s.bz) + pad
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < pad) return true;
    }
    return false;
  }

  isInsideVoidFAnchorSite(x, z) {
    return VOID_F_ANCHOR_SITES.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );
  }

  getVoidKRoadSegments() {
    if (!this.voidKRoadSegments) {
      const segments = [];
      VOID_K_OSM.roads.forEach((road) => {
        for (let i = 0; i < road.points.length - 1; i++) {
          segments.push({
            ax: road.points[i][0],
            az: road.points[i][1],
            bx: road.points[i + 1][0],
            bz: road.points[i + 1][1],
            halfWidth: road.width * 0.5,
            way: road
          });
        }
      });
      this.voidKRoadSegments = segments;
    }
    return this.voidKRoadSegments;
  }

  isNearVoidKRoad(x, z, clearance = 12) {
    for (const s of this.getVoidKRoadSegments()) {
      const pad = clearance + s.halfWidth;
      if (
        x < Math.min(s.ax, s.bx) - pad || x > Math.max(s.ax, s.bx) + pad ||
        z < Math.min(s.az, s.bz) - pad || z > Math.max(s.az, s.bz) + pad
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < pad) return true;
    }
    return false;
  }

  isInsideVoidKAnchorSite(x, z) {
    return VOID_K_ANCHOR_SITES.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );
  }

  isInsideVoidLAnchorSite(x, z) {
    return VOID_L_ANCHOR_SITES.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );
  }

  isInsideVoidMAnchorSite(x, z) {
    return VOID_M_ANCHOR_SITES.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );
  }

  isInsideVoidNAnchorSite(x, z) {
    return VOID_N_ANCHOR_SITES.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );
  }

  isInsideVoidKWaterBody(x, z, margin = 0) {
    return VOID_K_OSM.waterBodies.some((body) => {
      let inside = false;
      const points = body.points;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, zi] = points[i];
        const [xj, zj] = points[j];
        const intersects = (zi > z) !== (zj > z) &&
          x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
        if (intersects) inside = !inside;
      }
      if (inside) return true;
      if (margin <= 0) return false;
      return points.some(([px, pz]) => Math.hypot(px - x, pz - z) <= margin);
    });
  }

  /**
   * Void G Tahap 2: Jaringan jalan, tata air & infrastruktur Pasar Rebo–Ciracas–Cipayung–Cibubur.
   *
   * 1. Jalan OSM arteri/kolektor/lokal, trotoar, dan jembatan perlintasan air.
   * 2. Waterway Ci Liwung–Kali Cipinang–Kali Baru plus 15 situ/waduk sebagai polygon.
   * 3. PJU dan pohon pada koridor utama; lampu masuk pool PJU gabungan.
   * Total: sembilan draw call, tanpa PointLight baru.
   */
  buildVoidGPasarRebo() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
      // FrontSide agar air tidak dirender dua pass, sama seperti jaringan Void D/F.
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    // Tapak anchor menutupi jalan di bawahnya; hanya lampu, pohon, dan
    // jembatan yang dihindarkan agar tidak menembus slab tapak.
    const insideAnchorSite = (x, z) => this.isInsideVoidGAnchorSite(x, z);

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_G_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    // Konektor gerbang Mabes TNI Cilangkap dari Jalan Hankam Cilangkap.
    const mabesConnector = [[1204.5, 1925.2], [1276, 1949]];
    addRoadPolyline(mabesConnector, 7.5, false);

    VOID_G_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    VOID_G_OSM.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_G_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Raya Bogor',
      'Jalan Transyogi',
      'Jalan Tahi Bonar Simatupang',
      'Jalan Suprijadi',
      'Jalan Jambore Raya',
      'Jalan Mabes Hankam'
    ];
    let lampCount = 0;
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 120, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    ['Jalan Raya Bogor', 'Jalan Suprijadi', 'Jalan Jambore Raya'].forEach((name) => {
      renderedRoads.filter((road) => road.name === name).forEach((road) => {
        const rw = this.scaleOsmRoadWidth(road);
        [1, -1].forEach((side) => {
          samplePolyline(road.points, 76, (rw * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.85 + (i % 4) * 0.06);
          });
        });
      });
    });
    VOID_G_OSM.waterways
      .filter((waterway) => waterway.name === 'Kali Cipinang' || waterway.name === 'Kali Baru')
      .forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidg-tree-trunks';
      foliageMesh.name = 'voidg-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidg-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidg-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidg-water', false, false);
    mergeAndAdd(waterBodyGeos, waterMat, 'voidg-water-bodies', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidg-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidg-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidg-pju-bulbs', false, false);

    this.voidGOsmStats = {
      roads: VOID_G_OSM.roads.length,
      roadPoints: VOID_G_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_G_OSM.waterways.length,
      waterPoints: VOID_G_OSM.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterBodies: VOID_G_OSM.waterBodies.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: 1,
      drawCalls: 9
    };
  }

  /**
   * Void H Tahap 2 — jaringan jalan, tata air, dan infrastruktur
   * Pasar Minggu–Kalibata–Ragunan–Jagakarsa–Lenteng Agung.
   *
   * 1. Jalan OSM arteri/kolektor/lokal, trotoar, dan jembatan perlintasan air.
   * 2. Waterway Ciliwung–Krukut–Kali Baru Barat plus situ/waduk sebagai polygon.
   * 3. PJU dan pohon pada koridor utama; lampu masuk pool PJU gabungan.
   * Total: sembilan draw call, tanpa PointLight baru.
   */
  buildVoidHPasarMinggu() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
      // FrontSide agar air tidak dirender dua pass, sama seperti jaringan Void D/F/G.
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const insideAnchorSite = (x, z) => this.isInsideVoidHAnchorSite(x, z);

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_H_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    const seamHgRoadConnectors = collectRoadSeamConnectors(VOID_H_OSM.roads, VOID_G_OSM.roads, SEAM_HG, SEAM_ROAD_STITCH_MAX)
      .filter((connector) => !insideAnchorSite(connector.from[0], connector.from[1]) && !insideAnchorSite(connector.to[0], connector.to[1]));
    this.renderCleanSeamConnectors(seamHgRoadConnectors, roadGeos, sidewalkGeos, insideAnchorSite);

    VOID_H_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    const seamHgWaterConnectors = collectSeamConnectors(VOID_H_OSM.waterways, VOID_G_OSM.waterways, SEAM_HG, SEAM_WATER_STITCH_MAX);
    seamHgWaterConnectors.forEach((connector) => {
      const [x1, z1] = connector.from;
      const [x2, z2] = connector.to;
      const length = Math.hypot(x2 - x1, z2 - z1);
      waterGeos.push(
        makeBox(connector.width, 0.08, length + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
      );
    });

    VOID_H_OSM.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_H_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Pasar Minggu Raya',
      'Jalan Raya Ragunan',
      'Jalan Lenteng Agung Raya',
      'Jalan Tahi Bonar Simatupang',
      'Jalan Warung Jati Barat',
      'Jalan Mohamad Kafi II'
    ];
    let lampCount = 0;
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        samplePolyline(road.points, 120, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    ['Ciliwung', 'Kali Krukut'].forEach((name) => {
      VOID_H_OSM.waterways.filter((waterway) => waterway.name === name).forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });
    });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidh-tree-trunks';
      foliageMesh.name = 'voidh-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidh-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidh-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidh-water', false, false);
    mergeAndAdd(waterBodyGeos, waterMat, 'voidh-water-bodies', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidh-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidh-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidh-pju-bulbs', false, false);

    this.voidHOsmStats = {
      roads: VOID_H_OSM.roads.length,
      roadPoints: VOID_H_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_H_OSM.waterways.length,
      waterPoints: VOID_H_OSM.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterBodies: VOID_H_OSM.waterBodies.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      connectors: 0,
      seamRoads: seamHgRoadConnectors.length,
      seamWaterways: seamHgWaterConnectors.length,
      drawCalls: 9
    };
  }

  isInsideVoidHAnchorSite(x, z) {
    return VOID_H_ANCHOR_SITES.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );
  }

  getVoidHRoadSegments() {
    if (!this.voidHRoadSegments) {
      const segments = [];
      VOID_H_OSM.roads.forEach((road) => {
        for (let i = 0; i < road.points.length - 1; i++) {
          segments.push({
            ax: road.points[i][0],
            az: road.points[i][1],
            bx: road.points[i + 1][0],
            bz: road.points[i + 1][1],
            halfWidth: road.width * 0.5,
            way: road
          });
        }
      });
      this.voidHRoadSegments = segments;
    }
    return this.voidHRoadSegments;
  }

  isNearVoidHRoad(x, z, clearance = 12) {
    for (const s of this.getVoidHRoadSegments()) {
      const pad = clearance + s.halfWidth;
      if (
        x < Math.min(s.ax, s.bx) - pad || x > Math.max(s.ax, s.bx) + pad ||
        z < Math.min(s.az, s.bz) - pad || z > Math.max(s.az, s.bz) + pad
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < pad) return true;
    }
    return false;
  }

  isInsideVoidHWaterBody(x, z, margin = 6) {
    for (const body of VOID_H_OSM.waterBodies) {
      const points = body.points;
      if (pointInPolygon(x, z, points)) return true;
      for (let i = 0; i < points.length - 1; i++) {
        const ax = points[i][0];
        const az = points[i][1];
        const bx = points[i + 1][0];
        const bz = points[i + 1][1];
        const dx = bx - ax;
        const dz = bz - az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < margin) return true;
      }
    }
    return false;
  }

  /**
   * Void H Tahap 3: infill Pasar Minggu, Kalibata, Ragunan, Jagakarsa, dan
   * Lenteng Agung. Deret ruko mengikuti sepuluh koridor OSM, gudang mengisi
   * dua klaster logistik, dan rumah kampung mengisi dua belas zona. Lahan
   * P&R Pasar Minggu dipesan untuk plaza transit Tahap 4.
   */
  buildVoidHInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const waterSegments = [];
    VOID_H_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidHWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    const insideAnchorExclusion = (x, z, margin) => VOID_H_ANCHOR_SITES.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Lahan P&R Pasar Minggu dan driveway ke Jalan Raya Ragunan dipesan
    // sebelum infill agar plaza transit Tahap 4 tetap punya akses.
    const transitReservations = [
      [
        VOID_H_PR_PLOT.x - VOID_H_PR_PLOT.w / 2 - 6,
        VOID_H_PR_PLOT.x + VOID_H_PR_PLOT.w / 2 + 6,
        VOID_H_PR_PLOT.z - VOID_H_PR_PLOT.d / 2 - 6,
        VOID_H_PR_PLOT.z + VOID_H_PR_PLOT.d / 2 + 6
      ],
      [
        VOID_H_PR_DRIVEWAY.x - VOID_H_PR_DRIVEWAY.w / 2 - 4,
        VOID_H_PR_DRIVEWAY.x + VOID_H_PR_DRIVEWAY.w / 2 + 4,
        VOID_H_PR_DRIVEWAY.z - VOID_H_PR_DRIVEWAY.d / 2 - 2,
        VOID_H_PR_DRIVEWAY.z + VOID_H_PR_DRIVEWAY.d / 2 + 2
      ]
    ];
    const insideTransitReservation = (x, z, margin) => transitReservations.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Ruko berdiri di tepi koridornya sendiri; segmen milik deret memakai
    // batas lebih rapat, pola yang sama dengan infill Void C/D/E/F/G.
    const isBlocked = (x, z, radius, ignoreWays) => {
      if (ignoreWays) {
        for (const s of this.getVoidHRoadSegments()) {
          const pad = ignoreWays.has(s.way) ? s.halfWidth + radius - 2 : s.halfWidth + radius + 2;
          if (distanceToSegment(x, z, s) < pad) return true;
        }
      } else if (this.isNearVoidHRoad(x, z, radius + 2)) {
        return true;
      }
      if (isNearVoidHWater(x, z)) return true;
      if (this.isInsideVoidHWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (insideAnchorExclusion(x, z, radius * 0.5)) return true;
      if (insideTransitReservation(x, z, radius)) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Pasar Minggu Raya',
      'Jalan Lenteng Agung Raya',
      'Jalan Raya Ragunan',
      'Jalan Warung Jati Barat',
      'Jalan Mohamad Kafi II',
      'Jalan Jagakarsa',
      'Jalan Buncit Raya',
      'Jalan RA. Fadillah',
      'Jalan Kebagusan Raya',
      'Jalan Tanjung Barat'
    ]);
    const shophouseWaysByName = new Map();
    VOID_H_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreWays) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0;
          const d = 5.2 + hash * 1.5;
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreWays) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, chain.ways));
    });

    const warehouseZones = [
      // W1 Kalibata timur: gudang ringan antara Pasar Minggu dan Kalibata.
      { minX: 300, maxX: 370, minZ: 1650, maxZ: 1720, stepX: 18, stepZ: 18 },
      // W2 Pasar Minggu pasar: pergudangan pasar di selatan Jalan Pasar Minggu Raya.
      { minX: 300, maxX: 360, minZ: 1380, maxZ: 1440, stepX: 18, stepZ: 18 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 15 + hash * 4;
          const d = 16 + (1 - hash) * 5;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 2;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 2;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // R1 Pasar Minggu barat: kampung tepi Kali Krukut.
      { minX: -80, maxX: 120, minZ: 1130, maxZ: 1300, step: 5.6 },
      // R2 Pasar Minggu timur: permukiman padat di timur Jalan Pasar Minggu Raya.
      { minX: 230, maxX: 375, minZ: 1260, maxZ: 1480, step: 5.6 },
      // R3 Pejaten: kampung antara Buncit Raya dan Pasar Minggu Raya.
      { minX: 100, maxX: 260, minZ: 1130, maxZ: 1300, step: 5.6 },
      // R4 Cilandak KKO utara: permukiman tepi Jalan Cilandak KKO.
      { minX: -230, maxX: -90, minZ: 1320, maxZ: 1540, step: 5.6 },
      // R5 Cilandak KKO selatan: rumah antara Cilandak KKO dan Warung Jati Barat.
      { minX: -230, maxX: -80, minZ: 1550, maxZ: 1680, step: 5.6 },
      // R6 Kalibata: kampung di utara TMP Kalibata.
      { minX: 230, maxX: 375, minZ: 1490, maxZ: 1680, step: 5.6 },
      // R7 Ragunan barat: permukiman antara Cilandak KKO dan Ragunan.
      { minX: -230, maxX: -90, minZ: 1690, maxZ: 1890, step: 5.6 },
      // R8 Ragunan selatan: kampung di selatan Taman Margasatwa Ragunan.
      { minX: -80, maxX: 90, minZ: 1700, maxZ: 1880, step: 5.6 },
      // R9 Jagakarsa: permukiman tepi Jalan Jagakarsa.
      { minX: -190, maxX: -30, minZ: 1890, maxZ: 2060, step: 5.6 },
      // R10 Srengseng Sawah: kampung antara Lenteng Agung dan Srengseng Sawah.
      { minX: -230, maxX: -60, minZ: 2060, maxZ: 2225, step: 5.6 },
      // R11 Lenteng Agung timur: rumah di timur Jalan Lenteng Agung Raya.
      { minX: 200, maxX: 375, minZ: 1780, maxZ: 2220, step: 5.6 },
      // R12 Lenteng Agung barat: permukiman di barat Stasiun Lenteng Agung.
      { minX: -30, maxX: 120, minZ: 1880, maxZ: 2180, step: 5.6 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidh-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidh-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidh-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidh-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voidh-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidh-night-windows'
    );

    this.voidHInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Void H Tahap 4: Park-and-Ride Pasar Minggu dan enam feeder halte kawasan.
   *
   * 1. Plaza P&R di lahan bersama VOID_H_PR_PLOT pada buildVoidHInfill.
   * 2. Enam peron halte berlabuh pada bahu jalan OSM di gerbang anchor.
   * Total penambahan: tiga mesh gabungan + dua InstancedMesh pohon = 5 draw call.
   */
  buildVoidHTransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE PASAR MINGGU
    // Plaza di sisi barat Stasiun Pasar Minggu, di lahan yang dipesan pada
    // buildVoidHInfill lewat VOID_H_PR_PLOT dan VOID_H_PR_DRIVEWAY.
    // =========================================================================
    const prCenterX = VOID_H_PR_PLOT.x;
    const prCenterZ = VOID_H_PR_PLOT.z;
    makeBox(VOID_H_PR_PLOT.w, 0.35, VOID_H_PR_PLOT.d, prCenterX, 0.175, prCenterZ);

    // Driveway beton ke Jalan Raya Ragunan di selatan plaza; diperpanjang
    // satu unit ke utara agar menempel tepi plaza tanpa celah.
    makeBox(
      VOID_H_PR_DRIVEWAY.w,
      0.32,
      VOID_H_PR_DRIVEWAY.d + 2,
      VOID_H_PR_DRIVEWAY.x,
      0.16,
      VOID_H_PR_DRIVEWAY.z - 1
    );

    // Delapan slot parkir di sisi utara plaza, dua garis tepi membujur.
    const bayCount = 8;
    const bayWidth = 2.6;
    const bayStartX = prCenterX - (bayCount * bayWidth) / 2;
    const bayCenterZ = prCenterZ - 5.5;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    // Dua shelter penumpang di selatan deret parkir, menghadap driveway.
    [prCenterX - 9, prCenterX + 9].forEach((sx) => {
      const sz = prCenterZ + 5;
      const halfW = 5;
      const halfD = 1.6;
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, steelGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(0.25, 2.85, 0.25, sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5), 0, steelGeos);
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    // Totem informasi di sisi timur plaza, di luar koridor shelter.
    makeBox(0.3, 3.75, 0.3, prCenterX + 12, 1.875, prCenterZ - 1, 0, steelGeos);
    makeBox(4.4, 1.6, 0.24, prCenterX + 12, 3.55, prCenterZ - 1, 0, signGeos);

    // Enam pohon peneduh di luar tepi plaza, di luar koridor driveway.
    [
      { x: prCenterX - 17, z: prCenterZ - 5, scale: 0.9 },
      { x: prCenterX - 17, z: prCenterZ + 5, scale: 0.96 },
      { x: prCenterX + 17, z: prCenterZ - 5, scale: 1.02 },
      { x: prCenterX + 17, z: prCenterZ + 5, scale: 0.88 },
      { x: prCenterX - 6, z: prCenterZ - 12, scale: 0.94 },
      { x: prCenterX + 6, z: prCenterZ - 12, scale: 1.0 }
    ].forEach((tree) => treePositions.push(tree));

    // =========================================================================
    // 2. ENAM FEEDER HALTE DI GERBANG ANCHOR
    // Sisi peron dipilih agar menghadap tapak anchor dan tidak menabrak pelat
    // stasiun, TMP, taman margasatwa, universitas, maupun Setu Babakan.
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte Stasiun Pasar Minggu', shortName: 'Stasiun Pasar Minggu', road: 'Jalan Raya Ragunan', near: [265.7, 1281.9], side: 1 },
      { name: 'Halte TMP Kalibata', shortName: 'TMP Kalibata', road: 'Jalan Poltangan Raya', near: [366, 1460.2], side: -1 },
      { name: 'Halte Taman Margasatwa Ragunan', shortName: 'Taman Margasatwa Ragunan', road: 'Jalan Margasatwa', near: [-98.1, 1640.3], side: -1 },
      { name: 'Halte Stasiun Lenteng Agung', shortName: 'Stasiun Lenteng Agung', road: 'Jalan Lenteng Agung Raya', near: [168.3, 1989.7], side: -1 },
      { name: 'Halte Universitas Pancasila', shortName: 'Universitas Pancasila', road: 'Jalan Lenteng Agung Raya', near: [157.7, 2058.7], side: -1 },
      { name: 'Halte Setu Babakan', shortName: 'Setu Babakan', road: 'Jalan Mohamad Kafi II', near: [29.5, 2007.1], side: -1 }
    ];

    const findRoadPoint = (roadName, near) => {
      let best = null;
      VOID_H_OSM.roads.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      // Peron 12 m x 2,6 m sejajar jalan, kanopi gable di empat kolom.
      makeBox(2.6, 0.7, 12, hx, 0.35, hz, road.angle);
      const cosA = Math.cos(road.angle);
      const sinA = Math.sin(road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle);

      // Bangku beton dan papan rute di ujung peron.
      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.925, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      // Anchor label DOM mengambang 3,1 unit di atas kanopi (puncak y 3,61).
      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidh-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidh-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidh-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voidh-transit-tree-trunks';
      foliageMesh.name = 'voidh-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidHTransitLabels = [
      {
        name: 'Park and Ride Pasar Minggu',
        shortName: 'P&R Pasar Minggu',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidHTransitStats = {
      parkAndRide: 'Park and Ride Pasar Minggu',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      drawCalls: 5
    };
  }

  /**
   * Void I Tahap 2 — jaringan jalan, tata air, dan rel KRL
   * Bintaro–Jurangmangu–Petukangan–Ulujami–Gandaria Selatan.
   *
   * 1. Jalan OSM arteri/kolektor, trotoar, dan jembatan perlintasan air.
   * 2. Waterway Pesanggrahan–Kali Grogol–Kali Ciputat plus situ sebagai polygon.
   * 3. Rel KRL Tanah Abang–Merak jalur ganda bercatenary; siding dan crossover
   *    digambar jalur tunggal, lalu VOID_I_RAIL_CONNECTOR menjahit ujung utara
   *    koridor ke jaringan rel inti Jakarta.
   * 4. PJU dan pohon pada koridor utama; lampu masuk pool PJU gabungan.
   * Total: tiga belas draw call, tanpa PointLight baru.
   */
  buildVoidIBintaro() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
      // FrontSide agar air tidak dirender dua pass, sama seperti jaringan Void H.
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });
    const railBallastMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.95
    });
    const sleeperMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.9
    });
    const steelRailMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.88,
      roughness: 0.25
    });
    const catenaryMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.75,
      roughness: 0.45
    });
    const markingMat = new THREE.MeshBasicMaterial({ color: 0x94a3b8 });
    const medianMat = new THREE.MeshStandardMaterial({
      color: 0x15803d,
      roughness: 0.85
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];
    const railBallastGeos = [];
    const railTrackGeos = [];
    const railSleeperGeos = [];
    const railCatenaryGeos = [];
    const markingGeos = [];
    const medianGeos = [];
    const arrowGeos = [];
    const junctionCrosswalkGeos = [];
    const junctionLampGeos = [];
    const junctionRefugeGeos = [];
    const junctionTactileGeos = [];
    const junctionZebraMat = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.85 });
    this.registerNightMaterial(junctionZebraMat, { emissive: 0xe5e7eb, nightIntensity: 0.45 });
    const junctionLampMat = this.registerNightMaterial(
      new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.55 }),
      { emissive: 0xfde68a, nightIntensity: 0.6 }
    );

    // Marka duduk 0.008 di atas aspal (0.25) tapi tetap di bawah zebra (0.27).
    const DASH_LEN = 3.5;
    const DASH_STEP = 9;
    // Pulau hanya pada lengan selebar 14 (secondary) yang tidak bermedian.
    const JUNCTION_REFUGE_WIDTH = 1.4;
    const JUNCTION_REFUGE_CLEARANCE = 1.8;
    const EDGE_INSET = 0.9;
    const MEDIAN_WIDTH = 1.6;
    let roadSegments = 0;
    let dashedStrokes = 0;
    let edgeStrokes = 0;
    let medians = 0;
    let junctionGaps = 0;
    let junctionCrosswalks = 0;
    let junctionLamps = 0;
    let junctionRefuges = 0;
    let arrows = 0;

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const insideAnchorSite = (x, z) => this.isInsideVoidIAnchorSite(x, z);

    // Persimpangan OSM: titik way berbeda yang bertemu dalam 2 unit.
    const junctionPoints = [];
    const junctionKeys = new Set();
    for (let i = 0; i < VOID_I_OSM.roads.length; i++) {
      const ra = VOID_I_OSM.roads[i];
      for (let j = i + 1; j < VOID_I_OSM.roads.length; j++) {
        const rb = VOID_I_OSM.roads[j];
        if (ra.name === rb.name) continue;
        ra.points.forEach(([ax, az]) => {
          rb.points.forEach(([bx, bz]) => {
            if (Math.abs(ax - bx) > 2 || Math.abs(az - bz) > 2) return;
            if (Math.hypot(ax - bx, az - bz) > 2) return;
            const mx = (ax + bx) * 0.5;
            const mz = (az + bz) * 0.5;
            const key = `${Math.round(mx)},${Math.round(mz)}`;
            if (junctionKeys.has(key)) return;
            junctionKeys.add(key);
            junctionPoints.push([mx, mz]);
          });
        });
      }
    }

    // Lengan simpang: arah keluar dari titik simpang, satu entri per arah jalan.
    const junctionArms = junctionPoints.map(([jx, jz]) => {
      const arms = [];
      const seen = new Set();
      VOID_I_OSM.roads.forEach((road) => {
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          const t = len2 ? ((jx - a[0]) * dx + (jz - a[1]) * dz) / len2 : 0;
          if (t < 0 || t > 1) continue;
          const d = Math.hypot(jx - (a[0] + dx * t), jz - (a[1] + dz * t));
          if (d > road.width * 0.5 + 6) continue;
          const angle = Math.atan2(dx, dz);
          const key = `${road.name}|${Math.round(angle * 4)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          arms.push({
            angle,
            away: t <= 0.5 ? 1 : -1,
            width: road.width,
            type: road.type,
            len: Math.sqrt(len2)
          });
        }
      });
      return arms;
    });

    junctionArms.forEach((arms, index) => {
      if (arms.length < 3) return;
      const [jx, jz] = junctionPoints[index];
      arms.forEach((arm) => {
        if (arm.type === 'motorway' || arm.type === 'motorway_link') return;
        if (arm.width < 14 || arm.len < arm.width * 0.5 + 8) return;
        const ux = Math.sin(arm.angle) * arm.away;
        const uz = Math.cos(arm.angle) * arm.away;
        const reach = arm.width * 0.5 + 3;
        const cx = jx + ux * reach;
        const cz = jz + uz * reach;
        const px = Math.cos(arm.angle);
        const pz = -Math.sin(arm.angle);
        const hasRefuge = arm.width === 14;
        if (hasRefuge) {
          const halfWidth = (arm.width - 2.4 - JUNCTION_REFUGE_CLEARANCE) * 0.5;
          [-1, 1].forEach((side) => {
            const lateral = (JUNCTION_REFUGE_WIDTH * 0.5 + 0.2 + halfWidth * 0.5) * side;
            for (let i = 0; i < 5; i++) {
              const shift = (i - 2) * 1.1;
              junctionCrosswalkGeos.push(
                makeBox(
                  halfWidth,
                  0.02,
                  0.55,
                  cx + px * lateral + ux * shift,
                  0.274,
                  cz + pz * lateral + uz * shift,
                  arm.angle
                )
              );
            }
          });
        } else {
          for (let i = 0; i < 5; i++) {
            const shift = (i - 2) * 1.1;
            junctionCrosswalkGeos.push(
              makeBox(arm.width - 2.4, 0.02, 0.55, cx + ux * shift, 0.274, cz + uz * shift, arm.angle)
            );
          }
        }
        junctionCrosswalks++;
        if (hasRefuge) {
          junctionRefugeGeos.push(
            makeBox(JUNCTION_REFUGE_WIDTH, 0.14, 3.6, cx, 0.33, cz, arm.angle)
          );
          [-1, 1].forEach((dir) => {
            junctionTactileGeos.push(
              makeBox(0.9, 0.06, 0.5, cx + ux * 1.3 * dir, 0.43, cz + uz * 1.3 * dir, arm.angle)
            );
          });
          junctionRefuges++;
        }
        [-1, 1].forEach((side) => {
          const offset = (arm.width * 0.5 - 1) * side;
          junctionLampGeos.push(
            makeBox(0.16, 0.95, 0.16, cx + px * offset, 0.72, cz + pz * offset, arm.angle)
          );
        });
        junctionLamps += 2;
      });
    });

    junctionArms.forEach((arms, index) => {
      const [jx, jz] = junctionPoints[index];
      arms.forEach((arm) => {
        if (arm.len < 24 || arm.width < 11) return;
        if ((arm.type === 'motorway' || arm.type === 'trunk') && arm.width >= 16) return;
        const ux = Math.sin(arm.angle) * arm.away;
        const uz = Math.cos(arm.angle) * arm.away;
        const along = arm.width * 0.5 + 9;
        if (arm.len < along + 3) return;
        const headX = jx + ux * (along - 1.4);
        const headZ = jz + uz * (along - 1.4);
        const stemX = jx + ux * along;
        const stemZ = jz + uz * along;
        arrowGeos.push(makeBox(0.32, 0.014, 2.6, stemX, 0.270, stemZ, arm.angle));
        [-0.55, 0.55].forEach((tilt) => {
          const hx = Math.sin(arm.angle + tilt) * arm.away * 0.6;
          const hz = Math.cos(arm.angle + tilt) * arm.away * 0.6;
          arrowGeos.push(makeBox(0.3, 0.014, 1.2, headX + hx, 0.270, headZ + hz, arm.angle + tilt));
        });
        arrows++;
      });
    });

    const findMedianGap = (x1, z1, x2, z2, width) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len2 = dx * dx + dz * dz;
      let bestT = -1;
      let bestD = Infinity;
      for (let i = 0; i < junctionPoints.length; i++) {
        const [jx, jz] = junctionPoints[i];
        const t = ((jx - x1) * dx + (jz - z1) * dz) / len2;
        if (t < 0 || t > 1) continue;
        const d = Math.hypot(jx - (x1 + dx * t), jz - (z1 + dz * t));
        if (d > width * 0.5 + 6 || d >= bestD) continue;
        bestD = d;
        bestT = t;
      }
      return bestT;
    };

    const addRoadPolyline = (points, width, hasSidewalk = true, hasMedian = false) => {
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        roadSegments++;
        this.appendCleanRoadSegment(roadGeos, hasSidewalk ? sidewalkGeos : null, x1, z1, x2, z2, width, hasSidewalk);
        const angle = Math.atan2(x2 - x1, z2 - z1);
        const mx = (x1 + x2) * 0.5;
        const mz = (z1 + z2) * 0.5;

        if (width >= 11) {
          [-1, 1].forEach((dir) => {
            const px = Math.cos(angle) * (width * 0.5 - EDGE_INSET) * dir;
            const pz = -Math.sin(angle) * (width * 0.5 - EDGE_INSET) * dir;
            markingGeos.push(makeBox(0.2, 0.014, len + 0.15, mx + px, 0.268, mz + pz, angle));
            edgeStrokes++;
          });
        }

        if (hasMedian) {
          if (len >= 12) {
            const gapT = findMedianGap(x1, z1, x2, z2, width);
            if (gapT > 0) {
              junctionGaps++;
              const gapHalf = 5 / len;
              const startT = 1.5 / len;
              const endT = 1 - startT;
              [
                [startT, Math.max(startT, gapT - gapHalf)],
                [Math.min(endT, gapT + gapHalf), endT]
              ].forEach(([t0, t1]) => {
                const run = (t1 - t0) * len;
                if (run < 2.5) return;
                const t = (t0 + t1) * 0.5;
                medianGeos.push(
                  makeBox(MEDIAN_WIDTH, 0.32, run, x1 + (x2 - x1) * t, 0.42, z1 + (z2 - z1) * t, angle)
                );
                medians++;
              });
            } else {
              medianGeos.push(makeBox(MEDIAN_WIDTH, 0.32, len - 3, mx, 0.42, mz, angle));
              medians++;
            }
          }
        } else if (len > DASH_LEN + 3.2) {
          const count = Math.floor((len - 3.2 - DASH_LEN) / DASH_STEP) + 1;
          for (let d = 0; d < count; d++) {
            const along = 1.6 + DASH_LEN * 0.5 + d * DASH_STEP;
            const t = along / len;
            markingGeos.push(
              makeBox(
                0.28,
                0.014,
                DASH_LEN,
                x1 + (x2 - x1) * t,
                0.268,
                z1 + (z2 - z1) * t,
                angle
              )
            );
            dashedStrokes++;
          }
        }
      }
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    // Jalur ganda bercatenary untuk lintasan KRL bernama, jalur tunggal untuk
    // siding dan crossover agar statif tidak menumpuk di emplasemen.
    const addRailPolyline = (points, isMainline) => {
      const railOffsets = isMainline ? [-2.4, -1.0, 1.0, 2.4] : [-1.4, 1.4];
      const ballastWidth = isMainline ? 7.6 : 4.6;

      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const mx = (x1 + x2) * 0.5;
        const mz = (z1 + z2) * 0.5;
        const perpX = Math.cos(angle);
        const perpZ = -Math.sin(angle);

        railBallastGeos.push(makeBox(ballastWidth, 0.24, len + 0.4, mx, 0.12, mz, angle));

        const sleeperCount = Math.max(2, Math.floor(len / 3.8));
        for (let s = 0; s < sleeperCount; s++) {
          const t = (s + 0.5) / sleeperCount;
          railSleeperGeos.push(makeBox(ballastWidth - 1.2, 0.16, 0.5, x1 + dx * t, 0.22, z1 + dz * t, angle));
        }

        railOffsets.forEach((offset) => {
          railTrackGeos.push(makeBox(0.16, 0.24, len + 0.4, mx + perpX * offset, 0.32, mz + perpZ * offset, angle));
        });

        if (!isMainline) continue;
        const catenaryCount = Math.max(1, Math.floor(len / 35));
        for (let c = 0; c < catenaryCount; c++) {
          const t = (c + 0.5) / catenaryCount;
          const cx = x1 + dx * t;
          const cz = z1 + dz * t;
          [-4.2, 4.2].forEach((px) => {
            const mast = new THREE.CylinderGeometry(0.18, 0.24, 7.2, 6);
            mast.translate(cx + perpX * px, 3.6, cz + perpZ * px);
            railCatenaryGeos.push(mast);
          });
          railCatenaryGeos.push(makeBox(8.8, 0.35, 0.35, cx, 6.9, cz, angle));
          const span = len / catenaryCount;
          [-1.7, 1.7].forEach((wx) => {
            railCatenaryGeos.push(makeBox(0.08, 0.08, span, cx + perpX * wx, 5.8, cz + perpZ * wx, angle));
          });
        }
      }
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_I_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((r) => {
      const renderWidth = this.scaleOsmRoadWidth(r);
      const isToll = r.type === 'motorway' || r.type === 'motorway_link';
      const hasMedian = (r.type === 'motorway' || r.type === 'trunk' || r.type === 'primary') && r.width >= 16;
      addRoadPolyline(r.points, renderWidth, renderWidth >= 12.0 && !isToll, hasMedian);
    });

    const seamHiRoadConnectors = collectRoadSeamConnectors(VOID_H_OSM.roads, VOID_I_OSM.roads, SEAM_HI, SEAM_ROAD_STITCH_MAX)
      .filter((connector) => !insideAnchorSite(connector.from[0], connector.from[1]) && !insideAnchorSite(connector.to[0], connector.to[1]));
    this.renderCleanSeamConnectors(seamHiRoadConnectors, roadGeos, sidewalkGeos, insideAnchorSite);

    VOID_I_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, angle)
        );
      }
    });

    const seamHiWaterConnectors = collectSeamConnectors(VOID_H_OSM.waterways, VOID_I_OSM.waterways, SEAM_HI, SEAM_WATER_STITCH_MAX);
    seamHiWaterConnectors.forEach((connector) => {
      const [x1, z1] = connector.from;
      const [x2, z2] = connector.to;
      const length = Math.hypot(x2 - x1, z2 - z1);
      waterGeos.push(
        makeBox(connector.width, 0.08, length + 0.6, (x1 + x2) * 0.5, 0.04, (z1 + z2) * 0.5, Math.atan2(x2 - x1, z2 - z1))
      );
    });

    VOID_I_OSM.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.045, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_I_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Sultan Iskandar Muda',
      'Jalan RS Fatmawati',
      'Jalan Ciledug Raya',
      'Jalan Boulevard Bintaro Jaya',
      'Jalan RC. Veteran',
      'Jalan Kyai Maja'
    ];
    let lampCount = 0;
    // Way OSM terpendek di koridor ini ±20 satuan, jadi kandidatnya disampling tiap
    // setengah jarak tiang; filter lampSpacing per sisi yang menentukan kepadatan
    // final — tanpa itu, way pendek tidak menghasilkan kandidat sama sekali dan
    // koridor panjang tampak tanpa penerangan.
    const lampSpacing = 55;
    const lampRows = new Map([[1, []], [-1, []]]);
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        const row = lampRows.get(side);
        samplePolyline(road.points, lampSpacing * 0.5, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          if (row.some((l) => Math.hypot(l.x - p.x, l.z - p.z) < lampSpacing)) return;
          row.push({ x: p.x, z: p.z });
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    VOID_I_OSM.railways.forEach((rail) => {
      addRailPolyline(rail.points, Boolean(rail.name));
    });
    addRailPolyline(VOID_I_RAIL_CONNECTOR, true);

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (this.isInsideVoidIWaterBody(x, z, 2)) return;
      if (this.isNearVoidIRoad(x, z, 7)) return;
      // Sungai dan koridor KRL berdempetan di Petukangan, jadi vegetasi
      // bantaran tidak boleh berdiri di badan rel.
      if (this.isNearVoidIRail(x, z, 7)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    ['Pesanggrahan', 'Kali Grogol', 'Kali Ciputat'].forEach((name) => {
      VOID_I_OSM.waterways.filter((waterway) => waterway.name === name).forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });
    });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidi-tree-trunks';
      foliageMesh.name = 'voidi-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, (4.2 + 3.0) * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidi-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidi-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidi-water', false, false);
    mergeAndAdd(waterBodyGeos, waterMat, 'voidi-water-bodies', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidi-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidi-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidi-pju-bulbs', false, false);
    mergeAndAdd(railBallastGeos, railBallastMat, 'voidi-rail-ballast', true, false);
    mergeAndAdd(railTrackGeos, steelRailMat, 'voidi-rail-tracks', false, false);
    mergeAndAdd(railSleeperGeos, sleeperMat, 'voidi-rail-sleepers', true, false);
    mergeAndAdd(railCatenaryGeos, catenaryMat, 'voidi-rail-catenary', false, false);
    mergeAndAdd(markingGeos, markingMat, 'voidi-road-markings', false, false);
    mergeAndAdd(medianGeos, medianMat, 'voidi-road-medians', true, false);
    mergeAndAdd(arrowGeos, markingMat, 'voidi-road-arrows', false, false);
    mergeAndAdd(junctionCrosswalkGeos, junctionZebraMat, 'voidi-road-junction-zebras', false, false);
    mergeAndAdd(junctionLampGeos, junctionLampMat, 'voidi-junction-lamps', false, false);
    mergeAndAdd(
      junctionRefugeGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidi-junction-refuges',
      false,
      false
    );
    mergeAndAdd(
      junctionTactileGeos,
      new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.8 }),
      'voidi-junction-tactile',
      false,
      false
    );

    this.voidIMarkingStats = {
      roadSegments,
      dashedStrokes,
      edgeStrokes,
      medians,
      junctionGaps,
      junctionCrosswalks,
      junctionLamps,
      junctionRefuges,
      arrows,
      drawCalls: 7
    };

    this.voidIOsmStats = {
      roads: VOID_I_OSM.roads.length,
      roadPoints: VOID_I_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_I_OSM.waterways.length,
      waterPoints: VOID_I_OSM.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterBodies: VOID_I_OSM.waterBodies.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      railways: VOID_I_OSM.railways.length,
      railPoints: VOID_I_OSM.railways.reduce((sum, rail) => sum + rail.points.length, 0),
      connectors: 1,
      seamRoads: seamHiRoadConnectors.length,
      seamWaterways: seamHiWaterConnectors.length,
      drawCalls: 13
    };
  }

  /**
   * Void J Tahap 2: Jaringan jalan, tata air, dan KRL Jakarta Utara Tengah.
   *
   * 1. Jalan OSM Sunter-Ancol-Koja dengan trotoar, jembatan otomatis, PJU koridor,
   *    dan vegetasi bantaran.
   * 2. Kali/waduk dari OSM sebagai bagian dari material air malam bersama.
   * 3. Rel KRL Jakarta Kota-Tanjung Priuk dan Tanjung Priuk-Kemayoran, disambung
   *    ke ujung rel Senen-Kemayoran bangun-tangan lewat VOID_J_RAIL_CONNECTOR.
   * 4. Tiga belas mesh gabungan, tanpa PointLight baru.
   */
  buildVoidJNorthJakarta() {
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a5f,
      roughness: 0.78,
      metalness: 0.12
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createSidewalkTexture(),
      color: 0xb9c4d2,
      roughness: 0.82
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x075985,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.95
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    const bridgeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.7
    });
    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.7,
      roughness: 0.4
    });
    const railBallastMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.95
    });
    const sleeperMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.9
    });
    const steelRailMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.88,
      roughness: 0.25
    });
    const catenaryMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.75,
      roughness: 0.45
    });

    const roadGeos = [];
    const sidewalkGeos = [];
    const waterGeos = [];
    const waterBodyGeos = [];
    const bridgeGeos = [];
    const lampPoleGeos = [];
    const lampBulbGeos = [];
    const railBallastGeos = [];
    const railTrackGeos = [];
    const railSleeperGeos = [];
    const railCatenaryGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) g.rotateY(rotY);
      g.translate(x, y, z);
      return g;
    };

    const insideAnchorSite = (x, z) => this.isInsideVoidJAnchorSite(x, z);

    const addRoadPolyline = (points, width, hasSidewalk = true) => {
      this.appendCleanRoadPolyline(roadGeos, sidewalkGeos, points, width, hasSidewalk);
    };

    const samplePolyline = (points, step, offset = 0) => {
      const samples = [];
      let next = step * 0.5;
      let travelled = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const px = Math.cos(angle) * offset;
        const pz = -Math.sin(angle) * offset;
        while (next <= travelled + len) {
          const t = (next - travelled) / len;
          samples.push({ x: x1 + dx * t + px, z: z1 + dz * t + pz, angle });
          next += step;
        }
        travelled += len;
      }
      return samples;
    };

    const addLampPost = (x, z, angle, side) => {
      const px = Math.cos(angle);
      const pz = -Math.sin(angle);
      const pole = new THREE.CylinderGeometry(0.16, 0.24, 8.5, 6);
      pole.translate(x, 4.25, z);
      lampPoleGeos.push(pole);

      const arm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
      arm.rotateY(angle);
      arm.translate(x - px * 1.6 * side, 8.4, z - pz * 1.6 * side);
      lampPoleGeos.push(arm);

      const bulb = new THREE.SphereGeometry(0.34, 8, 8);
      bulb.translate(x - px * 3.2 * side, 8.15, z - pz * 3.2 * side);
      lampBulbGeos.push(bulb);
      this.recordMergedPjuLamp(x, z, angle, side);
    };

    const segmentIntersection = (a, b, c, d) => {
      const rx = b[0] - a[0];
      const rz = b[1] - a[1];
      const sx = d[0] - c[0];
      const sz = d[1] - c[1];
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den;
      const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
      return [a[0] + t * rx, a[1] + t * rz];
    };

    const addRailPolyline = (points, isMainline) => {
      const railOffsets = isMainline ? [-2.4, -1.0, 1.0, 2.4] : [-1.4, 1.4];
      const ballastWidth = isMainline ? 7.6 : 4.6;

      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const mx = (x1 + x2) * 0.5;
        const mz = (z1 + z2) * 0.5;
        const perpX = Math.cos(angle);
        const perpZ = -Math.sin(angle);

        railBallastGeos.push(makeBox(ballastWidth, 0.24, len + 0.4, mx, 0.12, mz, angle));

        const sleeperCount = Math.max(2, Math.floor(len / 3.8));
        for (let s = 0; s < sleeperCount; s++) {
          const t = (s + 0.5) / sleeperCount;
          railSleeperGeos.push(makeBox(ballastWidth - 1.2, 0.16, 0.5, x1 + dx * t, 0.22, z1 + dz * t, angle));
        }

        railOffsets.forEach((offset) => {
          railTrackGeos.push(makeBox(0.16, 0.24, len + 0.4, mx + perpX * offset, 0.32, mz + perpZ * offset, angle));
        });

        if (!isMainline) continue;
        const catenaryCount = Math.max(1, Math.floor(len / 35));
        for (let c = 0; c < catenaryCount; c++) {
          const t = (c + 0.5) / catenaryCount;
          const cx = x1 + dx * t;
          const cz = z1 + dz * t;
          [-4.2, 4.2].forEach((px) => {
            const mast = new THREE.CylinderGeometry(0.18, 0.24, 7.2, 6);
            mast.translate(cx + perpX * px, 3.6, cz + perpZ * px);
            railCatenaryGeos.push(mast);
          });
          railCatenaryGeos.push(makeBox(8.8, 0.35, 0.35, cx, 6.9, cz, angle));
          const span = len / catenaryCount;
          [-1.7, 1.7].forEach((wx) => {
            railCatenaryGeos.push(makeBox(0.08, 0.08, span, cx + perpX * wx, 5.8, cz + perpZ * wx, angle));
          });
        }
      }
    };

    const renderedRoads = this.prepareCleanOsmRoads(VOID_J_OSM.roads, { excludeBusway: true, minLength: 4.0 });
    renderedRoads.forEach((road) => {
      const renderWidth = this.scaleOsmRoadWidth(road);
      const isToll = road.type === 'motorway' || road.type === 'motorway_link';
      addRoadPolyline(road.points, renderWidth, renderWidth >= 12.0 && !isToll);
    });

    const seamRoadConnectors = collectRoadSeamConnectors(VOID_E_OSM.roads, VOID_J_OSM.roads, SEAM_EJ, SEAM_ROAD_STITCH_MAX);
    this.renderCleanSeamConnectors(seamRoadConnectors, roadGeos, sidewalkGeos);

    // Air OSM duduk 0,06 di atas kubus air bangun-tangan (0,04) agar tidak z-fight.
    let waterwayCaps = 0;
    VOID_J_OSM.waterways.forEach((waterway) => {
      const points = waterway.points;
      if (points.length < 2) return;

      // Cakram penutup di kedua ujung way agar mulut waterway bulat,
      // bukan persegi mengikuti titik akhir polyline OSM.
      [points[0], points[points.length - 1]].forEach(([cx, cz]) => {
        const cap = new THREE.CircleGeometry(waterway.width * 0.5, 10);
        cap.rotateX(-Math.PI / 2);
        cap.translate(cx, 0.1005, cz);
        waterGeos.push(cap);
        waterwayCaps++;
      });

      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.5) continue;
        const angle = Math.atan2(x2 - x1, z2 - z1);
        waterGeos.push(
          makeBox(waterway.width, 0.08, len + 0.6, (x1 + x2) * 0.5, 0.06, (z1 + z2) * 0.5, angle)
        );
      }
    });

    VOID_J_OSM.waterBodies.forEach((body) => {
      if (body.points.length < 4) return;
      const shape = new THREE.Shape();
      shape.moveTo(body.points[0][0], -body.points[0][1]);
      for (let i = 1; i < body.points.length; i++) {
        shape.lineTo(body.points[i][0], -body.points[i][1]);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.065, 0);
      waterBodyGeos.push(geometry);
    });

    const crossings = [];
    const addCrossing = (hit, road, segmentIndex, waterWidth) => {
      if (insideAnchorSite(hit[0], hit[1])) return;
      if (crossings.some((c) => Math.hypot(c.x - hit[0], c.z - hit[1]) < 12)) return;
      crossings.push({
        x: hit[0],
        z: hit[1],
        angle: Math.atan2(
          road.points[segmentIndex + 1][0] - road.points[segmentIndex][0],
          road.points[segmentIndex + 1][1] - road.points[segmentIndex][1]
        ),
        width: this.scaleOsmRoadWidth(road),
        waterWidth
      });
    };

    renderedRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        for (const waterway of VOID_J_OSM.waterways) {
          for (let j = 0; j < waterway.points.length - 1; j++) {
            const hit = segmentIntersection(
              road.points[i], road.points[i + 1],
              waterway.points[j], waterway.points[j + 1]
            );
            if (hit) addCrossing(hit, road, i, waterway.width);
          }
        }
      }
    });

    crossings.forEach((bridge) => {
      this.addBridgeDeck(bridgeGeos, roadGeos, bridge);
    });

    if (!this.pjuBulbMat) {
      this.pjuBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfef08a,
        emissiveIntensity: 0.0,
        roughness: 0.2
      });
      this.pjuBulbMat.name = 'pju-bulb';
      this.glowMaterials.push(this.pjuBulbMat);
    }

    const lampRoads = [
      'Jalan Yos Sudarso',
      'Jalan Sunter Karya',
      'Jalan Sunter Muara Raya',
      'Jalan Kawasan Wisata Ancol',
      'Jalan Raya Gading Nirwana',
      'Jalan Inspeksi Kali Sunter'
    ];
    let lampCount = 0;
    const lampSpacing = 55;
    const lampRows = new Map([[1, []], [-1, []]]);
    renderedRoads.filter((road) => lampRoads.includes(road.name)).forEach((road) => {
      const rw = this.scaleOsmRoadWidth(road);
      [1, -1].forEach((side) => {
        const row = lampRows.get(side);
        samplePolyline(road.points, lampSpacing * 0.5, (rw * 0.5 + 1.4) * side).forEach((p) => {
          if (insideAnchorSite(p.x, p.z)) return;
          if (row.some((l) => Math.hypot(l.x - p.x, l.z - p.z) < lampSpacing)) return;
          row.push({ x: p.x, z: p.z });
          addLampPost(p.x, p.z, p.angle, side);
          lampCount++;
        });
      });
    });

    VOID_J_OSM.railways.forEach((rail) => {
      addRailPolyline(rail.points, true);
    });
    addRailPolyline(VOID_J_RAIL_CONNECTOR, true);

    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (insideAnchorSite(x, z)) return;
      if (this.isInsideVoidJWaterBody(x, z, 2)) return;
      if (this.isNearVoidJRoad(x, z, 7)) return;
      if (this.isNearVoidJRail(x, z, 7)) return;
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) return;
      treePositions.push({ x, z, scale });
    };
    ['Sunter River', 'Ancol', 'Cakung'].forEach((name) => {
      VOID_J_OSM.waterways.filter((waterway) => waterway.name === name).forEach((waterway) => {
        [1, -1].forEach((side) => {
          samplePolyline(waterway.points, 64, (waterway.width * 0.5 + 6) * side).forEach((p, i) => {
            addTree(p.x, p.z, 0.9 + (i % 5) * 0.05);
          });
        });
      });
    });

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length);
      trunkMesh.name = 'voidj-tree-trunks';
      foliageMesh.name = 'voidj-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 7.2 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    const mergeAndAdd = (geos, mat, name, receiveShadow = true, castShadow = false) => {
      if (!geos || geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = name;
        mesh.receiveShadow = receiveShadow;
        mesh.castShadow = castShadow;
        this.proceduralGroup.add(mesh);
      }
    };

    mergeAndAdd(roadGeos, roadMat, 'voidj-roads', true, false);
    mergeAndAdd(sidewalkGeos, sidewalkMat, 'voidj-sidewalks', true, false);
    mergeAndAdd(waterGeos, waterMat, 'voidj-water', false, false);
    mergeAndAdd(waterBodyGeos, waterMat, 'voidj-water-bodies', false, false);
    mergeAndAdd(bridgeGeos, bridgeMat, 'voidj-bridges', true, true);
    mergeAndAdd(lampPoleGeos, lampPoleMat, 'voidj-pju-poles', true, false);
    mergeAndAdd(lampBulbGeos, this.pjuBulbMat, 'voidj-pju-bulbs', false, false);
    mergeAndAdd(railBallastGeos, railBallastMat, 'voidj-rail-ballast', true, false);
    mergeAndAdd(railTrackGeos, steelRailMat, 'voidj-rail-tracks', false, false);
    mergeAndAdd(railSleeperGeos, sleeperMat, 'voidj-rail-sleepers', true, false);
    mergeAndAdd(railCatenaryGeos, catenaryMat, 'voidj-rail-catenary', false, false);

    this.voidJOsmStats = {
      roads: VOID_J_OSM.roads.length,
      roadPoints: VOID_J_OSM.roads.reduce((sum, road) => sum + road.points.length, 0),
      waterways: VOID_J_OSM.waterways.length,
      waterPoints: VOID_J_OSM.waterways.reduce((sum, waterway) => sum + waterway.points.length, 0),
      waterwayCaps,
      waterBodies: VOID_J_OSM.waterBodies.length,
      bridges: crossings.length,
      lamps: lampCount,
      trees: treePositions.length,
      railways: VOID_J_OSM.railways.length,
      railPoints: VOID_J_OSM.railways.reduce((sum, rail) => sum + rail.points.length, 0),
      connectors: 1,
      seamRoads: seamRoadConnectors.length,
      seamWaterways: 0,
      drawCalls: 13
    };
  }

  /**
   * Void J Tahap 3: Infill urban fabric Sunter-Ancol-Koja-Pademangan.
   *
   * 1. Rumah kampung kecil (7-9,5 x 8-10,5) di sembilan kantong padat
   *    Pademangan, Ancol, Sunter, Warakas, Papanggo, Koja, dan Rawa Badak.
   * 2. Ruko menyusur sepuluh koridor OSM, kedua sisi jalan, dengan jarak
   *    muka 3,2 unit agar tidak menimpa trotoar 2,2-2,8 unit.
   * 3. Gudang ringan di klaster Warakas, Pademangan, dan Sunter Jaya.
   *
   * Mask menutup jalan OSM (koridor ruko hanya dikecualikan untuk ruas
   * bernama sama), waterway, badan air, rel KRL, tiga tapak anchor Void J,
   * tiga anchor tetangga (JIS/Dufan/JIExpo), empat strip massa lama, serta
   * lahan Park-and-Ride Tahap 4. Lima InstancedMesh plus jendela malam,
   * tanpa PointLight baru.
   */
  buildVoidJInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const waterSegments = [];
    VOID_J_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidJWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    const insideRects = (rects, x, z, margin) => rects.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    const prRects = [VOID_J_PR_PLOT, VOID_J_PR_DRIVEWAY].map(({ x, z, w, d }) => [
      x - w / 2, x + w / 2, z - d / 2, z + d / 2
    ]);

    const isBlocked = (x, z, radius, ignoreRoadNames) => {
      if (ignoreRoadNames) {
        for (const s of this.getVoidJRoadSegments()) {
          const pad = ignoreRoadNames.has(s.way.name) ? s.halfWidth + radius - 2 : s.halfWidth + radius + 1;
          if (distanceToSegment(x, z, s) < pad) return true;
        }
      } else if (this.isNearVoidJRoad(x, z, radius + 2)) {
        return true;
      }
      if (isNearVoidJWater(x, z)) return true;
      if (this.isInsideVoidJWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (this.isInsideVoidJAnchorSite(x, z)) return true;
      if (insideRects(VOID_J_ANCHOR_SITES, x, z, radius * 0.5)) return true;
      if (insideRects(VOID_J_NEIGHBOR_SITES, x, z, radius * 0.5)) return true;
      if (insideRects(VOID_J_LEGACY_INFILL_RECTS, x, z, radius * 0.5)) return true;
      if (insideRects(prRects, x, z, radius * 0.5)) return true;
      if (this.isNearVoidJRail(x, z, 10 + radius)) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Yos Sudarso',
      'Jalan Gunung Sahari Raya',
      'Jalan Industri Raya',
      'Jalan Griya Utama',
      'Jalan Pesanggrahan Raya',
      'Jalan Pangeran Jayakarta',
      'Jalan Sunter Permai Raya',
      'Jalan Bisma Raya',
      'Jalan Artha Gading Boulevard',
      'Jalan Mitra Sunter Boulevard'
    ]);
    const shophouseWaysByName = new Map();
    VOID_J_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreRoadNames) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0;
          const d = 5.2 + hash * 1.5;
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreRoadNames) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, shophouseRoads));
    });

    const warehouseZones = [
      // W1 Warakas logistik: gudang antara Yos Sudarso dan RSUD Koja.
      { minX: 980, maxX: 1140, minZ: -880, maxZ: -780, stepX: 18, stepZ: 18 },
      // W2 Pademangan industri: bengkel dan gudang di utara Stasiun Ancol.
      { minX: 180, maxX: 360, minZ: -1100, maxZ: -980, stepX: 18, stepZ: 18 },
      // W3 Sunter Jaya industri: gudang ringan dekat Jalan Gaya Motor Raya.
      { minX: 820, maxX: 980, minZ: -760, maxZ: -640, stepX: 18, stepZ: 18 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 15 + hash * 4;
          const d = 16 + (1 - hash) * 5;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 2;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 2;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // R1 Pademangan Utara: kampung padat di utara Stasiun Ancol dan Dufan.
      { minX: 60, maxX: 380, minZ: -1105, maxZ: -800, step: 4.4 },
      // R2 Ancol Timur: permukiman pesisir antara Ancol dan JIS.
      { minX: 380, maxX: 720, minZ: -1105, maxZ: -920, step: 4.4 },
      // R3 Sunter Agung: kampung di barat JIS dan selatan Ancol.
      { minX: 380, maxX: 520, minZ: -920, maxZ: -615, step: 4.4 },
      // R4 Sunter Jaya Timur: rumah di timur Rusunawa Sunter.
      { minX: 750, maxX: 1020, minZ: -780, maxZ: -615, step: 4.4 },
      // R5 Warakas-Papanggo: permukiman di barat RSUD Koja.
      { minX: 980, maxX: 1180, minZ: -1080, maxZ: -720, step: 4.4 },
      // R6 Sunter Utara: kampung padat tepi Jalan Bisma Raya.
      { minX: 500, maxX: 850, minZ: -920, maxZ: -720, step: 4.4 },
      // R7 Koja Timur: rumah di timur RSUD Koja menuju Priok.
      { minX: 1120, maxX: 1330, minZ: -1105, maxZ: -615, step: 4.4 },
      // R8 Rawa Badak: kampung antara Sunter dan Koja.
      { minX: 720, maxX: 1020, minZ: -1080, maxZ: -780, step: 4.4 },
      // R9 Sunter Agung Selatan: rumah antara Griya Utama dan Pesanggrahan.
      { minX: 60, maxX: 380, minZ: -800, maxZ: -615, step: 4.4 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidj-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidj-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidj-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidj-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voidj-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidj-night-windows'
    );

    this.voidJInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Void J Tahap 4 — Park-and-Ride Ancol dan enam feeder halte.
   *
   * 1. Plaza P&R 30 x 18 pada VOID_J_PR_PLOT, apron 6 x 6 ke tepi Jalan
   *    Pademangan VI, delapan lajur parkir, dua shelter, dan totem.
   * 2. Enam peron halte di bahu jalan OSM dekat Stasiun Ancol, Dufan, JIS,
   *    Rusunawa Sunter Jaya, RSUD Koja, dan Pademangan.
   * 3. Tiga mesh gabungan plus dua InstancedMesh pohon; lima draw call,
   *    tanpa PointLight baru.
   */
  buildVoidJTransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE ANCOL
    // Lahan di Pademangan, tepat di selatan pertemuan Pademangan VI dan
    // Rajawali Utara. Plaza dijaga dari jalan dan waterway oleh mask infill.
    // =========================================================================
    const prCenterX = VOID_J_PR_PLOT.x;
    const prCenterZ = VOID_J_PR_PLOT.z;
    makeBox(VOID_J_PR_PLOT.w, 0.35, VOID_J_PR_PLOT.d, prCenterX, 0.175, prCenterZ);

    // Apron masuk dari tepi Jalan Pademangan VI; diperpanjang satu unit ke
    // selatan agar menempel tepi plaza tanpa celah.
    makeBox(
      VOID_J_PR_DRIVEWAY.w,
      0.32,
      VOID_J_PR_DRIVEWAY.d + 1,
      VOID_J_PR_DRIVEWAY.x,
      0.16,
      VOID_J_PR_DRIVEWAY.z - 0.5
    );

    // Delapan slot parkir di sisi selatan plaza, dua garis tepi membujur.
    const bayCount = 8;
    const bayWidth = 2.6;
    const bayStartX = prCenterX - (bayCount * bayWidth) / 2;
    const bayCenterZ = prCenterZ - 4;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    // Dua shelter di utara deret parkir, menghadap apron.
    [prCenterX - 9, prCenterX + 9].forEach((sx) => {
      const sz = prCenterZ + 3.5;
      const halfW = 4.5;
      const halfD = 1.6;
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, steelGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(0.25, 2.85, 0.25, sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5), 0, steelGeos);
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    // Totem informasi di sisi timur plaza, di luar koridor shelter.
    makeBox(0.3, 3.75, 0.3, prCenterX + 12, 1.875, prCenterZ, 0, steelGeos);
    makeBox(4.4, 1.6, 0.24, prCenterX + 12, 3.55, prCenterZ, 0, signGeos);

    // Enam pohon peneduh di luar tepi plaza, jauh dari apron.
    [
      { x: prCenterX - 18, z: prCenterZ - 6, scale: 0.92 },
      { x: prCenterX - 18, z: prCenterZ + 4, scale: 0.98 },
      { x: prCenterX + 19, z: prCenterZ - 6, scale: 1.0 },
      { x: prCenterX + 19, z: prCenterZ + 4, scale: 0.9 },
      { x: prCenterX - 8, z: prCenterZ - 12, scale: 0.94 },
      { x: prCenterX + 8, z: prCenterZ - 12, scale: 1.02 }
    ].forEach((tree) => treePositions.push(tree));

    // Delapan lampu taman rendah di tepi plaza. Kepala lampu memakai mesh papan
    // yang sudah menyala malam, jadi tidak ada draw call maupun PointLight baru.
    const bollardCount = 8;
    const bollardInsetX = VOID_J_PR_PLOT.w * 0.5 - 1.6;
    const bollardInsetZ = VOID_J_PR_PLOT.d * 0.5 - 1.4;
    for (let i = 0; i < bollardCount; i++) {
      const bx = prCenterX + (i < bollardCount / 2 ? -bollardInsetX : bollardInsetX);
      const bz = prCenterZ + ((i % 4) / 3 - 0.5) * 2 * bollardInsetZ;
      makeBox(0.18, 1.3, 0.18, bx, 0.85, bz, 0, steelGeos);
      makeBox(0.34, 0.22, 0.34, bx, 1.55, bz, 0, signGeos);
    }

    // =========================================================================
    // 2. ENAM FEEDER HALTE DI GERBANG ANCHOR
    // Sisi peron dipilih agar menghadap tapak anchor dan bebas dari massa
    // bangunan, waterway, serta apron P&R.
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte Stasiun Ancol', shortName: 'Stasiun Ancol', road: 'Jalan Budi Mulya Utara Raya', near: [230.7, -894], side: 1 },
      { name: 'Halte Taman Impian Jaya Ancol', shortName: 'Taman Impian Jaya Ancol', road: 'Pantai Indah', near: [160.3, -1021], side: 1 },
      { name: 'Halte JIS', shortName: 'JIS', road: 'Jalan Sunter Permai Raya', near: [530, -925.4], side: 1 },
      { name: 'Halte Rusunawa Sunter Jaya', shortName: 'Rusunawa Sunter Jaya', road: 'Jalan Sunter Karya', near: [651.3, -752.1], side: -1 },
      { name: 'Halte RSUD Koja', shortName: 'RSUD Koja', road: 'Jalan Alur Laut', near: [1073.7, -942], side: 1 },
      { name: 'Halte Pademangan', shortName: 'Pademangan', road: 'Jalan Pademangan VI', near: [305, -888.2], side: 1 }
    ];

    const findRoadPoint = (roadName, near) => {
      let best = null;
      VOID_J_OSM.roads.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      // Peron 12 m x 2,6 m sejajar jalan, kanopi gable di empat kolom.
      makeBox(2.6, 0.7, 12, hx, 0.35, hz, road.angle);
      const cosA = Math.cos(road.angle);
      const sinA = Math.sin(road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle);

      // Bangku beton dan papan rute di ujung peron.
      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.925, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      // Label DOM mengambang 3,1 unit di atas kanopi (puncak y 3,61).
      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidj-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidj-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidj-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voidj-transit-tree-trunks';
      foliageMesh.name = 'voidj-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidJTransitLabels = [
      {
        name: 'Park and Ride Ancol',
        shortName: 'P&R Ancol',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidJTransitStats = {
      parkAndRide: 'Park and Ride Ancol',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      gardenLights: bollardCount,
      drawCalls: 5
    };
  }

  /**
   * Void I Tahap 3: Infill urban fabric Bintaro-Jurangmangu-Petukangan-Ulujami-Gandaria.
   *
   * 1. Rumah kampung/perumahan beratap pelana di zona Bintaro, Jurangmangu,
   *    Pondok Betung, Petukangan, Ulujami, Gandaria Selatan, dan Cipete.
   * 2. Ruko menyusur rantai jalan OSM Void I, kedua sisi koridor.
   * 3. Gudang ringan di klaster Petukangan, Pondok Betung, dan Ulujami.
   * 4. Seluruh massa menjadi 5 InstancedMesh plus jendela malam; 6 draw call tanpa PointLight.
   */
  buildVoidIInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const waterSegments = [];
    VOID_I_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidIWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    // Tapak anchor dan blok lama (Jakarta Selatan inti, strip selatan Void C)
    // tetap harus kosong agar tidak ada massa dobel di wilayah jahitan.
    const insideAnchorExclusion = (x, z, margin) => this.isInsideVoidIAnchorSite(x, z) ||
      VOID_I_ANCHOR_SITES.some(
        ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
          z > minZ - margin && z < maxZ + margin
      );

    const insideLegacyInfill = (x, z, margin) => VOID_I_LEGACY_INFILL_RECTS.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Ruko berdiri di tepi koridornya sendiri; segmen milik deret memakai
    // batas lebih rapat, pola yang sama dengan infill Void C/D/E/F/G/H.
    const isBlocked = (x, z, radius, ignoreWays) => {
      if (ignoreWays) {
        for (const s of this.getVoidIRoadSegments()) {
          const pad = ignoreWays.has(s.way) ? s.halfWidth + radius - 2 : s.halfWidth + radius + 2;
          if (distanceToSegment(x, z, s) < pad) return true;
        }
      } else if (this.isNearVoidIRoad(x, z, radius + 2)) {
        return true;
      }
      if (isNearVoidIWater(x, z)) return true;
      if (this.isInsideVoidIWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (insideAnchorExclusion(x, z, radius * 0.5)) return true;
      if (insideLegacyInfill(x, z, radius * 0.5)) return true;
      // Double track KRL plus ballast lebih lebar dari rel tunggal Void lain.
      if (this.isNearVoidIRail(x, z, 10 + radius)) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Boulevard Bintaro Jaya',
      'Jalan Ciledug Raya',
      'Jalan Raden Ajeng Kartini',
      'Jalan RC. Veteran',
      'Jalan Raya Pasar Jumat',
      'Jalan Tegal Rotan Raya',
      'Jalan Bintaro Utama 3A',
      'Jalan Gedung Hijau Raya',
      'Jalan Bintaro Permai',
      'Jalan Ceger Raya'
    ]);
    const shophouseWaysByName = new Map();
    VOID_I_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreWays) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0;
          const d = 5.2 + hash * 1.5;
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreWays) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, chain.ways));
    });

    const warehouseZones = [
      // W1 Petukangan: pergudangan ringan antara Tol Ulujami-Serpong dan Ciledug Raya.
      { minX: -1000, maxX: -920, minZ: 760, maxZ: 840, stepX: 18, stepZ: 18 },
      // W2 Pondok Betung: gudang di barat koridor RC. Veteran.
      { minX: -1260, maxX: -1180, minZ: 700, maxZ: 780, stepX: 18, stepZ: 18 },
      // W3 Ulujami selatan: gudang tepi Jalan Raya Pasar Jumat.
      { minX: -880, maxX: -820, minZ: 1000, maxZ: 1060, stepX: 18, stepZ: 18 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 15 + hash * 4;
          const d = 16 + (1 - hash) * 5;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 2;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 2;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // R1 Bintaro Jaya barat: perumahan di barat Bintaro Jaya Xchange.
      { minX: -1510, maxX: -1300, minZ: 1160, maxZ: 1310, step: 5.6 },
      // R2 Bintaro Jaya selatan: perumahan sektor selatan danau.
      { minX: -1510, maxX: -1280, minZ: 1310, maxZ: 1455, step: 5.6 },
      // R3 Jurangmangu: kampung di timur Stasiun Jurangmangu.
      { minX: -1280, maxX: -1100, minZ: 1250, maxZ: 1455, step: 5.6 },
      // R4 Pondok Betung: permukiman antara RC. Veteran dan Tol Ulujami-Serpong.
      { minX: -1320, maxX: -1120, minZ: 850, maxZ: 1240, step: 5.6 },
      // R5 Pondok Pucung: kampung di utara Universitas Budi Luhur.
      { minX: -1150, maxX: -1000, minZ: 620, maxZ: 1120, step: 5.6 },
      // R6 Petukangan Utara: permukiman tepi Ciledug Raya.
      { minX: -1020, maxX: -840, minZ: 580, maxZ: 880, step: 5.6 },
      // R7 Petukangan Selatan: rumah antara Ciledug Raya dan Pesanggrahan.
      { minX: -1020, maxX: -840, minZ: 870, maxZ: 1250, step: 5.6 },
      // R8 Ulujami: kampung padat di sekitar Pasar Ulujami.
      { minX: -860, maxX: -650, minZ: 800, maxZ: 1250, step: 5.6 },
      // R9 Gandaria Selatan: permukiman di selatan Gandaria City.
      { minX: -740, maxX: -590, minZ: 580, maxZ: 880, step: 5.6 },
      // R10 Cipete Utara: rumah di selatan blok Kebayoran.
      { minX: -620, maxX: -420, minZ: 980, maxZ: 1250, step: 5.6 },
      // R11 Lebak Bulus: permukiman di ujung selatan koridor MRT.
      { minX: -600, maxX: -250, minZ: 1100, maxZ: 1450, step: 5.6 },
      // R12 Rempoa: kampung di barat Bintaro.
      { minX: -1360, maxX: -1150, minZ: 580, maxZ: 890, step: 5.6 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidi-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidi-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidi-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidi-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voidi-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidi-night-windows'
    );

    this.voidIInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Void I Tahap 4 — lima feeder halte di gerbang anchor
   * Bintaro Jaya Xchange, Jurangmangu, Budi Luhur, Ulujami, dan Gandaria City.
   * Stasiun MRT Haji Nawi tidak diberi halte karena dek MRT tidak dilalui
   * jalan OSM; peron bus terdekat berjarak >100 unit dari tapak.
   */
  buildVoidITransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const glassGeos = [];
    const pavingGeos = [];
    const walkwayGeos = [];
    const crosswalkGeos = [];
    const refugeGeos = [];
    const bollardGeos = [];
    const halteLabels = [];
    const ISLAND_WIDTH = 1.4;
    const ISLAND_CLEARANCE = 1.8;

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    const halteSpecs = [
      { name: 'Halte Bintaro Jaya Xchange', shortName: 'Bintaro Jaya Xchange', road: 'Jalan Lingkar Bintaro Xchange', near: [-1350.6, 1283.7], side: -1 },
      { name: 'Halte Stasiun Jurangmangu', shortName: 'Stasiun Jurangmangu', road: 'Jalan Tegal Rotan Raya', near: [-1345.5, 1316.1], side: 1 },
      { name: 'Halte Universitas Budi Luhur', shortName: 'Universitas Budi Luhur', road: 'Jalan Ciledug Raya', near: [-1068.3, 586.9], side: -1 },
      { name: 'Halte Pasar Ulujami', shortName: 'Pasar Ulujami', road: 'Jalan Ciledug Raya', near: [-814.7, 606.5], side: -1 },
      { name: 'Halte Gandaria City', shortName: 'Gandaria City', road: "Jalan KH. Muhammad Syafi'i Hadzami", near: [-553.9, 718.9], side: -1 }
    ];

    const findRoadPoint = (roadName, near) => {
      let best = null;
      VOID_I_OSM.roads.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      // Peron 12 m x 2,6 m sejajar jalan, kanopi gable di empat kolom.
      makeBox(2.6, 0.7, 12, hx, 0.35, hz, road.angle);
      const cosA = Math.cos(road.angle);
      const sinA = Math.sin(road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle);

      // Dinding kaca di sisi darat, bangku beton, dan papan rute di ujung peron.
      makeBox(0.08, 1.9, 10.8, hx + nx * 1.15 * spec.side, 1.85, hz + nz * 1.15 * spec.side, road.angle, glassGeos);
      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.925, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      // Ubin taktil kuning di tepi peron sisi jalan.
      makeBox(0.5, 0.06, 11.4, hx - nx * 1.05 * spec.side, 0.73, hz - nz * 1.05 * spec.side, road.angle, pavingGeos);

      // Trotoar penghubung halte ke tepi tapak anchor terdekat.
      let anchorRect = null;
      let anchorDist = Infinity;
      let anchorX = hx;
      let anchorZ = hz;
      VOID_I_ANCHOR_SITES.forEach((rect) => {
        const cx = Math.max(rect[0], Math.min(hx, rect[1]));
        const cz = Math.max(rect[2], Math.min(hz, rect[3]));
        const d = Math.hypot(hx - cx, hz - cz);
        if (d < anchorDist) {
          anchorDist = d;
          anchorRect = rect;
          anchorX = cx;
          anchorZ = cz;
        }
      });
      if (anchorRect) {
        let dirX;
        let dirZ;
        if (anchorDist > 1) {
          dirX = (anchorX - hx) / anchorDist;
          dirZ = (anchorZ - hz) / anchorDist;
        } else {
          const ux = Math.sin(road.angle);
          const uz = Math.cos(road.angle);
          const towards = (anchorRect[0] + anchorRect[1] - 2 * hx) * ux +
            (anchorRect[2] + anchorRect[3] - 2 * hz) * uz >= 0 ? 1 : -1;
          dirX = ux * towards;
          dirZ = uz * towards;
        }
        const run = Math.min(18, Math.max(8, anchorDist + 6));
        const walkAngle = Math.atan2(dirX, dirZ);
        const walkMidX = hx + (dirX * run) / 2;
        const walkMidZ = hz + (dirZ * run) / 2;
        makeBox(2.4, 0.12, run, walkMidX, 0.36, walkMidZ, walkAngle, walkwayGeos);

        // Zebra melintang jalan di samping halte, terbelah dua oleh pulau tengah.
        const zebraX = road.x + sinA * 5;
        const zebraZ = road.z + cosA * 5;
        const halfWidth = (road.width - 2.4 - ISLAND_CLEARANCE) * 0.5;
        [-1, 1].forEach((side) => {
          const lateral = (ISLAND_WIDTH * 0.5 + 0.2 + halfWidth * 0.5) * side;
          for (let i = 0; i < 5; i++) {
            const shift = (i - 2) * 1.1;
            makeBox(
              halfWidth,
              0.02,
              0.55,
              zebraX + nx * lateral + sinA * shift,
              0.26,
              zebraZ + nz * lateral + cosA * shift,
              road.angle,
              crosswalkGeos
            );
          }
        });

        // Pulau penyeberangan: badan beton, taktil kuning dua ujung, dua bollard.
        makeBox(ISLAND_WIDTH, 0.14, 3.6, zebraX, 0.32, zebraZ, road.angle, refugeGeos);
        [-1, 1].forEach((dir) => {
          makeBox(0.9, 0.06, 0.5, zebraX + sinA * 1.3 * dir, 0.42, zebraZ + cosA * 1.3 * dir, road.angle, pavingGeos);
          makeBox(0.18, 1.0, 0.18, zebraX + sinA * 1.2 * dir, 0.89, zebraZ + cosA * 1.2 * dir, 0, bollardGeos);
          makeBox(0.24, 0.18, 0.24, zebraX + sinA * 1.2 * dir, 1.48, zebraZ + cosA * 1.2 * dir, 0, bollardGeos);
        });

        // Tiga bollard menyala di tepi walkway.
        const lateralX = dirZ;
        const lateralZ = -dirX;
        [-run / 3, 0, run / 3].forEach((along) => {
          const bx = walkMidX + dirX * along + lateralX * 1.35;
          const bz = walkMidZ + dirZ * along + lateralZ * 1.35;
          makeBox(0.18, 1.0, 0.18, bx, 0.86, bz, 0, bollardGeos);
          makeBox(0.24, 0.18, 0.24, bx, 1.45, bz, 0, bollardGeos);
        });
      }

      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidi-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidi-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidi-transit-sign',
      false
    );
    addMerged(
      glassGeos,
      new THREE.MeshStandardMaterial({
        color: 0x93c5fd,
        roughness: 0.16,
        metalness: 0.05,
        transparent: true,
        opacity: 0.38
      }),
      'voidi-transit-glass',
      false
    );
    addMerged(
      pavingGeos,
      new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.8 }),
      'voidi-transit-paving',
      false
    );
    addMerged(
      walkwayGeos,
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.9 }),
      'voidi-transit-walkways',
      false
    );
    addMerged(
      crosswalkGeos,
      new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.85 }),
      'voidi-transit-crosswalks',
      false
    );
    addMerged(
      refugeGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidi-transit-refuges',
      false
    );
    addMerged(
      bollardGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.3 }),
        { emissive: 0xfde68a, nightIntensity: 0.6 }
      ),
      'voidi-transit-bollards',
      false
    );

    this.voidITransitLabels = [...halteLabels];

    this.voidITransitStats = {
      halte: halteSpecs.map((spec) => spec.name),
      labels: this.voidITransitLabels.length,
      walkways: halteSpecs.length,
      crosswalks: halteSpecs.length,
      refuges: halteSpecs.length,
      bollards: halteSpecs.length * 5,
      drawCalls: 9
    };
  }

  isInsideVoidIAnchorSite(x, z) {
    return VOID_I_ANCHOR_SITES.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );
  }

  getVoidIRoadSegments() {
    if (!this.voidIRoadSegments) {
      const segments = [];
      VOID_I_OSM.roads.forEach((road) => {
        for (let i = 0; i < road.points.length - 1; i++) {
          segments.push({
            ax: road.points[i][0],
            az: road.points[i][1],
            bx: road.points[i + 1][0],
            bz: road.points[i + 1][1],
            halfWidth: road.width * 0.5,
            way: road
          });
        }
      });
      this.voidIRoadSegments = segments;
    }
    return this.voidIRoadSegments;
  }

  isNearVoidIRoad(x, z, clearance = 12) {
    for (const s of this.getVoidIRoadSegments()) {
      const pad = clearance + s.halfWidth;
      if (
        x < Math.min(s.ax, s.bx) - pad || x > Math.max(s.ax, s.bx) + pad ||
        z < Math.min(s.az, s.bz) - pad || z > Math.max(s.az, s.bz) + pad
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < pad) return true;
    }
    return false;
  }

  getVoidIRailSegments() {
    if (!this.voidIRailSegments) {
      const segments = [];
      const pushWay = (points, way) => {
        for (let i = 0; i < points.length - 1; i++) {
          segments.push({
            ax: points[i][0],
            az: points[i][1],
            bx: points[i + 1][0],
            bz: points[i + 1][1],
            way
          });
        }
      };
      VOID_I_OSM.railways.forEach((rail) => pushWay(rail.points, rail));
      pushWay(VOID_I_RAIL_CONNECTOR, { name: 'Jalur Kereta Api Tanah Abang–Merak', kind: 'rail' });
      this.voidIRailSegments = segments;
    }
    return this.voidIRailSegments;
  }

  isNearVoidIRail(x, z, clearance = 6) {
    for (const s of this.getVoidIRailSegments()) {
      if (
        x < Math.min(s.ax, s.bx) - clearance || x > Math.max(s.ax, s.bx) + clearance ||
        z < Math.min(s.az, s.bz) - clearance || z > Math.max(s.az, s.bz) + clearance
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < clearance) return true;
    }
    return false;
  }

  isInsideVoidIWaterBody(x, z, margin = 6) {
    for (const body of VOID_I_OSM.waterBodies) {
      const points = body.points;
      if (pointInPolygon(x, z, points)) return true;
      for (let i = 0; i < points.length - 1; i++) {
        const ax = points[i][0];
        const az = points[i][1];
        const bx = points[i + 1][0];
        const bz = points[i + 1][1];
        const dx = bx - ax;
        const dz = bz - az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < margin) return true;
      }
    }
    return false;
  }

  isInsideVoidJAnchorSite(x, z) {
    return VOID_J_ANCHOR_SITES.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );
  }

  getVoidJRoadSegments() {
    if (!this.voidJRoadSegments) {
      const segments = [];
      VOID_J_OSM.roads.forEach((road) => {
        for (let i = 0; i < road.points.length - 1; i++) {
          segments.push({
            ax: road.points[i][0],
            az: road.points[i][1],
            bx: road.points[i + 1][0],
            bz: road.points[i + 1][1],
            halfWidth: road.width * 0.5,
            way: road
          });
        }
      });
      this.voidJRoadSegments = segments;
    }
    return this.voidJRoadSegments;
  }

  isNearVoidJRoad(x, z, clearance = 12) {
    for (const s of this.getVoidJRoadSegments()) {
      const pad = clearance + s.halfWidth;
      if (
        x < Math.min(s.ax, s.bx) - pad || x > Math.max(s.ax, s.bx) + pad ||
        z < Math.min(s.az, s.bz) - pad || z > Math.max(s.az, s.bz) + pad
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < pad) return true;
    }
    return false;
  }

  getVoidJRailSegments() {
    if (!this.voidJRailSegments) {
      const segments = [];
      const pushWay = (points, way) => {
        for (let i = 0; i < points.length - 1; i++) {
          segments.push({
            ax: points[i][0],
            az: points[i][1],
            bx: points[i + 1][0],
            bz: points[i + 1][1],
            way
          });
        }
      };
      VOID_J_OSM.railways.forEach((rail) => pushWay(rail.points, rail));
      pushWay(VOID_J_RAIL_CONNECTOR, { name: 'Jalur KA Ancol-Tanjung Priok', kind: 'rail' });
      this.voidJRailSegments = segments;
    }
    return this.voidJRailSegments;
  }

  isNearVoidJRail(x, z, clearance = 6) {
    for (const s of this.getVoidJRailSegments()) {
      if (
        x < Math.min(s.ax, s.bx) - clearance || x > Math.max(s.ax, s.bx) + clearance ||
        z < Math.min(s.az, s.bz) - clearance || z > Math.max(s.az, s.bz) + clearance
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < clearance) return true;
    }
    return false;
  }

  isInsideVoidJWaterBody(x, z, margin = 6) {
    for (const body of VOID_J_OSM.waterBodies) {
      const points = body.points;
      if (pointInPolygon(x, z, points)) return true;
      for (let i = 0; i < points.length - 1; i++) {
        const ax = points[i][0];
        const az = points[i][1];
        const bx = points[i + 1][0];
        const bz = points[i + 1][1];
        const dx = bx - ax;
        const dz = bz - az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < margin) return true;
      }
    }
    return false;
  }

  isInsideVoidGAnchorSite(x, z) {
    return VOID_G_ANCHOR_SITES.some(
      ([x1, x2, z1, z2]) => x >= x1 - 2 && x <= x2 + 2 && z >= z1 - 2 && z <= z2 + 2
    );
  }

  getVoidGRoadSegments() {
    if (!this.voidGRoadSegments) {
      const segments = [];
      VOID_G_OSM.roads.forEach((road) => {
        for (let i = 0; i < road.points.length - 1; i++) {
          segments.push({
            ax: road.points[i][0],
            az: road.points[i][1],
            bx: road.points[i + 1][0],
            bz: road.points[i + 1][1],
            halfWidth: road.width * 0.5,
            way: road
          });
        }
      });
      this.voidGRoadSegments = segments;
    }
    return this.voidGRoadSegments;
  }

  isNearVoidGRoad(x, z, clearance = 12) {
    for (const s of this.getVoidGRoadSegments()) {
      const pad = clearance + s.halfWidth;
      if (
        x < Math.min(s.ax, s.bx) - pad || x > Math.max(s.ax, s.bx) + pad ||
        z < Math.min(s.az, s.bz) - pad || z > Math.max(s.az, s.bz) + pad
      ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < pad) return true;
    }
    return false;
  }

  isInsideVoidGWaterBody(x, z, margin = 6) {
    for (const body of VOID_G_OSM.waterBodies) {
      const points = body.points;
      if (pointInPolygon(x, z, points)) return true;
      for (let i = 0; i < points.length - 1; i++) {
        const ax = points[i][0];
        const az = points[i][1];
        const bx = points[i + 1][0];
        const bz = points[i + 1][1];
        const dx = bx - ax;
        const dz = bz - az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < margin) return true;
      }
    }
    return false;
  }

  isInsideVoidGTMII(x, z, margin = 0) {
    if (x > 985 - margin && x < 1095 + margin && z > 1504 - margin && z < 1599 + margin) return true;
    return Math.hypot(x - 1040.2, z - 1551.5) < 62 + margin;
  }

  /**
   * Void F Tahap 3: Infill urban fabric Cakung, Klender, Duren Sawit & Pulo Gebang.
   *
   * 1. Ruko dua sisi pada delapan koridor jalan utama timur Jakarta.
   * 2. Gudang ringan di tiga klaster industri dan logistik Cakung–Pulo Gebang.
   * 3. Rumah kampung pada sepuluh zona permukiman.
   * Total penambahan: lima InstancedMesh massa + jendela malam = 6 draw call.
   */
  buildVoidFInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const waterSegments = [];
    VOID_F_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidFWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    // Blok infill eksisting tidak memakai atap dan jendela malam; zona baru
    // dipangkas agar tidak menumpuk di atasnya.
    const existingInfillExclusions = [
      [860, 1040, -120, 20],   // Rawamangun komersial
      [1080, 1380, 180, 560],  // Duren Sawit & Pondok Bambu
      [1200, 1450, -140, 40],  // pabrik JIEP eksisting
      [740, 880, 280, 480]     // Cipinang
    ];
    const insideExistingInfill = (x, z, margin) => existingInfillExclusions.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    const insideAnchorExclusion = (x, z, margin) => VOID_F_ANCHOR_SITES.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Plaza Park and Ride Klender dipesan sebelum infill agar deret ruko
    // di sekitar Jalan Haji Darip tidak menutup lahan transit Tahap 4.
    const transitReservations = [
      [
        VOID_F_PR_PLOT.x - VOID_F_PR_PLOT.w / 2 - 6,
        VOID_F_PR_PLOT.x + VOID_F_PR_PLOT.w / 2 + 6,
        VOID_F_PR_PLOT.z - VOID_F_PR_PLOT.d / 2 - 6,
        VOID_F_PR_PLOT.z + VOID_F_PR_PLOT.d / 2 + 6
      ]
    ];
    const insideTransitReservation = (x, z, margin) => transitReservations.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Ruko berdiri di tepi koridornya sendiri; segmen milik deret memakai
    // batas lebih rapat, pola yang sama dengan infill Void C/D/E.
    const isBlocked = (x, z, radius, ignoreWays) => {
      if (ignoreWays) {
        for (const s of this.getVoidFRoadSegments()) {
          const pad = ignoreWays.has(s.way) ? s.halfWidth + radius - 2 : s.halfWidth + radius + 2;
          if (distanceToSegment(x, z, s) < pad) return true;
        }
      } else if (this.isNearVoidFRoad(x, z, radius + 2)) {
        return true;
      }
      if (isNearVoidFWater(x, z)) return true;
      if (insideAnchorExclusion(x, z, radius * 0.5)) return true;
      if (insideTransitReservation(x, z, radius)) return true;
      if (insideExistingInfill(x, z, radius * 0.5)) return true;
      if (distanceToCikarangRail(x, z) < 16) return true;
      if (distanceToVoidFKbt(x, z) < 24) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Bekasi Raya',
      'Jalan Pangeran Komarudin',
      'Jalan Dokter KRT Radjiman Widyodiningrat',
      'Jalan Jenderal Polisi RS. Soekanto',
      'Jalan Raya Penggilingan',
      'Jalan Pulo Gebang',
      'Jalan Bintara Raya',
      'Jalan Raya Pondok Kopi'
    ]);
    const shophouseWaysByName = new Map();
    VOID_F_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreWays) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0;
          const d = 5.2 + hash * 1.5;
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreWays) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, chain.ways));
    });

    const warehouseZones = [
      // W1 Cakung industri utara: gudang antara JIEP dan koridor Penggilingan.
      { minX: 1450, maxX: 1680, minZ: -140, maxZ: -60, stepX: 18, stepZ: 18 },
      // W2 Pulo Gebang logistik utara: pergudangan tepi Jalan Raya Bekasi.
      { minX: 1700, maxX: 1995, minZ: -140, maxZ: -20, stepX: 18, stepZ: 18 },
      // W3 Pulo Gebang hinterland: gudang kecil di selatan terminal.
      { minX: 1830, maxX: 1995, minZ: 320, maxZ: 375, stepX: 18, stepZ: 18 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 15 + hash * 4;
          const d = 16 + (1 - hash) * 5;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 2;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 2;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // R1 Cakung barat: kampung antara JIEP dan Klender.
      { minX: 1040, maxX: 1145, minZ: -145, maxZ: -5, step: 7.2 },
      // R2 Jatinegara Kaum: permukiman tepi Jalan Bekasi Timur.
      { minX: 960, maxX: 1145, minZ: 40, maxZ: 195, step: 7 },
      // R3 Pulogadung selatan: rumah petak pekerja industri.
      { minX: 1150, maxX: 1295, minZ: 80, maxZ: 160, step: 7 },
      // R4 Cipinang Muara: kampung tepi Kanal Banjir Timur.
      { minX: 960, maxX: 1080, minZ: 360, maxZ: 480, step: 7.2 },
      // R5 Malaka Sari selatan: permukiman di selatan Rusun Klender.
      { minX: 1380, maxX: 1520, minZ: 430, maxZ: 560, step: 7 },
      // R6 Pondok Kopi: kampung tepi Jalan Raya Pondok Kopi.
      { minX: 1560, maxX: 1700, minZ: 390, maxZ: 550, step: 7 },
      // R7 Bintara: permukiman padat tepi Jalan Bintara Raya.
      { minX: 1720, maxX: 1960, minZ: 400, maxZ: 540, step: 7.2 },
      // R8 Pulo Gebang utara: kampung antara terminal dan koridor Bekasi.
      { minX: 1700, maxX: 1995, minZ: 0, maxZ: 145, step: 7.2 },
      // R9 Cakung timur: kampung padat antara Penggilingan dan Klender Baru.
      { minX: 1450, maxX: 1680, minZ: -10, maxZ: 190, step: 7 },
      // R10 Buaran utara: permukiman di utara Stasiun Buaran.
      { minX: 1380, maxX: 1520, minZ: 185, maxZ: 250, step: 7 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidf-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidf-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidf-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidf-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voidf-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidf-night-windows'
    );

    this.voidFInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Void G Tahap 3: Infill urban fabric Pasar Rebo–Ciracas–Cipayung–Cibubur.
   *
   * 1. Rumah kampung/perumahan beratap pelana di sepuluh zona permukiman.
   * 2. Ruko dua sisi mengikuti tujuh koridor jalan OSM kawasan timur-tenggara.
   * 3. Gudang ringan di dua klaster logistik Pasar Rebo dan Cibubur.
   * 4. Mask jalan, kali, polygon situ, anchor, TMII, viaduk LRT, dan lahan P&R.
   * Total penambahan: lima InstancedMesh massa + jendela malam = 6 draw call.
   */
  buildVoidGInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const waterSegments = [];
    VOID_G_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    const isNearVoidGWater = (x, z) => {
      for (const s of waterSegments) {
        if (distanceToSegment(x, z, s) < s.half + 2) return true;
      }
      return false;
    };

    const insideAnchorExclusion = (x, z, margin) => VOID_G_ANCHOR_SITES.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Plaza Park and Ride Stasiun LRT Ciracas dipesan sebelum infill agar
    // deret rumah di zona R4 tidak menutup lahan transit Tahap 4.
    const transitReservations = [
      [
        VOID_G_PR_PLOT.x - VOID_G_PR_PLOT.w / 2 - 6,
        VOID_G_PR_PLOT.x + VOID_G_PR_PLOT.w / 2 + 6,
        VOID_G_PR_PLOT.z - VOID_G_PR_PLOT.d / 2 - 6,
        VOID_G_PR_PLOT.z + VOID_G_PR_PLOT.d / 2 + 6
      ],
      // Koridor driveway ke Jalam Beringin Raya ikut dipesan supaya plaza
      // tetap punya akses kendaraan saat infill mengisi sela jalan.
      [
        VOID_G_PR_DRIVEWAY.x - VOID_G_PR_DRIVEWAY.w / 2 - 4,
        VOID_G_PR_DRIVEWAY.x + VOID_G_PR_DRIVEWAY.w / 2 + 4,
        VOID_G_PR_DRIVEWAY.z - VOID_G_PR_DRIVEWAY.d / 2 - 2,
        VOID_G_PR_DRIVEWAY.z + VOID_G_PR_DRIVEWAY.d / 2 + 2
      ]
    ];
    const insideTransitReservation = (x, z, margin) => transitReservations.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Ruko berdiri di tepi koridornya sendiri; segmen milik deret memakai
    // batas lebih rapat, pola yang sama dengan infill Void C/D/E/F.
    const isBlocked = (x, z, radius, ignoreWays) => {
      if (ignoreWays) {
        for (const s of this.getVoidGRoadSegments()) {
          const pad = ignoreWays.has(s.way) ? s.halfWidth + radius - 2 : s.halfWidth + radius + 2;
          if (distanceToSegment(x, z, s) < pad) return true;
        }
      } else if (this.isNearVoidGRoad(x, z, radius + 2)) {
        return true;
      }
      if (isNearVoidGWater(x, z)) return true;
      if (this.isInsideVoidGWaterBody(x, z, 6 + radius * 0.5)) return true;
      if (insideAnchorExclusion(x, z, radius * 0.5)) return true;
      if (insideTransitReservation(x, z, radius)) return true;
      if (this.isInsideVoidGTMII(x, z, radius * 0.5 + 8)) return true;
      // Viaduk LRT Cibubur (LRT_CIBUBUR_CORRIDOR) tetap terbuka di atas rumah.
      if (distanceToLrtCibubur(x, z) < 14) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Raya Bogor',
      'Jalan Ciracas',
      'Jalan Kelapa Dua Wetan',
      'Jalan Setu Cipayung',
      'Jalan Cilangkap Raya',
      'Jalan Jambore Raya',
      'Jalan Transyogi'
    ]);
    const shophouseWaysByName = new Map();
    VOID_G_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreWays) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0;
          const d = 5.2 + hash * 1.5;
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreWays) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, chain.ways));
    });

    const warehouseZones = [
      // W1 Pasar Rebo logistik: gudang ringan tepi selatan Jalan Raya Bogor.
      { minX: 492, maxX: 572, minZ: 2320, maxZ: 2400, stepX: 18, stepZ: 18 },
      // W2 Cibubur logistik: pergudangan antara Jambore Raya dan Kranggan.
      { minX: 1190, maxX: 1280, minZ: 2340, maxZ: 2400, stepX: 18, stepZ: 18 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 15 + hash * 4;
          const d = 16 + (1 - hash) * 5;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 2;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 2;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // R1 Pasar Rebo barat: kampung tepi Jalan Raya Bogor.
      { minX: 420, maxX: 540, minZ: 1820, maxZ: 1940, step: 7.2 },
      // R2 Cibubur barat: permukiman antara Raya Bogor dan Insinyur Haji Juanda.
      { minX: 580, maxX: 700, minZ: 2300, maxZ: 2420, step: 7 },
      // R3 Cibubur barat daya: kampung tepi Jalan Insinyur Haji Juanda.
      { minX: 700, maxX: 820, minZ: 2460, maxZ: 2580, step: 7 },
      // R4 Ciracas: permukiman padat di utara Stasiun LRT Ciracas.
      { minX: 900, maxX: 1020, minZ: 1740, maxZ: 1860, step: 7.2 },
      // R5 Cibubur utara: rumah antara Jambore Raya dan Cibubur Junction.
      { minX: 940, maxX: 1060, minZ: 2220, maxZ: 2340, step: 7 },
      // R6 Cibubur tengah: kampung di utara gerbang Cibubur.
      { minX: 1060, maxX: 1180, minZ: 2340, maxZ: 2460, step: 7 },
      // R7 Cipayung barat: permukiman antara Setu Cipayung dan Cilangkap Raya.
      { minX: 1140, maxX: 1260, minZ: 1900, maxZ: 2020, step: 7.2 },
      // R8 Cipayung timur: kampung tepi Jalan Kranggan.
      { minX: 1300, maxX: 1420, minZ: 2380, maxZ: 2500, step: 7.2 },
      // R9 Cibubur selatan: permukiman barat Cibubur Junction.
      { minX: 900, maxX: 1020, minZ: 2540, maxZ: 2660, step: 7 },
      // R10 Cibubur tenggara: kampung antara Transyogi dan Kranggan.
      { minX: 1020, maxX: 1140, minZ: 2540, maxZ: 2660, step: 7 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidg-infill-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidg-infill-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidg-infill-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidg-infill-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voidg-infill-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidg-night-windows'
    );

    this.voidGInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Void G Tahap 4: Park-and-Ride Ciracas dan enam halte feeder kawasan
   * Pasar Rebo–Ciracas–Cipayung–Cibubur.
   *
   * 1. Plaza P&R di sisi timur Stasiun LRT Ciracas; lahan dan driveway
   *    dipesan lewat VOID_G_PR_PLOT/VOID_G_PR_DRIVEWAY di buildVoidGInfill.
   * 2. Enam peron 12 m x 2,6 m di bahu jalan OSM, lengkap dengan kanopi
   *    baja, bangku, dan papan rute.
   * 3. Tiga mesh gabungan plus dua InstancedMesh pohon: lima draw call.
   */
  buildVoidGTransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE CIRACAS
    // Plaza di sisi timur Stasiun LRT Ciracas, di lahan yang dipesan pada
    // buildVoidGInfill lewat VOID_G_PR_PLOT dan VOID_G_PR_DRIVEWAY.
    // =========================================================================
    const prCenterX = VOID_G_PR_PLOT.x;
    const prCenterZ = VOID_G_PR_PLOT.z;
    makeBox(VOID_G_PR_PLOT.w, 0.35, VOID_G_PR_PLOT.d, prCenterX, 0.175, prCenterZ);

    // Driveway beton ke Jalam Beringin Raya di utara plaza.
    makeBox(
      VOID_G_PR_DRIVEWAY.w,
      0.32,
      VOID_G_PR_DRIVEWAY.d,
      VOID_G_PR_DRIVEWAY.x,
      0.16,
      VOID_G_PR_DRIVEWAY.z
    );

    // Delapan slot parkir di sisi utara plaza, dua garis tepi membujur.
    const bayCount = 8;
    const bayWidth = 2.6;
    const bayStartX = prCenterX - (bayCount * bayWidth) / 2;
    const bayCenterZ = prCenterZ - 6.5;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    // Dua shelter penumpang di tengah plaza, punggung menghadap deret parkir
    // di utara agar penumpang menunggu menghadap driveway di utara.
    [prCenterX - 11, prCenterX + 11].forEach((sx) => {
      const sz = prCenterZ + 5.5;
      const halfW = 6;
      const halfD = 1.6;
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, steelGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(0.25, 2.85, 0.25, sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5), 0, steelGeos);
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    // Totem di pintu masuk barat plaza, menghadap Stasiun LRT Ciracas.
    makeBox(0.3, 3.75, 0.3, prCenterX - 21.5, 1.875, prCenterZ, 0, steelGeos);
    makeBox(5.2, 1.7, 0.26, prCenterX - 21.5, 3.6, prCenterZ, 0, signGeos);

    // Enam pohon peneduh di tepi plaza, di luar koridor driveway.
    [
      { x: prCenterX - 22, z: prCenterZ - 6, scale: 0.9 },
      { x: prCenterX - 22, z: prCenterZ + 6, scale: 0.96 },
      { x: prCenterX + 22, z: prCenterZ - 6, scale: 1.02 },
      { x: prCenterX + 22, z: prCenterZ + 6, scale: 0.88 },
      { x: prCenterX - 9, z: prCenterZ + 12, scale: 0.94 },
      { x: prCenterX + 9, z: prCenterZ + 12, scale: 1.0 }
    ].forEach((tree) => treePositions.push(tree));

    // =========================================================================
    // 2. ENAM FEEDER HALTE DI GERBANG ANCHOR
    // Sisi peron dipilih agar menghadap tapak anchor dan tidak menembus model
    // (terminal, RSUD, stasiun LRT, rusun, mabes, mal).
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte Terminal Kampung Rambutan', shortName: 'Terminal Kampung Rambutan', road: 'Jalan Mabes Hankam', near: [901.4, 1561.5], side: 1 },
      // Jalan Tahi Bonar Simatupang memotong tapak RSUD 146x110, jadi peron
      // berlabuh di bahu utara Jalan Raya Tengah agar tidak duduk di pelat RS.
      { name: 'Halte RSUD Pasar Rebo', shortName: 'RSUD Pasar Rebo', road: 'Jalan Raya Tengah', near: [516.0, 1477.4], side: 1 },
      { name: 'Halte Stasiun LRT Ciracas', shortName: 'Stasiun LRT Ciracas', road: 'Jalan Bina Marga', near: [914.5, 1869.5], side: 1 },
      { name: 'Halte Rusun Ciracas', shortName: 'Rusun Ciracas', road: 'Jalan Ciracas', near: [713.7, 1913.4], side: 1 },
      { name: 'Halte Mabes TNI Cilangkap', shortName: 'Mabes TNI Cilangkap', road: 'Jalan Hankam Cilangkap', near: [1186.0, 1925.1], side: 1 },
      { name: 'Halte Cibubur Junction', shortName: 'Cibubur Junction', road: 'Jalan Transyogi', near: [1042.4, 2570.3], side: 1 }
    ];

    const findRoadPoint = (roadName, near) => {
      let best = null;
      VOID_G_OSM.roads.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      // Peron 12 m x 2,6 m sejajar jalan, kanopi gable di empat kolom.
      makeBox(2.6, 0.7, 12, hx, 0.35, hz, road.angle);
      const cosA = Math.cos(road.angle);
      const sinA = Math.sin(road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle);

      // Bangku beton dan papan rute di ujung peron.
      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.925, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      // Anchor label DOM mengambang 3,1 unit di atas kanopi (puncak y 3,61).
      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidg-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidg-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidg-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voidg-transit-tree-trunks';
      foliageMesh.name = 'voidg-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidGTransitLabels = [
      {
        name: 'Park and Ride Ciracas',
        shortName: 'P&R Ciracas',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidGTransitStats = {
      parkAndRide: 'Park and Ride Ciracas',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      drawCalls: 5
    };
  }

  /**
   * Void F Tahap 4: Park-and-Ride Klender dan enam halte feeder kawasan
   * Cakung–Klender–Duren Sawit–Pulo Gebang.
   *
   * 1. Plaza P&R di utara Jalan Haji Darip, lahan dipesan lewat
   *    VOID_F_PR_PLOT di buildVoidFInfill.
   * 2. Enam peron 12 m x 2,6 m di bahu jalan OSM, lengkap dengan kanopi
   *    baja, bangku, dan papan rute.
   * 3. Tiga mesh gabungan plus dua InstancedMesh pohon: lima draw call.
   */
  buildVoidFTransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE KLENDER
    // Plaza di utara Jalan Haji Darip, di lahan kosong barat laut Stasiun
    // Klender. Reservasi lahan ada di buildVoidFInfill lewat VOID_F_PR_PLOT.
    // =========================================================================
    const prCenterX = VOID_F_PR_PLOT.x;
    const prCenterZ = VOID_F_PR_PLOT.z;
    makeBox(VOID_F_PR_PLOT.w, 0.35, VOID_F_PR_PLOT.d, prCenterX, 0.175, prCenterZ);

    // Driveway beton ke Jalan Haji Darip di selatan plaza.
    makeBox(8, 0.32, 14, prCenterX - 8, 0.16, prCenterZ + 17);

    // Delapan slot parkir di sisi utara plaza, dua garis tepi membujur.
    const bayCount = 8;
    const bayWidth = 2.6;
    const bayStartX = prCenterX - (bayCount * bayWidth) / 2;
    const bayCenterZ = prCenterZ - 6.5;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    // Dua shelter penumpang di tengah plaza, punggung menghadap deret parkir
    // di utara agar penumpang menunggu menghadap Jalan Haji Darip di selatan.
    [prCenterX - 11, prCenterX + 11].forEach((sx) => {
      const sz = prCenterZ + 5.5;
      const halfW = 6;
      const halfD = 1.6;
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, steelGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(0.25, 2.85, 0.25, sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5), 0, steelGeos);
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    // Totem di pintu masuk barat plaza, papan menghadap Jalan Haji Darip.
    makeBox(0.3, 3.75, 0.3, prCenterX - 21.5, 1.875, prCenterZ, 0, steelGeos);
    makeBox(5.2, 1.7, 0.26, prCenterX - 21.5, 3.6, prCenterZ, 0, signGeos);

    // Enam pohon peneduh di tepi plaza dan sisi utara.
    [
      { x: prCenterX - 21, z: prCenterZ - 8, scale: 0.9 },
      { x: prCenterX + 21, z: prCenterZ - 8, scale: 0.96 },
      { x: prCenterX - 21, z: prCenterZ + 8, scale: 1.02 },
      { x: prCenterX + 21, z: prCenterZ + 8, scale: 0.88 },
      { x: prCenterX - 8, z: prCenterZ - 13, scale: 0.94 },
      { x: prCenterX + 8, z: prCenterZ - 13, scale: 1.0 }
    ].forEach((tree) => treePositions.push(tree));

    // =========================================================================
    // 2. ENAM FEEDER HALTE DI GERBANG ANCHOR
    // Sisi peron dipilih agar menghadap tapak anchor dan tidak menembus model
    // (stasiun, terminal, kawasan industri, rusun).
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte Stasiun Klender', shortName: 'Stasiun Klender', road: 'Jalan Pahlawan Revolusi', near: [1088, 308], side: -1 },
      { name: 'Halte Stasiun Buaran', shortName: 'Stasiun Buaran', road: 'Jalan Radin Inten', near: [1417, 340], side: 1 },
      { name: 'Halte Stasiun Klender Baru', shortName: 'Klender Baru', road: 'Jalan Raya Pondok Kopi', near: [1662, 363], side: -1 },
      // Ruas Raya Pulo Gebang di gerbang utara terminal berupa jalan ganda
      // yang menumpang tapak, dan Jalan Stasiun Cakung hanya 11,5 unit dari
      // rel, jadi peron berlabuh di bahu barat laut Jalan Pangeran Komarudin.
      { name: 'Halte Terminal Pulo Gebang', shortName: 'Terminal Pulo Gebang', road: 'Jalan Pangeran Komarudin', near: [1768, 162], side: -1 },
      { name: 'Halte Kawasan Industri Pulogadung', shortName: 'Kawasan Industri Pulogadung', road: 'Jalan Puloayang Raya', near: [1219, 94], side: 1 },
      { name: 'Halte Rusun Klender', shortName: 'Rusun Klender', road: 'Jalan Delima Raya', near: [1463, 348], side: -1 }
    ];

    const findRoadPoint = (roadName, near) => {
      let best = null;
      VOID_F_OSM.roads.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      // Peron duduk di bahu jalan; fasad ruko mulai pada half + 2,2 sehingga
      // kanopi tetap di depan bangunan tanpa menembus dinding.
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      // Peron 12 m x 2,6 m sejajar jalan, kanopi gable di empat kolom.
      // Trotoar OSM setinggi 0,4 jadi peron dinaikkan agar terbaca sebagai
      // platform, bukan tenggelam di dalam trotoar.
      makeBox(2.6, 0.7, 12, hx, 0.35, hz, road.angle);
      const cosA = Math.cos(road.angle);
      const sinA = Math.sin(road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle);

      // Bangku beton dan papan rute di ujung peron.
      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.925, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      // Anchor label DOM mengambang 3,1 unit di atas kanopi (puncak y 3,61).
      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidf-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidf-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidf-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voidf-transit-tree-trunks';
      foliageMesh.name = 'voidf-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidFTransitLabels = [
      {
        name: 'Park and Ride Klender',
        shortName: 'P&R Klender',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidFTransitStats = {
      parkAndRide: 'Park and Ride Klender',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      drawCalls: 5
    };
  }

  /**
   * Void E Tahap 3: Infill urban fabric Cilincing, Marunda, Rorotan & KBN Cakung.
   *
   * 1. Rumah kampung pada sepuluh zona permukiman tepi jalan OSM.
   * 2. Ruko dua sisi pada empat koridor jalan utama kawasan.
   * 3. Gudang industri di klaster KBN Cakung, Marunda, dan Cilincing industri.
   * Total penambahan: lima InstancedMesh massa + jendela malam = 6 draw call.
   */
  buildVoidEInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const waterSegments = [];
    VOID_E_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const isNearVoidEWater = (x, z) => {
      for (const s of waterSegments) {
        const dx = s.bx - s.ax;
        const dz = s.bz - s.az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < s.half) return true;
      }
      return false;
    };

    const anchorExclusions = [
      [1912, 2058, -1474, -1356], // Rusunawa Marunda
      [1837, 1903, -1464, -1412], // Rumah Si Pitung
      [1652, 1788, -1177, -1073], // Kawasan Logistik Marunda
      [1713, 1817, -1036, -954],  // Rusunawa Nagrak Cilincing
      [1486, 1634, -774, -666],   // KBN Cakung
      [1818, 1952, -749, -651]    // Kampung Rorotan
    ];
    const insideAnchorExclusion = (x, z, margin) => anchorExclusions.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    // Lahan Park and Ride Marunda dipesan sebelum infill agar deret ruko
    // koridor Jalan Marunda Makmur tidak menutup plaza transit Tahap 4.
    const transitReservations = [
      [1990, 2042, -1300, -1268]
    ];
    const insideTransitReservation = (x, z, margin) => transitReservations.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    // Ruko berdiri di tepi koridornya sendiri; segmen milik deret memakai
    // batas lebih rapat, pola yang sama dengan infill Void C dan Void D.
    const isBlocked = (x, z, radius, ignoreWays) => {
      if (ignoreWays) {
        for (const s of this.getVoidERoadSegments()) {
          const pad = ignoreWays.has(s.way) ? s.halfWidth + radius - 2 : s.halfWidth + radius + 2;
          if (distanceToSegment(x, z, s) < pad) return true;
        }
      } else if (this.isNearVoidERoad(x, z, radius + 2)) {
        return true;
      }
      if (isNearVoidEWater(x, z)) return true;
      if (insideAnchorExclusion(x, z, radius * 0.5)) return true;
      if (insideTransitReservation(x, z, radius)) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    // Tanpa environment map, slate gelap dengan metalness tinggi tampil nyaris
    // hitam; palet atap gudang dijaga di kisaran abu-abu menengah.
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Raya Cilincing',
      'Jalan Cakung Cilincing Timur',
      'Jalan Cakung Cilincing Barat',
      'Jalan Marunda Makmur'
    ]);
    const shophouseWaysByName = new Map();
    VOID_E_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreWays) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0;
          const d = 5.2 + hash * 1.5;
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreWays) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, chain.ways));
    });

    const warehouseZones = [
      // KBN Cakung: blok industri di sisi barat dan timur kawasan berikat.
      { minX: 1370, maxX: 1470, minZ: -830, maxZ: -690, stepX: 18, stepZ: 18 },
      { minX: 1650, maxX: 1770, minZ: -810, maxZ: -700, stepX: 18, stepZ: 18 },
      // Marunda: koridor logistik di selatan tapak logistik dan timur Rusunawa.
      { minX: 1650, maxX: 1770, minZ: -1060, maxZ: -1000, stepX: 18, stepZ: 18 },
      { minX: 1800, maxX: 1900, minZ: -1210, maxZ: -1100, stepX: 18, stepZ: 18 },
      // Cilincing industri: tepi barat Jalan Cakung Cilincing Barat.
      { minX: 1335, maxX: 1430, minZ: -1010, maxZ: -900, stepX: 18, stepZ: 18 },
      // Cilincing industri utara: tepi utara Jalan Raya Cilincing Koja.
      { minX: 1340, maxX: 1420, minZ: -1190, maxZ: -1030, stepX: 18, stepZ: 18 },
      // KBN Cakung utara: tepi utara kawasan berikat.
      { minX: 1440, maxX: 1600, minZ: -652, maxZ: -600, stepX: 18, stepZ: 18 },
      // KBN Cakung barat: sisa blok industri tepi barat.
      { minX: 1330, maxX: 1380, minZ: -810, maxZ: -700, stepX: 18, stepZ: 18 },
      // Cakung timur: gudang kecil antara Jalan Cakung Cilincing Timur dan kanal.
      { minX: 1680, maxX: 1790, minZ: -950, maxZ: -860, stepX: 18, stepZ: 18 },
      // Cakung timur selatan: gudang antara Nagrak dan Marunda.
      { minX: 1800, maxX: 1870, minZ: -1060, maxZ: -880, stepX: 18, stepZ: 18 },
      // KBN Cakung timur: gudang tepi Jalan Cakung Cilincing Barat.
      { minX: 1680, maxX: 1750, minZ: -660, maxZ: -600, stepX: 18, stepZ: 18 },
      // Marunda tengah: gudang antara Sungai Tiram dan Jalan Marunda Makmur.
      { minX: 1980, maxX: 2050, minZ: -1180, maxZ: -1060, stepX: 18, stepZ: 18 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 15 + hash * 4;
          const d = 16 + (1 - hash) * 5;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 2;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 2;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // Cilincing: kampung padat antara Jalan Raya Cilincing dan Kebantenan.
      { minX: 1430, maxX: 1560, minZ: -1270, maxZ: -1155, step: 7.2 },
      // Kebantenan: permukiman tepi Jalan Madya Kebantenan.
      { minX: 1440, maxX: 1570, minZ: -1145, maxZ: -1050, step: 7.0 },
      // Cilincing timur: rumah petak pekerja pelabuhan.
      { minX: 1580, maxX: 1690, minZ: -1300, maxZ: -1220, step: 7.2 },
      // Marunda Pulo: kampung nelayan di selatan Rusunawa Marunda.
      { minX: 1880, maxX: 1990, minZ: -1330, maxZ: -1240, step: 7.2 },
      // Marunda Baru: permukiman tepi Jalan Marunda Makmur.
      { minX: 1970, maxX: 2070, minZ: -1240, maxZ: -1160, step: 7.0 },
      // Sekitar Rumah Si Pitung: kampung lama Marunda.
      { minX: 1760, maxX: 1840, minZ: -1480, maxZ: -1400, step: 7.0 },
      // Nagrak: kampung di barat tapak Rusunawa Nagrak.
      { minX: 1620, maxX: 1710, minZ: -1010, maxZ: -950, step: 7.2 },
      // Sungai Tiram: deret rumah tepi Jalan Sungai Tiram.
      { minX: 1880, maxX: 1980, minZ: -1180, maxZ: -1090, step: 7.2 },
      // Rorotan: kampung padat tepi Cakung Drain.
      { minX: 1750, maxX: 1815, minZ: -790, maxZ: -690, step: 7.0 },
      // Rorotan timur: permukiman tepi Jalan Rorotan IX.
      { minX: 1960, maxX: 2080, minZ: -760, maxZ: -660, step: 7.2 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voide-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voide-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voide-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voide-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseRoofItems,
      'voide-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voide-night-windows'
    );

    this.voidEInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Void D Tahap 3: Infill urban fabric Kamal Muara, PIK, Kapuk, Teluk Gong
   * dan Muara Baru.
   *
   * 1. Rumah kampung 2-3 lantai pada lima zona permukiman.
   * 2. Ruko dua sisi pada tujuh koridor jalan OSM.
   * 3. Gudang logistik di klaster Kamal Cengkareng, Kapuk, dan Muara Baru.
   * Total penambahan: lima InstancedMesh massa + jendela malam = 6 draw call.
   */
  buildVoidDInfill() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const pointInWaterPolygon = (x, z, points) => {
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const xi = points[i][0];
        const zi = points[i][1];
        const xj = points[j][0];
        const zj = points[j][1];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
          inside = !inside;
        }
      }
      return inside;
    };

    const waterSegments = [];
    VOID_D_OSM.waterways.forEach((waterway) => {
      for (let i = 0; i < waterway.points.length - 1; i++) {
        waterSegments.push({
          ax: waterway.points[i][0],
          az: waterway.points[i][1],
          bx: waterway.points[i + 1][0],
          bz: waterway.points[i + 1][1],
          half: waterway.width * 0.5 + 4
        });
      }
    });

    const isNearVoidDWater = (x, z) => {
      for (const s of waterSegments) {
        const dx = s.bx - s.ax;
        const dz = s.bz - s.az;
        const len2 = dx * dx + dz * dz;
        let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) < s.half) return true;
      }
      for (const polygon of VOID_D_OSM.waterPolygons) {
        if (pointInWaterPolygon(x, z, polygon.points)) return true;
        for (let i = 0; i < polygon.points.length; i++) {
          const a = polygon.points[i];
          const b = polygon.points[(i + 1) % polygon.points.length];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((x - a[0]) * dx + (z - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          if (Math.hypot(x - (a[0] + t * dx), z - (a[1] + t * dz)) < 5) return true;
        }
      }
      return false;
    };

    const anchorExclusions = [
      [-1165, -1055, -1335, -1245], // PIK Avenue
      [-1192, -1068, -1455, -1343], // Pantai Maju PIK
      [-1037, -913, -1287, -1183],  // TWA Angke Kapuk
      [-1277, -1183, -1252, -1178], // Kampung Nelayan Kamal Muara
      [-630, -526, -852, -778],     // Teluk Gong
      [-498, -362, -1303, -1207]    // PPS Nizam Zachman
    ];
    const insideAnchorExclusion = (x, z, margin) => anchorExclusions.some(
      ([minX, maxX, minZ, maxZ]) => x > minX - margin && x < maxX + margin &&
        z > minZ - margin && z < maxZ + margin
    );
    // Blok prosedural Pluit/Penjaringan: townhouse, mangrove, Waduk Pluit,
    // seawall, dan viaduk tol sudah menempati area ini.
    const pluitExclusion = { minX: -800, maxX: -350, minZ: -1120, maxZ: -880 };
    const insidePluitExclusion = (x, z, margin) => x > pluitExclusion.minX - margin &&
      x < pluitExclusion.maxX + margin &&
      z > pluitExclusion.minZ - margin && z < pluitExclusion.maxZ + margin;

    const distanceToSegment = (x, z, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      let t = len2 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
    };

    // Ruko berdiri di tepi koridornya sendiri; segmen milik deret memakai
    // batas lebih rapat, pola yang sama dengan infill Void C.
    const isBlocked = (x, z, radius, ignoreWays) => {
      if (ignoreWays) {
        for (const s of this.getVoidDRoadSegments()) {
          const pad = ignoreWays.has(s.way) ? s.halfWidth + radius - 2 : s.halfWidth + radius + 2;
          if (distanceToSegment(x, z, s) < pad) return true;
        }
      } else if (this.isNearVoidDRoad(x, z, radius + 2)) {
        return true;
      }
      if (isNearVoidDWater(x, z)) return true;
      if (insideAnchorExclusion(x, z, radius * 0.5)) return true;
      if (insidePluitExclusion(x, z, radius)) return true;
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];
    const warehouseItems = [];
    const warehouseRoofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xa7f3d0)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const warehouseRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x1e293b)
    ];

    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseRoads = new Set([
      'Jalan Kapuk Raya',
      'Jalan Teluk Gong Raya',
      'Jalan Pantai Indah Selatan 1',
      'Jalan Pantai Indah Utara 1',
      'Jalan Kapuk Muara Raya',
      'Jalan Pluit Utara Raya',
      'Jalan Pantai Indah Kapuk'
    ]);
    const shophouseWaysByName = new Map();
    VOID_D_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (roadWidth, chain, ignoreWays) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0;
          const d = 5.2 + hash * 1.5;
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreWays) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(roadWidth, chain.points, chain.ways));
    });

    const warehouseZones = [
      // Pergudangan Kamal Cengkareng di antara Jl. Kapuk Cengkareng dan lingkar barat.
      { minX: -1340, maxX: -1150, minZ: -1000, maxZ: -780, stepX: 18, stepZ: 18 },
      { minX: -1340, maxX: -1150, minZ: -800, maxZ: -740, stepX: 18, stepZ: 18 },
      // Pergudangan Kapuk di timur Cengkareng Drain.
      { minX: -960, maxX: -860, minZ: -1000, maxZ: -850, stepX: 18, stepZ: 18 },
      { minX: -1040, maxX: -900, minZ: -1060, maxZ: -1010, stepX: 18, stepZ: 18 },
      { minX: -900, maxX: -820, minZ: -1060, maxZ: -1010, stepX: 18, stepZ: 18 },
      // Cold storage dan logistik Muara Baru di utara PPS Nizam Zachman.
      { minX: -600, maxX: -400, minZ: -1195, maxZ: -1120, stepX: 18, stepZ: 18 }
    ];
    warehouseZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 15 + hash * 4;
          const d = 16 + (1 - hash) * 5;
          const h = 7.5 + hash * 3.5;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 2;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 2;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          warehouseRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: warehouseRoofColors[Math.floor(hash * warehouseRoofColors.length) % warehouseRoofColors.length]
          });
        }
      }
    });

    const residentialZones = [
      // Kampung Kamal Muara dan Muara Angke.
      { minX: -1340, maxX: -1200, minZ: -1180, maxZ: -1040, step: 7.2 },
      // Townhouse Cordoba, Diamond Golf, dan Marina Indah PIK.
      { minX: -1220, maxX: -1090, minZ: -1260, maxZ: -1130, step: 7.0 },
      // Kapuk Muara di selatan TWA Angke Kapuk.
      { minX: -1050, maxX: -900, minZ: -1300, maxZ: -1150, step: 7.2 },
      // Kapuk Utara dan Pantai Indah Selatan.
      { minX: -1030, maxX: -760, minZ: -1060, maxZ: -800, step: 7.2 },
      // Kampung Teluk Gong dan Penjaringan utara.
      { minX: -720, maxX: -430, minZ: -900, maxZ: -800, step: 7.0 },
      // Kamal Muara utara sampai tepi Cengkareng Drain.
      { minX: -1340, maxX: -1210, minZ: -1040, maxZ: -950, step: 7.2 },
      // Strip Kapuk Utara di selatan Jalan Kapuk Raya.
      { minX: -1040, maxX: -760, minZ: -800, maxZ: -740, step: 7.2 },
      // Celah Penjaringan antara Pluit dan Teluk Gong.
      { minX: -760, maxX: -620, minZ: -880, maxZ: -800, step: 7.0 },
      // Konektor Kamal-PIK di barat PIK Avenue.
      { minX: -1200, maxX: -1060, minZ: -1200, maxZ: -1140, step: 7.2 },
      // Penjaringan timur di sisi Jalan Pluit Raya.
      { minX: -600, maxX: -380, minZ: -960, maxZ: -800, step: 7.0 },
      // Penjaringan utara mendekati batas clip.
      { minX: -720, maxX: -600, minZ: -800, maxZ: -740, step: 7.0 },
      // Kapuk Utara timur di atas Jalan Kapuk Muara Raya.
      { minX: -920, maxX: -780, minZ: -800, maxZ: -740, step: 7.2 },
      // Kamal Muara selatan, sisi barat Jalan Kapuk Muara Raya.
      { minX: -1200, maxX: -1100, minZ: -1130, maxZ: -1060, step: 7.0 }
    ];
    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.step) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.step) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidd-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidd-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidd-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidd-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.35 }),
      warehouseRoofItems,
      'voidd-warehouse-roofs'
    );

    const nightWindows = this.addInfillNightWindows(
      [...residentialItems, ...shophouseItems],
      'voidd-night-windows'
    );

    this.voidDInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      zones: residentialZones.length,
      corridors: shophouseRoads.size,
      nightWindows,
      drawCalls: 6
    };
  }

  /**
   * Void D Tahap 4: transit kawasan Kamal Muara-PIK-Kapuk-Teluk Gong.
   *
   * 1. Park and Ride TWA Angke Kapuk di timur tapak TWA: plaza 44x22,
   *    delapan slot parkir, dua shelter, totem, enam pohon, dan driveway
   *    ke Jalan Pantai Indah Utara 2.
   * 2. Enam feeder halte berlabuh pada segmen OSM terdekat: PIK Avenue,
   *    TWA Angke Kapuk, Kapuk Raya, Kapuk Muara, Teluk Gong, Muara Baru.
   * 3. Tiga mesh gabungan (beton, baja, papan) plus dua InstancedMesh
   *    pohon = 5 draw call, tanpa PointLight dan material malam baru.
   */
  buildVoidDTransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE TWA ANGKE KAPUK
    // Plaza di timur tapak TWA (x -877..-833, z -1156..-1134), lahan kosong
    // di antara TWA dan Jalan Pantai Indah Utara 2.
    // =========================================================================
    const prCenterX = -855;
    const prCenterZ = -1145;
    makeBox(44, 0.35, 22, prCenterX, 0.175, prCenterZ);

    // Driveway beton ke Jalan Pantai Indah Utara 2 di utara plaza.
    makeBox(6, 0.32, 16, prCenterX, 0.16, -1126.5);

    // Delapan slot parkir di sisi selatan plaza, dua garis tepi membujur.
    const bayCount = 8;
    const bayWidth = 2.6;
    const bayStartX = prCenterX - (bayCount * bayWidth) / 2;
    const bayCenterZ = -1151.2;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    // Dua shelter penumpang di sisi utara plaza.
    [-867, -843].forEach((sx) => {
      const sz = -1138.5;
      const halfW = 6;
      const halfD = 1.6;
      // Atap shelter memakai baja gelap agar terbaca terhadap plaza beton.
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, steelGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(0.25, 2.85, 0.25, sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5), 0, steelGeos);
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    // Totem park-and-ride di pintu masuk timur plaza; tiang mencapai tanah
    // karena berdiri 2,5 unit di luar tepi plaza.
    makeBox(0.3, 3.75, 0.3, -830.5, 1.875, -1147, 0, steelGeos);
    makeBox(0.26, 1.7, 5.2, -830.5, 3.6, -1147, 0, signGeos);

    // Enam pohon peneduh di sudut plaza dan tepi driveway.
    [
      { x: -874, z: -1153, scale: 0.9 },
      { x: -836, z: -1153, scale: 0.96 },
      { x: -874, z: -1137, scale: 1.02 },
      { x: -836, z: -1137, scale: 0.88 },
      { x: -862, z: -1131, scale: 0.94 },
      { x: -848, z: -1131, scale: 1.0 }
    ].forEach((tree) => treePositions.push(tree));

    // =========================================================================
    // 2. ENAM FEEDER HALTE DI KORIDOR OSM
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte PIK Avenue', shortName: 'PIK Avenue', road: 'Jalan Pantai Indah Kapuk', near: [-1180, -1200], side: -1 },
      { name: 'Halte TWA Angke Kapuk', shortName: 'TWA Angke Kapuk', road: 'Jalan Pantai Indah Utara 2', near: [-870, -1119], side: 1 },
      { name: 'Halte Kapuk Raya', shortName: 'Kapuk Raya', road: 'Jalan Kapuk Raya', near: [-1050, -880], side: 1 },
      { name: 'Halte Kapuk Muara', shortName: 'Kapuk Muara', road: 'Jalan Kapuk Muara Raya', near: [-672, -900], side: 1 },
      { name: 'Halte Teluk Gong', shortName: 'Teluk Gong', road: 'Jalan Teluk Gong Raya', near: [-660, -808], side: 1 },
      { name: 'Halte Muara Baru', shortName: 'Muara Baru', road: 'Jalan Pluit Utara Raya', near: [-480, -1172], side: 1 }
    ];

    const findRoadPoint = (roadName, near) => {
      let best = null;
      VOID_D_OSM.roads.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      // Peron masuk bahu jalan; fasad ruko mulai pada half + 2,2 sehingga
      // kanopi tetap di depan bangunan tanpa menembus dinding.
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      // Peron 12 m x 2,6 m sejajar jalan, kanopi gable di empat kolom.
      // Trotoar OSM setinggi 0,4 jadi peron dinaikkan agar terbaca sebagai
      // platform, bukan tenggelam di dalam trotoar.
      makeBox(2.6, 0.7, 12, hx, 0.35, hz, road.angle);
      const cosA = Math.cos(road.angle);
      const sinA = Math.sin(road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle);

      // Bangku beton dan papan rute di ujung peron.
      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.925, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      // Anchor label DOM mengambang 3,1 unit di atas kanopi (puncak y 3,61).
      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voidd-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voidd-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voidd-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voidd-transit-tree-trunks';
      foliageMesh.name = 'voidd-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidDTransitLabels = [
      {
        name: 'Park and Ride TWA Angke Kapuk',
        shortName: 'P&R TWA Angke Kapuk',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidDTransitStats = {
      parkAndRide: 'Park and Ride TWA Angke Kapuk',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      drawCalls: 5
    };
  }

  /**
   * Void E Tahap 4: transit kawasan Cilincing-Marunda-Rorotan-KBN Cakung.
   *
   * 1. Park and Ride Marunda di utara Jalan Marunda Makmur: plaza 44x22,
   *    delapan slot parkir, dua shelter, totem, enam pohon, dan driveway
   *    ke badan jalan arteri.
   * 2. Enam feeder halte berlabuh pada segmen OSM terdekat di gerbang
   *    tiap anchor: Rusunawa Marunda, Si Pitung, Logistik Marunda,
   *    Rusunawa Nagrak, KBN Cakung, dan Kampung Rorotan.
   * 3. Tiga mesh gabungan (beton, baja, papan) plus dua InstancedMesh
   *    pohon = 5 draw call, tanpa PointLight dan material malam baru.
   */
  buildVoidETransit() {
    const concreteGeos = [];
    const steelGeos = [];
    const signGeos = [];
    const treePositions = [];
    const halteLabels = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. PARK AND RIDE MARUNDA
    // Plaza di utara Jalan Marunda Makmur, di antara arteri dan tapak
    // Rusunawa Marunda. Lahan ini dipesan di buildVoidEInfill lewat
    // transitReservations sehingga deret ruko koridor tidak menutupnya.
    // =========================================================================
    const prCenterX = 2016;
    const prCenterZ = -1284;
    makeBox(44, 0.35, 22, prCenterX, 0.175, prCenterZ);

    // Driveway beton ke Jalan Marunda Makmur di selatan plaza.
    makeBox(8, 0.32, 14, prCenterX, 0.16, -1269);

    // Delapan slot parkir di sisi utara plaza, dua garis tepi membujur.
    const bayCount = 8;
    const bayWidth = 2.6;
    const bayStartX = prCenterX - (bayCount * bayWidth) / 2;
    const bayCenterZ = -1290.5;
    const bayDepth = 4.4;
    for (let i = 0; i <= bayCount; i++) {
      const bx = bayStartX + i * bayWidth;
      makeBox(0.14, 0.05, bayDepth, bx, 0.37, bayCenterZ, 0, signGeos);
    }
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ - bayDepth / 2, 0, signGeos);
    makeBox(bayCount * bayWidth, 0.05, 0.14, prCenterX, 0.37, bayCenterZ + bayDepth / 2, 0, signGeos);

    // Dua shelter penumpang di tengah plaza, punggung menghadap deret parkir
    // di utara agar penumpang menunggu menghadap arteri di selatan.
    [2005, 2027].forEach((sx) => {
      const sz = -1278.5;
      const halfW = 6;
      const halfD = 1.6;
      makeBox(2 * halfW, 0.3, 2.2, sx, 3.15, sz, 0, steelGeos);
      makeBox(2 * halfW, 0.55, 0.16, sx, 3.0, sz - 1.1, 0, signGeos);
      [-1, 1].forEach((dirX) => {
        [-1, 1].forEach((dirZ) => {
          makeBox(0.25, 2.85, 0.25, sx + dirX * (halfW - 0.4), 1.775, sz + dirZ * (halfD - 0.5), 0, steelGeos);
        });
        makeBox(0.18, 2.3, 1.1, sx + dirX * (halfW - 0.3), 1.6, sz - halfD + 0.55, 0, steelGeos);
      });
      makeBox(0.8, 0.45, 3.8, sx, 0.58, sz, 0, concreteGeos);
      makeBox(0.14, 2.3, 0.14, sx + halfW - 0.9, 1.5, sz - halfD + 0.3, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, sx + halfW - 0.9, 2.35, sz - halfD + 0.3, 0, signGeos);
    });

    // Totem park-and-ride di pintu masuk barat plaza.
    makeBox(0.3, 3.75, 0.3, 1991.5, 1.875, prCenterZ, 0, steelGeos);
    makeBox(0.26, 1.7, 5.2, 1991.5, 3.6, prCenterZ, 0, signGeos);

    // Enam pohon peneduh di tepi plaza dan sisi driveway.
    [
      { x: 1996.5, z: -1292.5, scale: 0.9 },
      { x: 2035.5, z: -1292.5, scale: 0.96 },
      { x: 1996.5, z: -1283, scale: 1.02 },
      { x: 2036.5, z: -1283, scale: 0.88 },
      { x: 2009, z: -1270, scale: 0.94 },
      { x: 2023, z: -1270, scale: 1.0 }
    ].forEach((tree) => treePositions.push(tree));

    // =========================================================================
    // 2. ENAM FEEDER HALTE DI GERBANG ANCHOR
    // Sisi peron dipilih agar menghadap gerbang tapak dan tidak menembus
    // model anchor (rusun, gudang, rumah panggung).
    // =========================================================================
    const halteSpecs = [
      { name: 'Halte Rusunawa Marunda', shortName: 'Rusunawa Marunda', road: 'Jalan Marunda Empang', near: [1970, -1345], side: 1 },
      { name: 'Halte Rumah Si Pitung', shortName: 'Rumah Si Pitung', road: 'Jalan Jayapura', near: [1859, -1400], side: -1 },
      { name: 'Halte Kawasan Logistik Marunda', shortName: 'Logistik Marunda', road: 'Medan', near: [1690, -1063], side: -1 },
      { name: 'Halte Rusunawa Nagrak', shortName: 'Rusunawa Nagrak', road: 'Jalan Komplek Militer', near: [1828, -1046], side: 1 },
      // Dua ruas trunk 16 unit di sini nyaris tumpang tindih (selisih centerline
      // 7,1), sehingga sisi -1 pada Timur jatuh tepat di centerline Barat dan
      // peron terbaca sebagai median. Bahu luar barat menghadap tapak KBN dan
      // bebas dari jahitan dua koridor.
      { name: 'Halte KBN Cakung', shortName: 'KBN Cakung', road: 'Jalan Cakung Cilincing Barat', near: [1640, -700], side: 1 },
      // Jalan Rorotan XI seluruhnya berjalan di bawah pelat tapak kampung dan
      // hanya menyisakan 3,6 unit di luar pelat, jadi peron berlabuh di bahu
      // barat Jalan Malaka IV HB sembilan unit dari simpang gerbang kampung.
      { name: 'Halte Kampung Rorotan', shortName: 'Kampung Rorotan', road: 'Jalan Malaka IV HB', near: [1907.1, -639.8], side: 1 }
    ];

    const findRoadPoint = (roadName, near) => {
      let best = null;
      VOID_E_OSM.roads.forEach((road) => {
        if (road.name !== roadName) return;
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          let t = len2 ? ((near[0] - a[0]) * dx + (near[1] - a[1]) * dz) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          const d = Math.hypot(near[0] - x, near[1] - z);
          if (!best || d < best.d) {
            best = { x, z, d, angle: Math.atan2(dx, dz), width: road.width };
          }
        }
      });
      return best;
    };

    halteSpecs.forEach((spec) => {
      const road = findRoadPoint(spec.road, spec.near);
      if (!road) return;
      const nx = Math.cos(road.angle);
      const nz = -Math.sin(road.angle);
      // Peron duduk di bahu jalan; fasad ruko mulai pada half + 2,2 sehingga
      // kanopi tetap di depan bangunan tanpa menembus dinding.
      const offset = road.width * 0.5 - 0.2;
      const hx = road.x + nx * offset * spec.side;
      const hz = road.z + nz * offset * spec.side;

      // Peron 12 m x 2,6 m sejajar jalan, kanopi gable di empat kolom.
      // Trotoar OSM setinggi 0,4 jadi peron dinaikkan agar terbaca sebagai
      // platform, bukan tenggelam di dalam trotoar.
      makeBox(2.6, 0.7, 12, hx, 0.35, hz, road.angle);
      const cosA = Math.cos(road.angle);
      const sinA = Math.sin(road.angle);
      [-5.2, 5.2].forEach((lz) => {
        [-1.0, 1.0].forEach((lx) => {
          const px = hx + lx * cosA + lz * sinA;
          const pz = hz - lx * sinA + lz * cosA;
          makeBox(0.16, 2.7, 0.16, px, 1.85, pz, 0, steelGeos);
        });
      });
      this.addHalteCanopy(concreteGeos, steelGeos, hx, hz, road.angle);

      // Bangku beton dan papan rute di ujung peron.
      makeBox(0.7, 0.45, 3.6, hx - nx * 0.35, 0.925, hz - nz * 0.35, road.angle);
      const postX = hx + 4.8 * sinA;
      const postZ = hz + 4.8 * cosA;
      makeBox(0.14, 2.5, 0.14, postX, 1.6, postZ, 0, steelGeos);
      makeBox(0.12, 1.0, 2.4, postX, 2.35, postZ, road.angle, signGeos);

      // Anchor label DOM mengambang 3,1 unit di atas kanopi (puncak y 3,61).
      halteLabels.push({
        name: spec.name,
        shortName: spec.shortName,
        kind: 'halte',
        position: [hx, 6.4, hz]
      });
    });

    // =========================================================================
    // 3. MATERIAL GABUNGAN DAN INSTANCED POHON
    // =========================================================================
    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.72 }),
      'voide-transit-concrete',
      true
    );
    addMerged(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.42, metalness: 0.55 }),
      'voide-transit-steel',
      true
    );
    addMerged(
      signGeos,
      this.registerNightMaterial(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
        { emissive: 0xfff4d6, nightIntensity: 0.55 }
      ),
      'voide-transit-sign',
      false
    );

    if (treePositions.length > 0) {
      const dummy = new THREE.Object3D();
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.6, 5);
      const foliageGeo = new THREE.ConeGeometry(2.4, 5.6, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );
      trunkMesh.name = 'voide-transit-tree-trunks';
      foliageMesh.name = 'voide-transit-tree-foliage';

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 1.8 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 6.0 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidETransitLabels = [
      {
        name: 'Park and Ride Marunda',
        shortName: 'P&R Marunda',
        kind: 'park',
        position: [prCenterX, 7.6, prCenterZ]
      },
      ...halteLabels
    ];

    this.voidETransitStats = {
      parkAndRide: 'Park and Ride Marunda',
      parkingBays: bayCount,
      halte: halteSpecs.map((spec) => spec.name),
      trees: treePositions.length,
      drawCalls: 5
    };
  }

  /**
   * Void B Tahap 3: Infill permukiman Kalideres/Kembangan Utara dan kawasan industri
   * Cengkareng di sekitar koridor Daan Mogot, Kanal Mookervaart, dan CBC.
   *
   * 1. 130+ rumah kampung/perumahan 2-3 lantai dengan atap pelana.
   * 2. 70+ ruko di koridor jalan sekunder dan akses kawasan industri.
   * 3. 20+ gudang logistik di klaster CBC/Kalideres Utara.
   * 4. Dua akses kawasan industri, bahu jalan, dan pohon peneduh.
   * Total penambahan draw calls: 9.
   */
  buildVoidBInfillAndIndustry() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    // Prisma atap pelana: ridge sejajar sumbu Z lokal, alas di y=0.
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    // Masking koridor: seluruh jalan OSM, kanal, konektor Tahap 2, dan akses industri baru.
    const segments = [];
    const addSegment = (a, b, half, label, way) => {
      segments.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], half, label, way });
    };

    VOID_B_OSM.roads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        addSegment(road.points[i], road.points[i + 1], road.width * 0.5 + 3, road.name, road);
      }
    });
    const canal = VOID_B_OSM.waterways[0];
    for (let i = 0; i < canal.points.length - 1; i++) {
      addSegment(canal.points[i], canal.points[i + 1], canal.width * 0.5 + 8, canal.name);
    }
    addSegment([-880, -435], [-1250, -450], 15, 'Jalan Daan Mogot prosedural');
    addSegment([-1145, -446], [-1142, -486], 8, 'Akses RSUD Cengkareng');
    addSegment([-1142, -486], [-1144.9, -526.5], 8, 'Akses RSUD Cengkareng');
    addSegment([-1200, -448], [-1204, -505], 8, 'Akses Cengkareng Business City');
    addSegment([-1204, -505], [-1200, -560], 8, 'Akses Cengkareng Business City');
    addSegment([-1066.7, -389.2], [-1072, -393], 7, 'Akses Danau Rawa Buaya');
    addSegment([-1072, -393], [-1080, -400], 7, 'Akses Danau Rawa Buaya');

    const accessRoads = [
      {
        name: 'Akses Kawasan Industri Kalideres',
        width: 10,
        points: [[-1440, -446], [-1440, -700]]
      },
      {
        name: 'Akses Logistik Cengkareng',
        width: 10,
        points: [[-1200, -560], [-1200, -690], [-1030, -690]]
      }
    ];
    accessRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        addSegment(road.points[i], road.points[i + 1], road.width * 0.5 + 3, road.name, road);
      }
    });

    const landmarkExclusions = [
      { id: 'terminal-bus-kalideres', x: -1320, z: -450, halfX: 48, halfZ: 40 },
      { id: 'daan-mogot-mall', x: -1260, z: -460, halfX: 47, halfZ: 42 },
      { id: 'rsud-cengkareng', x: -1140, z: -520, halfX: 45, halfZ: 40 },
      { id: 'stasiun-rawa-buaya-hub', x: -1050, z: -446, halfX: 52, halfZ: 34 },
      { id: 'danau-rawa-buaya', x: -1080, z: -400, halfX: 49, halfZ: 44 },
      { id: 'cengkareng-business-city', x: -1200, z: -560, halfX: 49, halfZ: 42 }
    ];
    const existingExclusions = [
      // Deretan gudang Daan Mogot Pesing dari Tahap 3 Jakarta Barat.
      { x: -915, z: -432.5, halfX: 235, halfZ: 53 }
    ];

    const distToSegmentSq = (px, pz, s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const lenSq = dx * dx + dz * dz;
      let t = lenSq > 0 ? ((px - s.ax) * dx + (pz - s.az) * dz) / lenSq : 0;
      t = Math.max(0, Math.min(1, t));
      const cx = s.ax + dx * t;
      const cz = s.az + dz * t;
      return (px - cx) ** 2 + (pz - cz) ** 2;
    };

    const isBlocked = (x, z, radius, ignoreWays) => {
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        const dSq = distToSegmentSq(x, z, s);
        if (ignoreWays && s.way && ignoreWays.has(s.way)) {
          // Koridor sendiri: cukup jaga agar badan ruko tidak menimpa aspal.
          const ownLimit = s.half + radius - 2;
          if (dSq < ownLimit * ownLimit) return true;
          continue;
        }
        const limit = s.half + radius + 2;
        if (dSq < limit * limit) return true;
      }
      for (let i = 0; i < landmarkExclusions.length; i++) {
        const ex = landmarkExclusions[i];
        if (Math.abs(x - ex.x) < ex.halfX + radius && Math.abs(z - ex.z) < ex.halfZ + radius) return true;
      }
      for (let i = 0; i < existingExclusions.length; i++) {
        const ex = existingExclusions[i];
        if (Math.abs(x - ex.x) < ex.halfX + radius && Math.abs(z - ex.z) < ex.halfZ + radius) return true;
      }
      return false;
    };

    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    const residentialItems = [];
    const shophouseItems = [];
    const roofItems = [];

    const residentialColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xe7e5e4),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xd6d3d1),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfed7aa)
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];

    const residentialZones = [
      // Kalideres Utara & Pegadungan: permukiman padat di utara koridor Daan Mogot
      { minX: -1520, maxX: -1320, minZ: -720, maxZ: -560, stepX: 7.2, stepZ: 7.2 },
      // Kalideres Selatan & Semanan
      { minX: -1520, maxX: -1320, minZ: -440, maxZ: -260, stepX: 7.2, stepZ: 7.2 },
      // Rawa Buaya Barat / Duri Kosambi
      { minX: -1320, maxX: -1150, minZ: -440, maxZ: -250, stepX: 7.0, stepZ: 7.0 },
      // Kembangan Utara / Bojong Indah
      { minX: -1150, maxX: -970, minZ: -440, maxZ: -250, stepX: 7.0, stepZ: 7.0 },
      // Kembangan Baru / Cengkareng Timur
      { minX: -1150, maxX: -960, minZ: -400, maxZ: -280, stepX: 7.0, stepZ: 7.0 },
      // Cengkareng Barat / Flamboyan
      { minX: -1280, maxX: -1120, minZ: -550, maxZ: -470, stepX: 7.0, stepZ: 7.0 },
      // Taman Palem Lestari / Cengkareng Timur Utara
      { minX: -1120, maxX: -960, minZ: -720, maxZ: -560, stepX: 7.2, stepZ: 7.2 },
      // Citra Garden & Pegadungan Timur
      { minX: -1320, maxX: -1180, minZ: -720, maxZ: -590, stepX: 7.2, stepZ: 7.2 }
    ];

    residentialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + zoneIndex));
          const w = 5.6 + hash * 2.2;
          const d = 6.2 + (1 - hash) * 2.2;
          const h = 4.8 + hash * 2.4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 1.8;
          const pz = z + (((hash * 7.31) % 1) - 0.5) * 1.8;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          const roofD = d + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          residentialItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: residentialColors[Math.floor(hash * residentialColors.length) % residentialColors.length]
          });
          const roofH = 1.5 + hash * 0.9;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        }
      }
    });

    // Ruko mengikuti jalan sekunder; Daan Mogot dilewati agar tidak menimpa kanal.
    const shophouseRoads = new Set([
      'Jalan Kalideres Permai',
      'Jalan Duri Kosambi Raya',
      'Jalan Kembangan Raya',
      'Jalan Kembangan Utama',
      'Jalan Kembangan Utara',
      'Jalan Kembangan Baru',
      'Jalan Bumi Cengkareng Indah',
      'Jalan Terminal Rawa Buaya',
      'Jalan Daan Mogot Estate',
      'Jalan Rusunawa Pesakih'
    ]);
    const shophouseColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xfed7aa),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x1e293b),
      new THREE.Color(0xd97706)
    ];

    // OSM memecah koridor menjadi banyak way pendek; sambungkan dulu agar deret
    // ruko tidak berhenti di setiap persimpangan.
    const buildRoadChains = (ways) => {
      const keyOf = (p) => `${Math.round(p[0])}:${Math.round(p[1])}`;
      const pending = ways.map((road) => ({
        points: road.points.map((p) => [p[0], p[1]]),
        ways: new Set([road])
      }));
      const chains = [];
      while (pending.length > 0) {
        const chain = pending.pop();
        let extended = true;
        while (extended) {
          extended = false;
          const head = chain.points[0];
          const tail = chain.points[chain.points.length - 1];
          for (let i = 0; i < pending.length; i++) {
            const way = pending[i].points;
            if (keyOf(way[way.length - 1]) === keyOf(tail)) {
              chain.points.push(...way.slice(0, -1).reverse());
            } else if (keyOf(way[0]) === keyOf(tail)) {
              chain.points.push(...way.slice(1));
            } else if (keyOf(way[0]) === keyOf(head)) {
              chain.points.unshift(...way.slice(1).reverse());
            } else if (keyOf(way[way.length - 1]) === keyOf(head)) {
              chain.points.unshift(...way.slice(0, -1));
            } else {
              continue;
            }
            pending[i].ways.forEach((road) => chain.ways.add(road));
            pending.splice(i, 1);
            extended = true;
            break;
          }
        }
        chains.push(chain);
      }
      return chains;
    };

    const visitChain = (chain, spacing, visit) => {
      let offset = spacing * 0.5;
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        let cursor = offset;
        while (cursor <= len) {
          const t = cursor / len;
          visit(a[0] + dx * t, a[1] + dz * t, Math.atan2(dx, dz));
          cursor += spacing;
        }
        offset = cursor - len;
      }
    };

    const shophouseWaysByName = new Map();
    VOID_B_OSM.roads.forEach((road) => {
      if (!shophouseRoads.has(road.name)) return;
      if (!shophouseWaysByName.has(road.name)) shophouseWaysByName.set(road.name, []);
      shophouseWaysByName.get(road.name).push(road);
    });

    const placeShophouseRow = (name, roadWidth, chain, ignoreWays) => {
      visitChain(chain, 6.2, (bx, bz, angle) => {
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        [-1, 1].forEach((side) => {
          const hash = Math.abs(Math.sin(bx * 8.13 + bz * 4.71 + side * 3.7));
          const w = 7.5 + (1 - hash) * 2.0; // kedalaman dari jalan
          const d = 5.2 + hash * 1.5; // lebar fasad sepanjang jalan
          const h = 8.5 + hash * 4.0;
          const px = bx + nx * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const pz = bz + nz * (roadWidth * 0.5 + w * 0.5 + 1.2) * side;
          const radius = Math.max(w, d) * 0.5;
          const roofW = w + INFILL_ROOF_EAVE * 2;
          if (isBlocked(px, pz, radius, ignoreWays) || isRoofOccupied(px, pz, roofW, d, angle)) return;
          putRoof(px, pz, roofW, d, angle);
          shophouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            rotY: angle,
            color: shophouseColors[Math.floor(hash * shophouseColors.length) % shophouseColors.length]
          });
          const roofH = 1.8 + hash * 0.8;
          roofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d,
            rotY: angle,
            color: roofColors[Math.floor(hash * roofColors.length) % roofColors.length]
          });
        });
      });
    };

    shophouseWaysByName.forEach((ways, name) => {
      const roadWidth = Math.max(...ways.map((road) => road.width));
      buildRoadChains(ways).forEach((chain) => placeShophouseRow(name, roadWidth, chain.points, chain.ways));
    });
    // Ruko-workshop di sepanjang akses kawasan industri.
    accessRoads.forEach((road) => placeShophouseRow(road.name, road.width, road.points, new Set([road])));

    const warehouseItems = [];
    const industrialRoofItems = [];
    const warehouseColors = [
      new THREE.Color(0x64748b),
      new THREE.Color(0x94a3b8),
      new THREE.Color(0x475569),
      new THREE.Color(0x0e7490),
      new THREE.Color(0xb45309)
    ];
    const industrialRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x1e293b)
    ];
    const industrialZones = [
      // Klaster logistik utara CBC, dilayani Akses Logistik Cengkareng.
      { minX: -1250, maxX: -1040, minZ: -690, maxZ: -610, stepX: 20, stepZ: 20 },
      // Industri Kalideres Barat, dilayani Akses Kawasan Industri Kalideres.
      { minX: -1500, maxX: -1370, minZ: -570, maxZ: -490, stepX: 22, stepZ: 20 },
      // Gudang ringan di utara RSUD Cengkareng.
      { minX: -1085, maxX: -985, minZ: -600, maxZ: -555, stepX: 18, stepZ: 18 },
      // Pergudangan Kalideres Utara di barat laut CBC.
      { minX: -1500, maxX: -1360, minZ: -690, maxZ: -630, stepX: 22, stepZ: 20 },
      // Blok industri antara Mall Daan Mogot dan CBC.
      { minX: -1360, maxX: -1220, minZ: -620, maxZ: -560, stepX: 22, stepZ: 20 },
      // Ekspansi logistik timur, di utara RSUD Cengkareng.
      { minX: -1000, maxX: -940, minZ: -660, maxZ: -600, stepX: 18, stepZ: 18 }
    ];

    industrialZones.forEach((zone, zoneIndex) => {
      for (let x = zone.minX; x <= zone.maxX; x += zone.stepX) {
        for (let z = zone.minZ; z <= zone.maxZ; z += zone.stepZ) {
          const hash = Math.abs(Math.sin(x * 4.71 + z * 9.13 + zoneIndex));
          const w = 22 + hash * 7;
          const d = 26 + (1 - hash) * 8;
          const h = 8 + hash * 4;
          const radius = Math.max(w, d) * 0.5;
          const px = x + (hash - 0.5) * 4;
          const pz = z + (((hash * 5.7) % 1) - 0.5) * 4;
          const roofW = w + 1.4;
          const roofD = d + 1.4;
          if (isBlocked(px, pz, radius) || isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
          putRoof(px, pz, roofW, roofD);
          warehouseItems.push({
            x: px,
            y: h * 0.5,
            z: pz,
            w,
            h,
            d,
            color: warehouseColors[Math.floor(hash * warehouseColors.length) % warehouseColors.length]
          });
          const roofH = 1.6 + hash * 1.2;
          industrialRoofItems.push({
            x: px,
            y: h,
            z: pz,
            w: roofW,
            h: roofH,
            d: roofD,
            color: industrialRoofColors[Math.floor(hash * industrialRoofColors.length) % industrialRoofColors.length]
          });
        }
      }
    });

    const addInstanced = (geo, mat, items, name) => {
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      items.forEach((item, idx) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.set(0, item.rotY || 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, item.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      residentialItems,
      'voidb-houses'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.15 }),
      shophouseItems,
      'voidb-shophouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
      roofItems,
      'voidb-house-roofs'
    );
    addInstanced(
      baseBoxGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 }),
      warehouseItems,
      'voidb-warehouses'
    );
    addInstanced(
      roofGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.35 }),
      industrialRoofItems,
      'voidb-warehouse-roofs'
    );

    // Akses kawasan industri: satu mesh aspal + satu mesh bahu jalan.
    const accessRoadGeos = [];
    const accessShoulderGeos = [];
    accessRoads.forEach((road) => {
      for (let i = 0; i < road.points.length - 1; i++) {
        const [x1, z1] = road.points[i];
        const [x2, z2] = road.points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const angle = Math.atan2(dx, dz);
        const mx = (x1 + x2) * 0.5;
        const mz = (z1 + z2) * 0.5;

        const asphalt = new THREE.BoxGeometry(road.width, 0.25, len + 0.6);
        asphalt.rotateY(angle);
        asphalt.translate(mx, 0.125, mz);
        accessRoadGeos.push(asphalt);

        [-1, 1].forEach((side) => {
          const shoulder = new THREE.BoxGeometry(2.2, 0.32, len + 0.6);
          shoulder.rotateY(angle);
          shoulder.translate(
            mx + Math.cos(angle) * (road.width * 0.5 + 1.1) * side,
            0.16,
            mz - Math.sin(angle) * (road.width * 0.5 + 1.1) * side
          );
          accessShoulderGeos.push(shoulder);
        });
      }
    });

    const accessRoadMesh = new THREE.Mesh(
      BufferGeometryUtils.mergeGeometries(accessRoadGeos, false),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 })
    );
    accessRoadMesh.receiveShadow = true;
    this.proceduralGroup.add(accessRoadMesh);

    const accessShoulderMesh = new THREE.Mesh(
      BufferGeometryUtils.mergeGeometries(accessShoulderGeos, false),
      new THREE.MeshStandardMaterial({ map: TextureGenerator.createSidewalkTexture(), roughness: 0.8 })
    );
    accessShoulderMesh.receiveShadow = true;
    this.proceduralGroup.add(accessShoulderMesh);

    // Pohon peneduh di sepanjang akses industri.
    const treePositions = [];
    const addTree = (x, z, scale) => {
      if (treePositions.some((t) => Math.hypot(t.x - x, t.z - z) < 6)) return;
      treePositions.push({ x, z, scale });
    };
    for (let z = -470; z >= -680; z -= 26) {
      addTree(-1440 + 8.5, z, 0.9 + (Math.abs(z) % 3) * 0.05);
      addTree(-1440 - 8.5, z, 0.88 + (Math.abs(z) % 4) * 0.05);
    }
    for (let z = -610; z >= -680; z -= 28) {
      addTree(-1200 + 8.5, z, 0.92);
      addTree(-1200 - 8.5, z, 0.9);
    }
    for (let x = -1180; x <= -1050; x += 26) {
      addTree(x, -690 + 8.5, 0.94);
      addTree(x, -690 - 8.5, 0.9);
    }

    if (treePositions.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.26, 0.38, 4.2, 5);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.2, 6);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x3e2723, roughness: 0.9 }),
        treePositions.length
      );
      const foliageMesh = new THREE.InstancedMesh(
        foliageGeo,
        new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 }),
        treePositions.length
      );

      treePositions.forEach((tree, idx) => {
        dummy.position.set(tree.x, 2.1 * tree.scale, tree.z);
        dummy.scale.set(tree.scale, tree.scale, tree.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tree.x, 7.2 * tree.scale, tree.z);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }

    this.voidBInfillStats = {
      houses: residentialItems.length,
      shophouses: shophouseItems.length,
      warehouses: warehouseItems.length,
      industrialRoads: accessRoads.length,
      trees: treePositions.length,
      drawCalls: 9
    };
  }

  /**
   * Void B Tahap 4: Transit TransJakarta Koridor 3 & percabangan KA Bandara
   *
   * 1. Dua halte busway di bahu selatan Jl. Daan Mogot: Rawa Buaya dan Pesakih.
   * 2. Viaduk layang KA Bandara dari Stasiun Rawa Buaya, jembatan Kanal
   *    Mookervaart, dan portal KA BANDARA di sisi barat laut.
   * 3. Rel, catenary, pilar, dan kanopi digabung menjadi enam draw call statis.
   *    Kereta Railink dua gerbong dirender terpisah mengikuti kurva viaduk.
   */
  buildVoidBTransit() {
    const concreteGeos = [];
    const canopyGeos = [];
    const glassGeos = [];
    const halteSteelGeos = [];
    const viaductSteelGeos = [];

    const makeBox = (w, h, d, x, y, z, rotY = 0, target = concreteGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rotY !== 0) geo.rotateY(rotY);
      geo.translate(x, y, z);
      target.push(geo);
    };

    const addMerged = (geos, material, name, castShadow = false) => {
      if (geos.length === 0) return;
      const merged = BufferGeometryUtils.mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.proceduralGroup.add(mesh);
    };

    // =========================================================================
    // 1. HALTE BUSWAY KORIDOR 3 DI BAHU SELATAN DAAN MOGOT
    // =========================================================================
    const daanCenterZ = (x) => -435 + ((x + 880) / (-370)) * (-15);
    const daanAngle = Math.atan2(-370, -15);
    const daanNormalX = Math.cos(daanAngle);
    const daanNormalZ = -Math.sin(daanAngle);

    const halteStops = [
      { name: 'Halte Rawa Buaya', x: -1140 },
      { name: 'Halte Pesakih', x: -1190 }
    ];

    halteStops.forEach((stop) => {
      const cx = stop.x + daanNormalX * 16.8;
      const cz = daanCenterZ(stop.x) + daanNormalZ * 16.8;

      makeBox(3.6, 0.7, 18, cx, 0.35, cz, daanAngle);
      makeBox(4.2, 0.4, 18.4, cx, 3.8, cz, daanAngle, canopyGeos);

      [-2.0, 2.0].forEach((side) => {
        makeBox(
          0.16, 0.55, 18.4,
          cx + daanNormalX * side, 3.55, cz + daanNormalZ * side,
          daanAngle, canopyGeos
        );
      });

      [-1.55, 1.55].forEach((side) => {
        makeBox(
          0.1, 2.5, 14.5,
          cx + daanNormalX * side, 2.15, cz + daanNormalZ * side,
          daanAngle, glassGeos
        );
      });

      [-1.7, 1.7].forEach((lx) => {
        [-8.4, 8.4].forEach((lz) => {
          const px = cx + daanNormalX * lx + Math.sin(daanAngle) * lz;
          const pz = cz + daanNormalZ * lx + Math.cos(daanAngle) * lz;
          makeBox(0.18, 3.3, 0.18, px, 2.35, pz, 0, halteSteelGeos);
        });
      });
    });

    // =========================================================================
    // 2. VIADUK LAYANG KA BANDARA SOEKARNO-HATTA (RAILINK)
    // Titik awal di jalur timur Stasiun Rawa Buaya, memanjat ke y=8 lalu
    // menyusuri celah bebas di timur klaster industri dan utara gudang.
    // =========================================================================
    this.bandaraRailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1090, 0.6, -438),
      new THREE.Vector3(-1093, 1.4, -448),
      new THREE.Vector3(-1097, 3.0, -458),
      new THREE.Vector3(-1098, 4.6, -472),
      new THREE.Vector3(-1096, 6.0, -496),
      new THREE.Vector3(-1089, 6.4, -520),
      new THREE.Vector3(-1085, 7.2, -552),
      new THREE.Vector3(-1072, 7.9, -584),
      new THREE.Vector3(-1042, 8.0, -608),
      new THREE.Vector3(-1024, 8.0, -645),
      new THREE.Vector3(-1020, 8.0, -680),
      new THREE.Vector3(-1030, 8.0, -712),
      new THREE.Vector3(-1058, 8.0, -734),
      new THREE.Vector3(-1140, 8.0, -744),
      new THREE.Vector3(-1300, 8.0, -755),
      new THREE.Vector3(-1420, 8.0, -765),
      new THREE.Vector3(-1480, 8.0, -770)
    ], false, 'catmullrom', 0.15);
    this.bandaraRailCurveLength = this.bandaraRailCurve.getLength();

    const canal = VOID_B_OSM.waterways[0];
    const distToCanal = (x, z) => {
      let best = Infinity;
      for (let i = 0; i < canal.points.length - 1; i++) {
        const [ax, az] = canal.points[i];
        const [bx, bz] = canal.points[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const lenSq = dx * dx + dz * dz;
        let t = lenSq > 0 ? ((x - ax) * dx + (z - az) * dz) / lenSq : 0;
        t = Math.max(0, Math.min(1, t));
        best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
      }
      return best;
    };

    const samples = this.bandaraRailCurve.getSpacedPoints(140);
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      const angle = Math.atan2(dx, dz);
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      const mz = (a.z + b.z) * 0.5;

      // Dek girder beton hanya muncul setelah jalur meninggalkan ballast stasiun.
      if (my > 1.4) {
        makeBox(6.0, 0.7, len + 0.25, mx, my - 0.6, mz, angle);
      }

      [-1.4, 1.4].forEach((off) => {
        const nx = (-dz / len) * off;
        const nz = (dx / len) * off;
        makeBox(0.16, 0.2, len + 0.25, mx + nx, my - 0.18, mz + nz, angle, viaductSteelGeos);
        if (my > 2.5) {
          makeBox(0.05, 0.05, len + 0.2, mx + nx, my + 5.75, mz + nz, angle, viaductSteelGeos);
        }
      });
    }

    // Pilar pier berkala, dilewati di atas Kanal Mookervaart.
    for (let i = 6; i < samples.length - 6; i += 12) {
      const p = samples[i];
      if (p.y < 2.6) continue;
      if (distToCanal(p.x, p.z) < canal.width * 0.5 + 5) continue;
      const h = p.y - 0.95;
      if (h < 1.4) continue;
      makeBox(2.6, h, 2.6, p.x, h * 0.5, p.z);
      makeBox(4.6, 0.5, 4.6, p.x, h + 0.25, p.z);
    }

    // Jembatan baja di atas Kanal Mookervaart: dua girder memanjang.
    let canalSampleIndex = -1;
    let canalSampleDist = Infinity;
    samples.forEach((p, idx) => {
      const d = distToCanal(p.x, p.z);
      if (d < canalSampleDist) {
        canalSampleDist = d;
        canalSampleIndex = idx;
      }
    });
    if (canalSampleIndex > 0 && canalSampleIndex < samples.length - 1) {
      const c = samples[canalSampleIndex];
      const a = samples[canalSampleIndex - 1];
      const b = samples[canalSampleIndex + 1];
      const angle = Math.atan2(b.x - a.x, b.z - a.z);
      const nx = Math.cos(angle);
      const nz = -Math.sin(angle);
      [-2.2, 2.2].forEach((off) => {
        makeBox(0.7, 1.0, 30, c.x + nx * off, c.y - 1.35, c.z + nz * off, angle);
      });
    }

    // Catenary: tiang ganda, cross beam, dan kabel kontak di atas tiap rel.
    for (let i = 4; i < samples.length - 4; i += 12) {
      const p = samples[i];
      if (p.y < 2.5) continue;
      const a = samples[i - 1];
      const b = samples[i + 1];
      const angle = Math.atan2(b.x - a.x, b.z - a.z);
      const nx = Math.cos(angle);
      const nz = -Math.sin(angle);
      [-1, 1].forEach((side) => {
        makeBox(0.16, 5.9, 0.16, p.x + nx * 2.9 * side, p.y + 2.95, p.z + nz * 2.9 * side, 0, viaductSteelGeos);
      });
      makeBox(5.8, 0.16, 0.16, p.x, p.y + 5.95, p.z, angle, viaductSteelGeos);
    }

    // =========================================================================
    // 3. PORTAL & PAPAN NAMA KA BANDARA
    // =========================================================================
    const portal = samples[samples.length - 1];
    const portalPrev = samples[samples.length - 3];
    const portalAngle = Math.atan2(portal.x - portalPrev.x, portal.z - portalPrev.z);
    const portalNx = Math.cos(portalAngle);
    const portalNz = -Math.sin(portalAngle);

    [-6.2, 6.2].forEach((off) => {
      makeBox(1.0, 15, 1.0, portal.x + portalNx * off, 7.5, portal.z + portalNz * off, 0, viaductSteelGeos);
    });
    makeBox(13.4, 0.8, 1.0, portal.x, 14.6, portal.z, portalAngle, viaductSteelGeos);

    const signCanvas = document.createElement('canvas');
    signCanvas.width = 512;
    signCanvas.height = 128;
    const signCtx = signCanvas.getContext('2d');
    signCtx.fillStyle = '#0f3d6e';
    signCtx.fillRect(0, 0, 512, 128);
    signCtx.strokeStyle = '#f8fafc';
    signCtx.lineWidth = 8;
    signCtx.strokeRect(6, 6, 500, 116);
    signCtx.fillStyle = '#ffffff';
    signCtx.font = 'bold 64px Arial';
    signCtx.textAlign = 'center';
    signCtx.textBaseline = 'middle';
    signCtx.fillText('KA BANDARA', 256, 68);
    const signTexture = new THREE.CanvasTexture(signCanvas);
    signTexture.colorSpace = THREE.SRGBColorSpace;
    const portalSign = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 2),
      new THREE.MeshBasicMaterial({ map: signTexture, side: THREE.DoubleSide })
    );
    portalSign.position.set(portal.x, 16.1, portal.z);
    portalSign.rotation.y = Math.PI / 2;
    portalSign.name = 'voidb-transit-portal-sign';
    this.proceduralGroup.add(portalSign);

    addMerged(
      concreteGeos,
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.78 }),
      'voidb-transit-concrete',
      true
    );
    addMerged(
      canopyGeos,
      new THREE.MeshStandardMaterial({ color: 0x0284c7, metalness: 0.45, roughness: 0.35 }),
      'voidb-transit-canopy',
      true
    );
    addMerged(
      glassGeos,
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, transparent: true, opacity: 0.7 }),
      'voidb-transit-glass'
    );
    addMerged(
      halteSteelGeos,
      new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.7, roughness: 0.4 }),
      'voidb-transit-halte-steel'
    );
    addMerged(
      viaductSteelGeos,
      new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.8, roughness: 0.3 }),
      'voidb-transit-viaduct-steel',
      true
    );

    this.voidBTransitStats = {
      halte: halteStops.length,
      bandaraLength: Math.round(this.bandaraRailCurveLength),
      bandaraCars: 2,
      drawCalls: 6
    };
  }

  /**
   * Tahap 3 Jakarta Timur: Infill Urban Fabric, Distrik Residensial & Sentra Budaya/Komersial
   *
   * 1. 160+ Ruko komersial & koridor bisnis Rawamangun (Balai Pustaka & Pemuda), Jatinegara, dan Otista Cawang.
   * 2. 210+ Residensial modern Duren Sawit, Pondok Bambu & Cipinang (townhouse & perumahan asri).
   * 3. 28+ Fasilitas industri & pergudangan logistik Kawasan Industri Pulogadung (PT JIEP) & Hanggar Halim.
   * 4. 180+ Vegetasi perkotaan tropis: Sabuk Hijau Kanal Banjir Timur (KBT), Palem By-Pass DI Panjaitan & Hutan Kota TMII.
   * Retrofit atap pelana bersama + jendela malam menyatukan gaya dengan infill Void B-G.
   * Total penambahan draw calls: 3 massa + 1 atap + 1 jendela malam + 2 vegetasi = 7.
   */
  buildEastJakartaInfillAndDistricts() {
    const dummy = new THREE.Object3D();
    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    // Prisma atap pelana: ridge sejajar sumbu Z lokal, alas di y=0.
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5,
        0, 1, -0.5, 0, 1, 0.5
      ], 3)
    );
    roofGeo.setIndex([
      0, 2, 5, 0, 5, 4,
      1, 4, 5, 1, 5, 3,
      0, 4, 1,
      2, 3, 5,
      0, 1, 3, 0, 3, 2
    ]);
    roofGeo.computeVertexNormals();

    const roofItems = [];
    const placed = [];
    const isRoofOccupied = (x, z, rw, rd, rotY) => {
      const reach = Math.hypot(rw, rd) * 0.5;
      for (let i = 0; i < placed.length; i++) {
        const p = placed[i];
        if (Math.hypot(p.x - x, p.z - z) >= p.radius + reach) continue;
        if (roofRectsOverlap(p, { x, z, rw, rd, rotY }, INFILL_ROOF_TOLERANCE)) return true;
      }
      return false;
    };
    const putRoof = (x, z, rw, rd, rotY = 0) => {
      placed.push({ x, z, rw, rd, rotY, radius: Math.hypot(rw, rd) * 0.5 });
    };

    // =========================================================================
    // 1. RUKO KOMERSIAL & SENTRA USAHA RAWAMANGUN, JATINEGARA & OTISTA (1 Draw Call)
    // =========================================================================
    const commMat = new THREE.MeshStandardMaterial({ roughness: 0.65, metalness: 0.2 });

    const commColors = [
      new THREE.Color(0xfef3c7), // Cream
      new THREE.Color(0xf1f5f9), // White Stucco
      new THREE.Color(0xd97706), // Warm Ochre
      new THREE.Color(0x0284c7), // Modern Cyan Glass
      new THREE.Color(0x334155), // Slate Gray
      new THREE.Color(0xb45309)  // Terracotta
    ];
    const roofColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0x991b1b),
      new THREE.Color(0x78350f)
    ];

    const commItems = [];

    // Blok A: Kawasan Komersial & Kuliner Rawamangun / Jl. Balai Pustaka & Pemuda
    for (let x = 860; x <= 1040; x += 18) {
      for (let z = -120; z <= 20; z += 18) {
        // Jangan timpa Velodrome Rawamangun atau jalan utama Pemuda
        if (Math.hypot(x - 945.5, z - (-57.6)) < 42) continue;
        if (Math.abs(z - (-57.6)) < 15) continue; // Koridor Jl. Pemuda

        const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233));
        const h = 11 + hash * 12; // 3-6 lantai (11m - 23m)
        const w = 12 + hash * 4;
        const d = 13 + (1 - hash) * 4;
        const colIdx = Math.floor(hash * commColors.length) % commColors.length;
        const px = x + (hash - 0.5) * 3;
        const pz = z + (hash - 0.5) * 3;
        if (this.isNearVoidFRoad(px, pz, Math.max(w, d) / 2 + 1)) continue;

        const roofW = w + INFILL_ROOF_EAVE * 2;
        const roofD = d + INFILL_ROOF_EAVE * 2;
        if (isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
        putRoof(px, pz, roofW, roofD, 0);

        commItems.push({
          x: px,
          y: h * 0.5,
          z: pz,
          w,
          h,
          d,
          color: commColors[colIdx]
        });
        roofItems.push({
          x: px,
          y: h,
          z: pz,
          w: roofW,
          h: 1.8 + hash * 1.0,
          d: roofD,
          color: roofColors[colIdx % roofColors.length]
        });
      }
    }

    // Blok B: Sentra Perdagangan & Pasar Jatinegara
    for (let x = 600; x <= 720; x += 16) {
      for (let z = 220; z <= 360; z += 18) {
        // Jangan timpa Stasiun Jatinegara atau rel
        if (Math.hypot(x - 666.1, z - 282.6) < 45) continue;
        if (Math.abs(z - 282.6) < 14) continue;

        const hash = Math.abs(Math.sin(x * 7.123 + z * 91.456));
        const h = 10 + hash * 8; // 3-4 lantai
        const w = 11 + hash * 3;
        const d = 12 + (1 - hash) * 3;
        const colIdx = Math.floor(hash * commColors.length) % commColors.length;
        const px = x + (hash - 0.5) * 2;
        const pz = z + (hash - 0.5) * 2;

        const roofW = w + INFILL_ROOF_EAVE * 2;
        const roofD = d + INFILL_ROOF_EAVE * 2;
        if (isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
        putRoof(px, pz, roofW, roofD, 0);

        commItems.push({
          x: px,
          y: h * 0.5,
          z: pz,
          w,
          h,
          d,
          color: commColors[colIdx]
        });
        roofItems.push({
          x: px,
          y: h,
          z: pz,
          w: roofW,
          h: 1.8 + hash * 1.0,
          d: roofD,
          color: roofColors[colIdx % roofColors.length]
        });
      }
    }

    // Blok C: Koridor Bisnis & Transit Otista - Cawang
    for (let x = 620; x <= 740; x += 18) {
      for (let z = 540; z <= 690; z += 20) {
        // Jangan timpa Simpang Susun Cawang
        if (Math.hypot(x - 712.3, z - 723.8) < 55) continue;
        if (Math.abs(x - 640) < 14) continue; // Jl. Otista

        const hash = Math.abs(Math.sin(x * 33.22 + z * 17.88));
        const h = 12 + hash * 16; // 4-7 lantai
        const w = 13 + hash * 4;
        const d = 14 + (1 - hash) * 4;
        const colIdx = Math.floor(hash * commColors.length) % commColors.length;
        const px = x + (hash - 0.5) * 3;
        const pz = z + (hash - 0.5) * 3;

        const roofW = w + INFILL_ROOF_EAVE * 2;
        const roofD = d + INFILL_ROOF_EAVE * 2;
        if (isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
        putRoof(px, pz, roofW, roofD, 0);

        commItems.push({
          x: px,
          y: h * 0.5,
          z: pz,
          w,
          h,
          d,
          color: commColors[colIdx]
        });
        roofItems.push({
          x: px,
          y: h,
          z: pz,
          w: roofW,
          h: 1.8 + hash * 1.0,
          d: roofD,
          color: roofColors[colIdx % roofColors.length]
        });
      }
    }

    if (commItems.length > 0) {
      const commMesh = new THREE.InstancedMesh(baseBoxGeo, commMat, commItems.length);
      commMesh.name = 'eastjakarta-comm';
      commMesh.receiveShadow = true;
      commMesh.castShadow = true;

      commItems.forEach((c, idx) => {
        dummy.position.set(c.x, c.y, c.z);
        dummy.scale.set(c.w, c.h, c.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        commMesh.setMatrixAt(idx, dummy.matrix);
        commMesh.setColorAt(idx, c.color);
      });

      commMesh.instanceMatrix.needsUpdate = true;
      if (commMesh.instanceColor) commMesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(commMesh);
    }

    // =========================================================================
    // 2. DISTRIK RESIDENSIAL MODERN DUREN SAWIT, PONDOK BAMBU & CIPINANG (1 Draw Call)
    // =========================================================================
    const resMat = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.1 });
    const resColors = [
      new THREE.Color(0xfef3c7), // Warm Vanilla
      new THREE.Color(0xe2e8f0), // Modern Slate White
      new THREE.Color(0xd4d4d8), // Concrete Gray
      new THREE.Color(0xfef08a), // Pastel Yellow
      new THREE.Color(0xfbcfe8), // Soft Warm Rose
      new THREE.Color(0xccfbf1)  // Mint White
    ];

    const resItems = [];

    // Distrik Duren Sawit & Pondok Bambu (Sisi Barat & Timur KBT)
    for (let x = 1080; x <= 1380; x += 18) {
      for (let z = 180; z <= 560; z += 20) {
        // Jangan timpa Kanal Banjir Timur
        if (Math.abs(x - (1150 - (z - 350) * 0.5)) < 24) continue;
        if (Math.abs(z - 520) < 15) continue; // Jl. Kolonel Sugiono

        const hash = Math.abs(Math.sin(x * 19.456 + z * 41.789));
        const h = 7.5 + hash * 5.5; // 2-3 lantai townhouse
        const w = 11 + hash * 3;
        const d = 12 + (1 - hash) * 3;
        const colIdx = Math.floor(hash * resColors.length) % resColors.length;
        const px = x + (hash - 0.5) * 3;
        const pz = z + (hash - 0.5) * 3;
        if (this.isNearVoidFRoad(px, pz, Math.max(w, d) / 2 + 1)) continue;
        if (distanceToCikarangRail(px, pz) < 16) continue;
        if (this.isInsideVoidFAnchorSite(px, pz)) continue;

        const roofW = w + INFILL_ROOF_EAVE * 2;
        const roofD = d + INFILL_ROOF_EAVE * 2;
        if (isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
        putRoof(px, pz, roofW, roofD, 0);

        resItems.push({
          x: px,
          y: h * 0.5,
          z: pz,
          w,
          h,
          d,
          color: resColors[colIdx]
        });
        roofItems.push({
          x: px,
          y: h,
          z: pz,
          w: roofW,
          h: 1.5 + hash * 0.9,
          d: roofD,
          color: roofColors[colIdx % roofColors.length]
        });
      }
    }

    // Kawasan Residensial Cipinang & Kebon Nanas
    for (let x = 740; x <= 880; x += 18) {
      for (let z = 280; z <= 480; z += 18) {
        if (Math.abs(x - 720) < 16) continue; // By-Pass DI Panjaitan
        if (Math.abs(z - 520) < 15) continue; // Jl. Basuki Rahmat

        const hash = Math.abs(Math.sin(x * 29.11 + z * 63.77));
        const h = 8 + hash * 7; // 2-3 lantai
        const w = 11 + hash * 3;
        const d = 12 + (1 - hash) * 3;
        const colIdx = Math.floor(hash * resColors.length) % resColors.length;
        const px = x + (hash - 0.5) * 2;
        const pz = z + (hash - 0.5) * 2;

        const roofW = w + INFILL_ROOF_EAVE * 2;
        const roofD = d + INFILL_ROOF_EAVE * 2;
        if (isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
        putRoof(px, pz, roofW, roofD, 0);

        resItems.push({
          x: px,
          y: h * 0.5,
          z: pz,
          w,
          h,
          d,
          color: resColors[colIdx]
        });
        roofItems.push({
          x: px,
          y: h,
          z: pz,
          w: roofW,
          h: 1.5 + hash * 0.9,
          d: roofD,
          color: roofColors[colIdx % roofColors.length]
        });
      }
    }

    if (resItems.length > 0) {
      const resMesh = new THREE.InstancedMesh(baseBoxGeo, resMat, resItems.length);
      resMesh.name = 'eastjakarta-res';
      resMesh.receiveShadow = true;
      resMesh.castShadow = true;

      resItems.forEach((r, idx) => {
        dummy.position.set(r.x, r.y, r.z);
        dummy.scale.set(r.w, r.h, r.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        resMesh.setMatrixAt(idx, dummy.matrix);
        resMesh.setColorAt(idx, r.color);
      });

      resMesh.instanceMatrix.needsUpdate = true;
      if (resMesh.instanceColor) resMesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(resMesh);
    }

    // =========================================================================
    // 3. KAWASAN INDUSTRI PULOGADUNG (PT JIEP) & HANGGAR LOGISTIK (1 Draw Call)
    // =========================================================================
    const factoryMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.45 });
    const factoryColors = [
      new THREE.Color(0x334155), // Industrial Slate
      new THREE.Color(0x475569), // Factory Steel Gray
      new THREE.Color(0x0284c7), // Corporate Blue Warehouse
      new THREE.Color(0x64748b), // Galvanized Zinc
      new THREE.Color(0xf1f5f9)  // Clean Logistics White
    ];
    const industrialRoofColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x64748b),
      new THREE.Color(0x0e7490)
    ];

    const factoryItems = [];

    // Tapak JIEP punya model detail sendiri; grid hanggar lama harus
    // menghindari tapak agar model detail tidak tertimbun.
    const jiepAnchor = JAKARTA_LANDMARKS.find((l) => l.id === 'kawasan-industri-pulogadung');
    const jiepClear = jiepAnchor
      ? {
          minX: jiepAnchor.position[0] - 100,
          maxX: jiepAnchor.position[0] + 100,
          minZ: jiepAnchor.position[2] - 76,
          maxZ: jiepAnchor.position[2] + 76
        }
      : null;
    const insideJiepAnchor = (x, z) =>
      jiepClear && x > jiepClear.minX && x < jiepClear.maxX && z > jiepClear.minZ && z < jiepClear.maxZ;

    // Kompleks Kawasan Industri Pulogadung (JIEP) di timur laut
    for (let x = 1200; x <= 1450; x += 45) {
      for (let z = -140; z <= 40; z += 45) {
        if (Math.abs(z - (-30)) < 16) continue; // Jl. Pemuda ujung timur
        if (insideJiepAnchor(x, z)) continue;

        const hash = Math.abs(Math.sin(x * 51.23 + z * 19.87));
        const w = 32 + hash * 12; // 32m - 44m lebar gudang pabrik
        const d = 34 + (1 - hash) * 12; // 34m - 46m panjang
        const h = 12 + hash * 5; // 12m - 17m tinggi hanggar pabrik
        const colIdx = Math.floor(hash * factoryColors.length) % factoryColors.length;
        const px = x + (hash - 0.5) * 5;
        const pz = z + (hash - 0.5) * 5;
        if (this.isNearVoidFRoad(px, pz, Math.max(w, d) / 2 + 1)) continue;

        const roofW = w + INFILL_ROOF_EAVE * 2;
        const roofD = d + INFILL_ROOF_EAVE * 2;
        if (isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
        putRoof(px, pz, roofW, roofD, 0);

        factoryItems.push({
          x: px,
          y: h * 0.5,
          z: pz,
          w,
          h,
          d,
          color: factoryColors[colIdx]
        });
        roofItems.push({
          x: px,
          y: h,
          z: pz,
          w: roofW,
          h: 1.6 + hash * 1.2,
          d: roofD,
          color: industrialRoofColors[colIdx % industrialRoofColors.length]
        });
      }
    }

    // Kompleks Aviasi & Barak Militer Halim
    for (let x = 800; x <= 1020; x += 40) {
      for (let z = 880; z <= 1120; z += 45) {
        // Jangan timpa Runway atau Bandara Halim
        if (Math.hypot(x - 893.2, z - 993.0) < 55) continue;
        if (Math.abs(x - (z * 0.42 + 450)) < 22) continue; // Runway clearance

        const hash = Math.abs(Math.sin(x * 43.11 + z * 87.22));
        const w = 26 + hash * 8;
        const d = 30 + (1 - hash) * 8;
        const h = 10 + hash * 4;
        const colIdx = Math.floor(hash * factoryColors.length) % factoryColors.length;
        const px = x + (hash - 0.5) * 4;
        const pz = z + (hash - 0.5) * 4;

        const roofW = w + INFILL_ROOF_EAVE * 2;
        const roofD = d + INFILL_ROOF_EAVE * 2;
        if (isRoofOccupied(px, pz, roofW, roofD, 0)) continue;
        putRoof(px, pz, roofW, roofD, 0);

        factoryItems.push({
          x: px,
          y: h * 0.5,
          z: pz,
          w,
          h,
          d,
          color: factoryColors[colIdx]
        });
        roofItems.push({
          x: px,
          y: h,
          z: pz,
          w: roofW,
          h: 1.6 + hash * 1.2,
          d: roofD,
          color: industrialRoofColors[colIdx % industrialRoofColors.length]
        });
      }
    }

    if (factoryItems.length > 0) {
      const factMesh = new THREE.InstancedMesh(baseBoxGeo, factoryMat, factoryItems.length);
      factMesh.name = 'eastjakarta-factory';
      factMesh.receiveShadow = true;
      factMesh.castShadow = true;

      factoryItems.forEach((f, idx) => {
        dummy.position.set(f.x, f.y, f.z);
        dummy.scale.set(f.w, f.h, f.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        factMesh.setMatrixAt(idx, dummy.matrix);
        factMesh.setColorAt(idx, f.color);
      });

      factMesh.instanceMatrix.needsUpdate = true;
      if (factMesh.instanceColor) factMesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(factMesh);
    }

    // =========================================================================
    // 3b. ATAP PELANA BERSAMA + JENDELA MALAM (2 Draw Calls)
    // =========================================================================
    if (roofItems.length > 0) {
      const roofMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
      const roofMesh = new THREE.InstancedMesh(roofGeo, roofMaterial, roofItems.length);
      roofMesh.name = 'eastjakarta-infill-roofs';
      roofMesh.receiveShadow = true;
      roofMesh.castShadow = true;

      roofItems.forEach((r, idx) => {
        dummy.position.set(r.x, r.y, r.z);
        dummy.scale.set(r.w, r.h, r.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        roofMesh.setMatrixAt(idx, dummy.matrix);
        roofMesh.setColorAt(idx, r.color);
      });

      roofMesh.instanceMatrix.needsUpdate = true;
      if (roofMesh.instanceColor) roofMesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(roofMesh);
    }

    const nightWindows = this.addInfillNightWindows(
      [...commItems, ...resItems],
      'eastjakarta-night-windows'
    );

    this.eastJakartaInfillStats = {
      comm: commItems.length,
      residential: resItems.length,
      factories: factoryItems.length,
      roofs: roofItems.length,
      nightWindows,
      drawCalls: 5
    };

    // =========================================================================
    // 4. VEGETASI PERKOTAAN TROPIS JAKARTA TIMUR (Instanced Trees, 2 Draw Calls)
    // =========================================================================
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.8 });
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85 });

    const treeTransforms = [];

    // Sabuk Hijau Tanggul Kanal Banjir Timur (KBT)
    // Berjejer di sepanjang kedua tepi kanal
    const kbtWaypoints = [
      [850, 580], [950, 500], [1050, 420], [1150, 350],
      [1230, 230], [1320, 100], [1410, -80], [1500, -250],
      [1620, -300], [1760, -330], [1900, -390], [2000, -430], [2088.6, -478.4]
    ];
    const addKbtTree = (x, z) => {
      if (distanceToCikarangRail(x, z) < 14) return;
      treeTransforms.push({ x, z, scale: 1.15, isPalm: false });
    };
    for (let i = 0; i < kbtWaypoints.length - 1; i++) {
      const [x1, z1] = kbtWaypoints[i];
      const [x2, z2] = kbtWaypoints[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const steps = Math.max(2, Math.floor(len / 22));

      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const tx = x1 + dx * t;
        const tz = z1 + dz * t;
        // Pohon di tanggul barat & timur kanal
        const perpX = Math.cos(angle) * 16;
        const perpZ = -Math.sin(angle) * 16;
        addKbtTree(tx + perpX, tz + perpZ);
        addKbtTree(tx - perpX, tz - perpZ);
      }
    }

    // Pohon Palem Raja di By-Pass DI Panjaitan & Cawang
    for (let z = 60; z <= 700; z += 24) {
      if (distanceToCikarangRail(712, z) < 14) continue;
      treeTransforms.push({ x: 712, z, scale: 1.1, isPalm: true });
    }

    // Hutan Kota & Lanskap Hijau Lingkar Luar TMII & Cipayung
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
      const tx = 1040.2 + Math.cos(a) * 62;
      const tz = 1551.5 + Math.sin(a) * 58;
      treeTransforms.push({ x: tx, z: tz, scale: 1.25, isPalm: false });
    }

    // Penghijauan Taman Sekitar Monumen Pancasila Sakti
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
      const tx = 1182.3 + Math.cos(a) * 44;
      const tz = 1324.1 + Math.sin(a) * 38;
      treeTransforms.push({ x: tx, z: tz, scale: 1.2, isPalm: false });
    }

    if (treeTransforms.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.25, 0.45, 4.5, 6);
      const foliageGeo = new THREE.SphereGeometry(2.5, 8, 8);
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treeTransforms.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treeTransforms.length);

      trunkMesh.receiveShadow = true;
      foliageMesh.receiveShadow = true;

      treeTransforms.forEach((t, idx) => {
        dummy.position.set(t.x, 2.25 * t.scale, t.z);
        dummy.scale.set(t.scale, t.scale, t.scale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(t.x, 5.0 * t.scale, t.z);
        dummy.scale.set(t.isPalm ? t.scale * 1.3 : t.scale * 1.0, t.scale * 0.85, t.isPalm ? t.scale * 1.3 : t.scale * 1.0);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.instanceMatrix.needsUpdate = true;
      foliageMesh.instanceMatrix.needsUpdate = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }
  }

  /**
   * Builds all 22 official Jakarta landmarks at their true map positions and orientations
   */
  buildLandmarks() {
    const builders = {
      "istana-merdeka": () => LandmarkModels.createIstanaMerdeka(),
      "masjid-istiqlal": () => LandmarkModels.createMasjidIstiqlal(),
      "gereja-katedral": () => LandmarkModels.createGerejaKatedral(),
      "lapangan-banteng": () => LandmarkModels.createLapanganBanteng(),
      "monas": () => LandmarkModels.createMonas(),
      "stasiun-gambir": () => LandmarkModels.createStasiunGambir(),
      "patung-kuda": () => LandmarkModels.createPatungKuda(),
      "tugu-tani": () => LandmarkModels.createTuguTani(),
      "gedung-sarinah": () => LandmarkModels.createSarinah(),
      "bundaran-hi": () => LandmarkModels.createBundaranHI(),
      "menara-bca": () => LandmarkModels.createMenaraBCA(),
      "autograph-tower": () => LandmarkModels.createAutographTower(),
      "taman-suropati": () => LandmarkModels.createTamanSuropati(),
      "dukuh-atas": () => LandmarkModels.createDukuhAtas(),
      "wisma-46": () => LandmarkModels.createWisma46(),
      "sampoerna-strategic": () => LandmarkModels.createSampoernaStrategic(),
      "jpo-phinisi": () => LandmarkModels.createJPOPhinisi(),
      "simpang-semanggi": () => LandmarkModels.createSimpangSemanggi(),
      "gedung-dpr-mpr": () => LandmarkModels.createGedungDPR(),
      "mega-kuningan": () => LandmarkModels.createMegaKuningan(),
      "scbd-district": () => this.createSCBDCluster(),
      "gbk-senayan": () => LandmarkModels.createGBK(),
      "bundaran-senayan": () => LandmarkModels.createBundaranSenayan(),
      "podomoro-city-central-park": () => LandmarkModels.createPodomoroCity(),
      "mall-taman-anggrek": () => LandmarkModels.createMallTamanAnggrek(),
      "kawasan-pendidikan-grogol": () => LandmarkModels.createKawasanGrogol(),
      "rs-harapan-kita-dharmais": () => LandmarkModels.createPusatMedisSlipi(),
      "wisma-barito-pacific": () => LandmarkModels.createSentraBisnisSlipi(),
      "pasar-tanah-abang": () => LandmarkModels.createPasarTanahAbang(),
      "stasiun-tanah-abang": () => LandmarkModels.createStasiunTanahAbang(),
      "stasiun-palmerah": () => LandmarkModels.createStasiunPalmerah(),
      "binus-university": () => LandmarkModels.createBinusUniversity(),
      "mediterania-tanjung-duren": () => LandmarkModels.createMediteraniaTanjungDuren(),
      "sekretariat-asean": () => LandmarkModels.createSekretariatAsean(),
      "csw-asean-hub": () => LandmarkModels.createCSWAseanHub(),
      "kejaksaan-agung": () => LandmarkModels.createKejaksaanAgung(),
      "m-bloc-space": () => LandmarkModels.createMBlocSpace(),
      "stasiun-mrt-blok-m": () => LandmarkModels.createStasiunMRTBlokM(),
      "distrik-melawai": () => LandmarkModels.createDistrikMelawai(),
      "jiexpo-kemayoran": () => LandmarkModels.createJIExpoKemayoran(),
      "menara-atc-kemayoran": () => LandmarkModels.createMenaraATCKemayoran(),
      "stasiun-pasar-senen": () => LandmarkModels.createStasiunPasarSenen(),
      "pasar-senen-jaya": () => LandmarkModels.createPasarSenenJaya(),
      "taman-ismail-marzuki": () => LandmarkModels.createTamanIsmailMarzuki(),
      "passer-baroe": () => LandmarkModels.createPasserBaroe(),
      "patung-dirgantara-pancoran": () => LandmarkModels.createPatungDirgantaraPancoran(),
      "menara-saidah": () => LandmarkModels.createMenaraSaidah(),
      "south-quarter-simatupang": () => LandmarkModels.createSouthQuarterTowers(),
      "pondok-indah-mall": () => LandmarkModels.createPondokIndahMall(),
      "stasiun-mrt-fatmawati": () => LandmarkModels.createStasiunMRTFatmawati(),
      "kemang-village-lifestyle": () => LandmarkModels.createKemangVillage(),
      "jis-stadium": () => LandmarkModels.createJISStadium(),
      "ancol-dufan": () => LandmarkModels.createAncolDufan(),
      "sunda-kelapa": () => LandmarkModels.createSundaKelapaPort(),
      "jembatan-kota-intan": () => LandmarkModels.createKotaIntanBridge(),
      "mall-kelapa-gading": () => LandmarkModels.createMallKelapaGading(),
      "tanjung-priok": () => LandmarkModels.createTanjungPriokPort(),
      "walikota-jakarta-barat": () => LandmarkModels.createKantorWalikotaJakbar(),
      "lippo-mall-puri": () => LandmarkModels.createLippoMallPuri(),
      "puri-indah-mall": () => LandmarkModels.createPuriIndahMall(),
      "glodok-chinatown": () => LandmarkModels.createGlodokChinatown(),
      "mnc-studios-kebon-jeruk": () => LandmarkModels.createMNCStudiosKebonJeruk(),
      "museum-macan": () => LandmarkModels.createMuseumMACAN(),
      "stasiun-jatinegara": () => LandmarkModels.createStasiunJatinegara(),
      "bandara-halim-perdanakusuma": () => LandmarkModels.createBandaraHalim(),
      "taman-mini-indonesia-indah": () => LandmarkModels.createTamanMiniIndonesiaIndah(),
      "jakarta-international-velodrome": () => LandmarkModels.createVelodromeRawamangun(),
      "simpang-susun-cawang": () => LandmarkModels.createSimpangSusunCawang(),
      "monumen-pancasila-sakti": () => LandmarkModels.createMonumenPancasilaSakti(),
      "rs-graha-kedoya": () => LandmarkModels.createRSGrahaKedoya(),
      "wang-residence-kedoya": () => LandmarkModels.createWangResidenceKedoya(),
      "ipeka-puri-greenville": () => LandmarkModels.createIPEKAGreenville(),
      "sentra-kuliner-greenville": () => LandmarkModels.createSentraKulinerGreenville(),
      "sentra-pos-pengumben": () => LandmarkModels.createSentraPosPengumben(),
      "taman-cattleya-tomang": () => LandmarkModels.createTamanCattleyaTomang(),
      "terminal-bus-kalideres": () => LandmarkModels.createTerminalBusKalideres(),
      "rsud-cengkareng": () => LandmarkModels.createRSUDCengkareng(),
      "daan-mogot-mall": () => LandmarkModels.createDaanMogotMall(),
      "stasiun-rawa-buaya-hub": () => LandmarkModels.createStasiunRawaBuayaHub(),
      "danau-rawa-buaya": () => LandmarkModels.createDanauRawaBuaya(),
      "cengkareng-business-city": () => LandmarkModels.createCengkarengBusinessCity(),
      "universitas-mercu-buana": () => LandmarkModels.createUniversitasMercuBuana(),
      "rsud-kembangan": () => LandmarkModels.createRSUDKembangan(),
      "pasar-meruya": () => LandmarkModels.createPasarMeruya(),
      "stasiun-kembangan": () => LandmarkModels.createStasiunKembangan(),
      "bendungan-polor": () => LandmarkModels.createBendunganPolor(),
      "kampung-makan-joglo": () => LandmarkModels.createKampungMakanJoglo(),
      "pik-avenue": () => LandmarkModels.createPIKAvenue(),
      "pantai-maju-pik": () => LandmarkModels.createPantaiMajuPIK(),
      "twa-angke-kapuk": () => LandmarkModels.createTWAAngkeKapuk(),
      "kampung-nelayan-kamal-muara": () => LandmarkModels.createKampungNelayanKamalMuara(),
      "teluk-gong": () => LandmarkModels.createTelukGong(),
      "pps-nizam-zachman": () => LandmarkModels.createPPSNizamZachman(),
      "rusunawa-marunda": () => LandmarkModels.createRusunawaMarunda(),
      "rumah-si-pitung": () => LandmarkModels.createRumahSiPitung(),
      "kawasan-logistik-marunda": () => LandmarkModels.createKawasanLogistikMarunda(),
      "rusunawa-nagrak-cilincing": () => LandmarkModels.createRusunawaNagrak(),
      "kbn-cakung": () => LandmarkModels.createKBNCakung(),
      "kampung-rorotan": () => LandmarkModels.createKampungRorotan(),
      "stasiun-klender": () => LandmarkModels.createStasiunKlender(),
      "stasiun-buaran": () => LandmarkModels.createStasiunBuaran(),
      "stasiun-klender-baru": () => LandmarkModels.createStasiunKlenderBaru(),
      "terminal-pulo-gebang": () => LandmarkModels.createTerminalPuloGebang(),
      "kawasan-industri-pulogadung": () => LandmarkModels.createKawasanIndustriPulogadung(),
      "rusun-klender": () => LandmarkModels.createRusunKlender(),
      "terminal-kampung-rambutan": () => LandmarkModels.createTerminalKampungRambutan(),
      "rsud-pasar-rebo": () => LandmarkModels.createRsudPasarRebo(),
      "stasiun-lrt-ciracas": () => LandmarkModels.createStasiunLrtCiracas(),
      "rusun-ciracas": () => LandmarkModels.createRusunCiracas(),
      "mabes-tni-cilangkap": () => LandmarkModels.createMabesTniCilangkap(),
      "cibubur-junction": () => LandmarkModels.createCibuburJunction(),
      "stasiun-pasar-minggu": () => LandmarkModels.createStasiunPasarMinggu(),
      "tmp-kalibata": () => LandmarkModels.createTmpKalibata(),
      "taman-margasatwa-ragunan": () => LandmarkModels.createTamanMargasatwaRagunan(),
      "stasiun-lenteng-agung": () => LandmarkModels.createStasiunLentengAgung(),
      "universitas-pancasila": () => LandmarkModels.createUniversitasPancasila(),
      "setu-babakan": () => LandmarkModels.createSetuBabakan(),
      "bintaro-jaya-xchange": () => LandmarkModels.createBintaroJayaXchange(),
      "stasiun-jurangmangu": () => LandmarkModels.createStasiunJurangmangu(),
      "universitas-budi-luhur": () => LandmarkModels.createUniversitasBudiLuhur(),
      "pasar-ulujami": () => LandmarkModels.createPasarUlujami(),
      "gandaria-city": () => LandmarkModels.createGandariaCity(),
      "stasiun-mrt-haji-nawi": () => LandmarkModels.createStasiunMrtHajiNawi(),
      "stasiun-ancol": () => LandmarkModels.createStasiunAncol(),
      "rusunawa-sunter": () => LandmarkModels.createRusunawaSunter(),
      "rsud-koja": () => LandmarkModels.createRSUDKoja(),
      "pasar-pademangan": () => LandmarkModels.createPasarPademangan(),
      "wisma-atlet-kemayoran": () => LandmarkModels.createWismaAtletKemayoran(),
      "pasar-cakung": () => LandmarkModels.createPasarCakung(),
      "rusun-pinus-elok": () => LandmarkModels.createRusunPinusElok(),
      "pasar-ujung-menteng": () => LandmarkModels.createPasarUjungMenteng(),
      "universitas-borobudur": () => LandmarkModels.createUniversitasBorobudur(),
      "rs-harum-sisma-medika": () => LandmarkModels.createRSHarumSismaMedika(),
      "puskesmas-duren-sawit": () => LandmarkModels.createPuskesmasDurenSawit(),
      "pasar-tradisional-kodam": () => LandmarkModels.createPasarTradisionalKodam(),
      "kantor-pondok-kelapa": () => LandmarkModels.createKantorKelurahanPondokKelapa(),
      "nuansa-pondok-kelapa": () => LandmarkModels.createNuansaPondokKelapa(),
      "universitas-krisnadwipayana": () => LandmarkModels.createUniversitasKrisnadwipayana(),
      "terminal-pinang-ranti": () => LandmarkModels.createTerminalPinangRanti(),
      "pasar-gardu": () => LandmarkModels.createPasarGardu(),
      "kantor-kecamatan-pondokgede": () => LandmarkModels.createKantorKecamatanPondokGede(),
      "puskesmas-jati-makmur": () => LandmarkModels.createPuskesmasJatiMakmur(),
      "kantor-kelurahan-jatimakmur": () => LandmarkModels.createKantorKelurahanJatimakmur()
    };

    JAKARTA_LANDMARKS.forEach((item) => {
      const builder = builders[item.id];
      if (!builder) return;

      const model = builder();
      model.position.set(...item.position);
      if (item.rotationY) {
        model.rotation.y = item.rotationY;
      }

      model.userData = {
        landmarkData: item,
        isClickable: true
      };

      model.traverse((child) => {
        if (child.isMesh) {
          child.userData = model.userData;
          this.interactiveObjects.push(child);

          const mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach((mat) => {
            if (!mat || !mat.userData?.nightWindow) return;
            this.registerNightMaterial(mat, {
              emissive: mat.userData.nightEmissive ?? 0xffc46b,
              nightIntensity: mat.userData.nightIntensity ?? 0.62
            });
          });
        }
      });

      this.proceduralGroup.add(model);
    });
  }

  /**
   * Detailed SCBD Cluster (Treasury Tower, District 8, IDX, Pacific Place)
   */
  createSCBDCluster() {
    const group = new THREE.Group();
    const buildings = [
      { x: -18, z: -15, w: 26, d: 24, h: 168, style: 'dark-minimal' },
      { x: 20, z: -18, w: 24, d: 22, h: 135, style: 'modern-blue' },
      { x: -16, z: 22, w: 22, d: 22, h: 148, style: 'bronze-glass' },
      { x: 24, z: 20, w: 26, d: 22, h: 112, style: 'modern-blue' },
      { x: 2, z: 48, w: 28, d: 24, h: 152, style: 'wisma-teal' }
    ];

    buildings.forEach((b) => {
      const { diffuseTexture, emissiveTexture } = TextureGenerator.createFacadeTexture({
        style: b.style,
        floors: Math.floor(b.h / 3.5),
        windowsAcross: 14
      });

      const mat = new THREE.MeshStandardMaterial({
        map: diffuseTexture,
        emissiveMap: emissiveTexture,
        emissive: 0x0284c7,
        emissiveIntensity: 0.28,
        roughness: 0.25,
        metalness: 0.5
      });
      this.nightMaterials.push(mat);

      const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mat);
      mesh.position.set(b.x, b.h / 2, b.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    });

    return group;
  }

  /**
   * Builds authentic Central & South Jakarta urban neighborhoods:
   * 1. Straight MH Thamrin High-Rises (Patung Kuda to Dukuh Atas)
   * 2. Diagonal 23° SSW Jenderal Sudirman Skyscrapers (Dukuh Atas to Senayan)
   * 3. Garden City Menteng & Cikini (Terracotta Roof Colonial Villas & Mid-rises)
   * 4. Kebon Sirih, Sabang & Tanah Abang Commercial Blocks
   * 5. Segitiga Emas Kuningan & Gatot Subroto High-Rises
   */
  buildUrbanDistricts() {
    const styles = ['modern-blue', 'bronze-glass', 'dark-minimal', 'wisma-teal'];

    const sharedMaterials = styles.map((style) => {
      const { diffuseTexture, emissiveTexture } = TextureGenerator.createFacadeTexture({
        style,
        floors: 28,
        windowsAcross: 12
      });
      const mat = new THREE.MeshStandardMaterial({
        map: diffuseTexture,
        emissiveMap: emissiveTexture,
        emissive: style === 'bronze-glass' ? 0xd97706 : 0x0284c7,
        emissiveIntensity: 0,
        roughness: 0.22,
        metalness: 0.82
      });
      this.nightMaterials.push(mat);
      return mat;
    });

    const buildingMaterials = {
      highRiseRoofMat: new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.88,
        metalness: 0.12
      }),
      midRiseRoofMat: new THREE.MeshStandardMaterial({
        color: 0x475569,
        roughness: 0.85,
        metalness: 0.1
      }),
      midRiseWallMat: new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        roughness: 0.48,
        metalness: 0.28
      }),
      lowRiseRoofMat: new THREE.MeshStandardMaterial({
        color: 0x9a3412,
        roughness: 0.78,
        metalness: 0.05
      }),
      lowRiseWallMat: new THREE.MeshStandardMaterial({
        color: 0xf1f5f9,
        roughness: 0.75,
        metalness: 0.08
      })
    };

    fetch('./src/data/jakarta_osm.json')
      .then((res) => res.json())
      .then((osm) => {
        this.renderOSMLayers(osm, sharedMaterials, buildingMaterials);
      })
      .catch((err) => {
        console.warn('Failed to load jakarta_osm.json:', err);
      });
  }

  isInsideFountainOrMonument(x, z) {
    // Bundaran HI central fountain pool (0, 0)
    if (x * x + z * z < 15.5 * 15.5) return true;
    // Bundaran Patung Kuda central fountain pool (-3, -215)
    if ((x + 3) * (x + 3) + (z + 215) * (z + 215) < 15.5 * 15.5) return true;
    // Bundaran Senayan central fountain pool (-316, 478)
    if ((x + 316) * (x + 316) + (z - 478) * (z - 478) < 19.5 * 19.5) return true;
    // Monas internal plaza east of Jl. Medan Merdeka Barat (x > 2 to +96, z = -332 to -220)
    if (x > 2 && x < 96 && z > -332 && z < -220) return true;
    return false;
  }

  buildMergedRibbonGeometry(ways, getWidth, getY, skipMonuments = false) {
    const positions = [];
    for (let i = 0; i < ways.length; i++) {
      const way = ways[i];
      const pts = way.p;
      if (!pts || pts.length < 2) continue;
      const halfW = getWidth(way) * 0.5;
      const y = getY(way);

      for (let j = 0; j < pts.length - 1; j++) {
        const x1 = pts[j][0];
        const z1 = pts[j][1];
        const x2 = pts[j + 1][0];
        const z2 = pts[j + 1][1];
        if (
          skipMonuments &&
          (this.isInsideFountainOrMonument(x1, z1) ||
            this.isInsideFountainOrMonument(x2, z2) ||
            this.isInsideFountainOrMonument((x1 + x2) * 0.5, (z1 + z2) * 0.5))
        ) {
          continue;
        }
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.05) continue;

        const nx = (-dz / len) * halfW;
        const nz = (dx / len) * halfW;

        const ax = x1 + nx, az = z1 + nz;
        const bx = x1 - nx, bz = z1 - nz;
        const cx = x2 + nx, cz = z2 + nz;
        const dx2 = x2 - nx, dz2 = z2 - nz;

        // Counter-clockwise winding in XZ so normal points +Y (upward toward camera)
        positions.push(
          ax, y, az,
          cx, y, cz,
          bx, y, bz,
          bx, y, bz,
          cx, y, cz,
          dx2, y, dz2
        );
      }
    }
    if (positions.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
  }

  buildMergedBuildingWallsGeometry(buildings) {
    const positions = [];
    const normals = [];
    const uvs = [];

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      const pts = b.p;
      if (!pts || pts.length < 3) continue;
      const h = b.h || 12;

      let cumDist = 0;
      const ptCount = pts.length;
      for (let j = 0; j < ptCount; j++) {
        const x1 = pts[j][0];
        const z1 = pts[j][1];
        const next = (j + 1) % ptCount;
        const x2 = pts[next][0];
        const z2 = pts[next][1];

        const dx = x2 - x1;
        const dz = z2 - z1;
        const edgeLen = Math.hypot(dx, dz);
        if (edgeLen < 0.05) continue;

        // Normal perpendicular to wall edge pointing outward (counter-clockwise winding in XZ)
        const nx = -dz / edgeLen;
        const nz = dx / edgeLen;

        const u1 = cumDist * 0.16;
        const u2 = (cumDist + edgeLen) * 0.16;
        cumDist += edgeLen;
        const vTop = h * 0.24;

        // Counter-clockwise quad triangles facing outward:
        // Triangle 1: (x1, 0, z1) -> (x2, h, z2) -> (x1, h, z1)
        positions.push(
          x1, 0, z1,
          x2, h, z2,
          x1, h, z1
        );
        normals.push(
          nx, 0, nz,
          nx, 0, nz,
          nx, 0, nz
        );
        uvs.push(
          u1, 0,
          u2, vTop,
          u1, vTop
        );

        // Triangle 2: (x1, 0, z1) -> (x2, 0, z2) -> (x2, h, z2)
        positions.push(
          x1, 0, z1,
          x2, 0, z2,
          x2, h, z2
        );
        normals.push(
          nx, 0, nz,
          nx, 0, nz,
          nx, 0, nz
        );
        uvs.push(
          u1, 0,
          u2, 0,
          u2, vTop
        );
      }
    }

    if (positions.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  applyBuildingUVs(geo) {
    const pos = geo.attributes.position;
    const normal = geo.attributes.normal;
    const uv = geo.attributes.uv;
    if (!pos || !normal || !uv) return;

    for (let i = 0; i < pos.count; i++) {
      const ny = normal.getY(i);
      // Side walls (vertical faces where |ny| < 0.5)
      if (Math.abs(ny) < 0.5) {
        const y = pos.getY(i);
        const x = pos.getX(i);
        const z = pos.getZ(i);
        const nx = normal.getX(i);
        const nz = normal.getZ(i);

        // Continuous horizontal perimeter coordinate and vertical floor scaling
        const u = (x * -nz + z * nx) * 0.16;
        const v = y * 0.24;
        uv.setXY(i, u, v);
      }
    }
    uv.needsUpdate = true;
  }

  renderOSMLayers(osm, sharedMaterials, bldMats) {
    // 1. Real OpenStreetMap Parks & Green Spaces (165 parks - Merged into 1 draw call)
    const parkMat = new THREE.MeshStandardMaterial({
      color: 0x14532d,
      roughness: 0.9,
      metalness: 0.05,
      side: THREE.DoubleSide
    });
    if (osm.parks && osm.parks.length) {
      const parkGeos = [];
      osm.parks.forEach((park) => {
        if (!park.p || park.p.length < 3) return;
        const shape = new THREE.Shape();
        shape.moveTo(park.p[0][0], -park.p[0][1]);
        for (let i = 1; i < park.p.length; i++) {
          shape.lineTo(park.p[i][0], -park.p[i][1]);
        }
        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        geo.translate(0, 0.015, 0);
        parkGeos.push(geo);
      });
      if (parkGeos.length > 0) {
        const mergedParks = BufferGeometryUtils.mergeGeometries(parkGeos, false);
        if (mergedParks) {
          const mesh = new THREE.Mesh(mergedParks, parkMat);
          mesh.receiveShadow = true;
          this.proceduralGroup.add(mesh);
        }
      }
    }

    // 2. Real OpenStreetMap Water Bodies & Rivers/Canals (Merged into 1 draw call)
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x0369a1,
      roughness: 0.15,
      metalness: 0.85,
      side: THREE.DoubleSide
    });
    this.registerNightMaterial(waterMat, {
      emissive: WATER_NIGHT_EMISSIVE,
      nightIntensity: WATER_NIGHT_INTENSITY
    });
    if (osm.waterPolygons && osm.waterPolygons.length) {
      const waterGeos = [];
      osm.waterPolygons.forEach((wp) => {
        if (!wp.p || wp.p.length < 3) return;
        const shape = new THREE.Shape();
        shape.moveTo(wp.p[0][0], -wp.p[0][1]);
        for (let i = 1; i < wp.p.length; i++) {
          shape.lineTo(wp.p[i][0], -wp.p[i][1]);
        }
        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        geo.translate(0, 0.03, 0);
        waterGeos.push(geo);
      });
      if (waterGeos.length > 0) {
        const mergedWater = BufferGeometryUtils.mergeGeometries(waterGeos, false);
        if (mergedWater) {
          const mesh = new THREE.Mesh(mergedWater, waterMat);
          this.proceduralGroup.add(mesh);
        }
      }
    }

    if (osm.waterways && osm.waterways.length) {
      const riverGeo = this.buildMergedRibbonGeometry(
        osm.waterways,
        (w) => (w.t === 'canal' ? 14.5 : 10.5),
        () => 0.035,
        true
      );
      if (riverGeo) {
        const riverMesh = new THREE.Mesh(riverGeo, waterMat);
        this.proceduralGroup.add(riverMesh);
      }
    }

    // 3. Real OpenStreetMap Jakarta Street Network (Single Source of Truth for all roads)
    if (osm.roads && osm.roads.length) {
      const arterialWays = osm.roads.filter((r) =>
        r.t === 'motorway' || r.t === 'trunk' || r.t === 'primary' || r.t === 'motorway_link' || r.t === 'trunk_link'
      );
      const localWays = osm.roads.filter((r) =>
        r.t === 'secondary' || r.t === 'tertiary' || r.t === 'residential' || r.t === 'unclassified'
      );

      const curbMat = new THREE.MeshStandardMaterial({
        color: 0x475569,
        roughness: 0.85,
        side: THREE.DoubleSide
      });
      const arterialMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.78,
        metalness: 0.12,
        side: THREE.DoubleSide
      });
      const localRoadMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.85,
        metalness: 0.08,
        side: THREE.DoubleSide
      });
      const centerLineMat = new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        side: THREE.DoubleSide
      });

      // Sidewalk/curb casing beneath arterial OSM roads
      const arterialCurbGeo = this.buildMergedRibbonGeometry(
        arterialWays,
        (r) => (r.t === 'motorway' || r.t === 'trunk' ? 17.5 : 15.5),
        (r) => (r.l ? 0.33 : 0.048),
        true
      );
      if (arterialCurbGeo) {
        this.proceduralGroup.add(new THREE.Mesh(arterialCurbGeo, curbMat));
      }

      const arterialGeo = this.buildMergedRibbonGeometry(
        arterialWays,
        (r) => (r.t === 'motorway' || r.t === 'trunk' ? 15.0 : 13.5),
        (r) => (r.l ? 0.35 : 0.055),
        true
      );
      if (arterialGeo) {
        const mesh = new THREE.Mesh(arterialGeo, arterialMat);
        mesh.receiveShadow = true;
        this.proceduralGroup.add(mesh);
      }

      // Subtle center lane marking along major trunk/motorway corridors
      const majorWays = arterialWays.filter((r) => r.t === 'motorway' || r.t === 'trunk');
      const centerLineGeo = this.buildMergedRibbonGeometry(
        majorWays,
        () => 0.32,
        (r) => (r.l ? 0.365 : 0.068),
        true
      );
      if (centerLineGeo) {
        this.proceduralGroup.add(new THREE.Mesh(centerLineGeo, centerLineMat));
      }

      const localGeo = this.buildMergedRibbonGeometry(
        localWays,
        (r) => (r.t === 'secondary' ? 11.0 : r.t === 'tertiary' ? 7.5 : 5.5),
        () => 0.05,
        true
      );
      if (localGeo) {
        const mesh = new THREE.Mesh(localGeo, localRoadMat);
        mesh.receiveShadow = true;
        this.proceduralGroup.add(mesh);
      }
    }

    // 4. Real OpenStreetMap Railways (KRL Commuter Line, MRT, LRT, KA Antarkota)
    if (osm.railways && osm.railways.length) {
      // 4a. Ballast Bed (Bantalan Kerikil Kasar)
      const ballastMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.95,
        metalness: 0.05,
        side: THREE.DoubleSide
      });
      const ballastGeo = this.buildMergedRibbonGeometry(
        osm.railways,
        () => 5.2,
        (r) => (r.b ? 0.44 : 0.09),
        true
      );
      if (ballastGeo) {
        const ballastMesh = new THREE.Mesh(ballastGeo, ballastMat);
        ballastMesh.receiveShadow = true;
        this.proceduralGroup.add(ballastMesh);
      }

      // 4b. Twin Steel Rails (Rel Baja Mengkilap)
      const steelRailMat = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        roughness: 0.25,
        metalness: 0.85,
        side: THREE.DoubleSide
      });
      const steelRailGeo = this.buildMergedRibbonGeometry(
        osm.railways,
        () => 2.4,
        (r) => (r.b ? 0.48 : 0.13),
        true
      );
      if (steelRailGeo) {
        const steelRailMesh = new THREE.Mesh(steelRailGeo, steelRailMat);
        steelRailMesh.receiveShadow = true;
        this.proceduralGroup.add(steelRailMesh);
      }

      // 4c. Tiang Portal Listrik Aliran Atas (LAA / Overhead Catenary Gantries) along KRL corridor
      const krlWays = osm.railways.filter((r) => r.p && r.p.some(([x, z]) => x < -50 && z > -350 && z < 350));
      const gantryTransforms = [];
      let distAcc = 0;

      krlWays.forEach((w) => {
        for (let i = 0; i < w.p.length - 1; i++) {
          const [x1, z1] = w.p[i];
          const [x2, z2] = w.p[i + 1];
          const len = Math.hypot(x2 - x1, z2 - z1);
          if (len < 5) continue;
          distAcc += len;
          if (distAcc > 45) {
            distAcc = 0;
            const angle = Math.atan2(x2 - x1, z2 - z1);
            gantryTransforms.push({
              x: (x1 + x2) / 2,
              y: w.b ? 0.48 : 0.12,
              z: (z1 + z2) / 2,
              angle
            });
          }
        }
      });

      if (gantryTransforms.length > 0) {
        const gantryMat = new THREE.MeshStandardMaterial({
          color: 0x64748b,
          metalness: 0.75,
          roughness: 0.35
        });
        const poleGeo = new THREE.CylinderGeometry(0.12, 0.16, 6.2, 6);
        const beamGeo = new THREE.BoxGeometry(6.6, 0.28, 0.28);

        const poleMesh = new THREE.InstancedMesh(poleGeo, gantryMat, gantryTransforms.length * 2);
        const beamMesh = new THREE.InstancedMesh(beamGeo, gantryMat, gantryTransforms.length);
        poleMesh.castShadow = true;
        beamMesh.castShadow = true;

        const dummy = new THREE.Object3D();

        gantryTransforms.forEach((g, idx) => {
          const cosA = Math.cos(g.angle);
          const sinA = Math.sin(g.angle);
          const nx = cosA * 3.2;
          const nz = -sinA * 3.2;

          // Left pole
          dummy.position.set(g.x - nx, g.y + 3.1, g.z - nz);
          dummy.scale.set(1, 1, 1);
          dummy.rotation.set(0, g.angle, 0);
          dummy.updateMatrix();
          poleMesh.setMatrixAt(idx * 2, dummy.matrix);

          // Right pole
          dummy.position.set(g.x + nx, g.y + 3.1, g.z + nz);
          dummy.scale.set(1, 1, 1);
          dummy.rotation.set(0, g.angle, 0);
          dummy.updateMatrix();
          poleMesh.setMatrixAt(idx * 2 + 1, dummy.matrix);

          // Top beam
          dummy.position.set(g.x, g.y + 5.8, g.z);
          dummy.scale.set(1, 1, 1);
          dummy.rotation.set(0, g.angle + Math.PI / 2, 0);
          dummy.updateMatrix();
          beamMesh.setMatrixAt(idx, dummy.matrix);
        });

        poleMesh.instanceMatrix.needsUpdate = true;
        beamMesh.instanceMatrix.needsUpdate = true;
        this.proceduralGroup.add(poleMesh);
        this.proceduralGroup.add(beamMesh);
      }

      // 4d. Kereta Rel Listrik (KRL) Commuter Line Train Consists stationed at platform sidings
      const trainTanahAbang = LandmarkModels.createKRLCommuterTrain();
      trainTanahAbang.position.set(-165, 0.45, -85);
      trainTanahAbang.rotation.y = 0.45;
      this.proceduralGroup.add(trainTanahAbang);

      const trainPalmerah = LandmarkModels.createKRLCommuterTrain();
      trainPalmerah.position.set(-288.5, 0.45, 255);
      trainPalmerah.rotation.y = 0.45;
      this.proceduralGroup.add(trainPalmerah);
    }

    // 5. Real OpenStreetMap 3D Building Footprints (1,518 authentic Jakarta buildings - Merged by tier into 6 draw calls)
    if (osm.buildings && osm.buildings.length) {
      const lowRiseBldgs = [];
      const midRiseBldgs = [];
      const highRiseBldgs = [];

      const lowRoofGeos = [];
      const midRoofGeos = [];
      const highRoofGeos = [];

      osm.buildings.forEach((b) => {
        const pts = b.p;
        if (!pts || pts.length < 3) return;
        const h = b.h || 12;

        const shape = new THREE.Shape();
        shape.moveTo(pts[0][0], -pts[0][1]);
        for (let i = 1; i < pts.length; i++) {
          shape.lineTo(pts[i][0], -pts[i][1]);
        }
        const roofGeo = new THREE.ShapeGeometry(shape);
        roofGeo.rotateX(-Math.PI / 2);
        roofGeo.translate(0, h, 0);

        if (h >= 24) {
          highRiseBldgs.push(b);
          highRoofGeos.push(roofGeo);
        } else if (h >= 12) {
          midRiseBldgs.push(b);
          midRoofGeos.push(roofGeo);
        } else {
          lowRiseBldgs.push(b);
          lowRoofGeos.push(roofGeo);
        }
      });

      const renderTier = (buildings, roofGeos, roofMat, wallMat) => {
        if (roofGeos.length > 0) {
          const mergedRoofs = BufferGeometryUtils.mergeGeometries(roofGeos, false);
          if (mergedRoofs) {
            const roofMesh = new THREE.Mesh(mergedRoofs, roofMat);
            roofMesh.receiveShadow = true;
            this.proceduralGroup.add(roofMesh);
          }
        }
        if (buildings.length > 0) {
          const mergedWalls = this.buildMergedBuildingWallsGeometry(buildings);
          if (mergedWalls) {
            const wallMesh = new THREE.Mesh(mergedWalls, wallMat);
            wallMesh.receiveShadow = true;
            this.proceduralGroup.add(wallMesh);
          }
        }
      };

      renderTier(lowRiseBldgs, lowRoofGeos, bldMats.lowRiseRoofMat, bldMats.lowRiseWallMat);
      renderTier(midRiseBldgs, midRoofGeos, bldMats.midRiseRoofMat, bldMats.midRiseWallMat);
      renderTier(highRiseBldgs, highRoofGeos, bldMats.highRiseRoofMat, sharedMaterials[0]);
    }

    // 6. Procedural Infill Urban Fabric (Tahap 2):
    // Fills empty pockets across Tanah Abang, Cideng, Tomang, Tanjung Duren, Kemanggisan, and Palmerah
    this.buildInfillUrbanFabric(osm, sharedMaterials, bldMats);
  }

  /**
   * Procedural Infill Urban Fabric (Tahap 2):
   * Fills empty pockets across Tanah Abang, Cideng, Tomang, Tanjung Duren, Kemanggisan, and Palmerah
   * with authentic Jakarta ruko, residential townhouses, and commercial mid-rises using high-performance InstancedMesh.
   */
  buildInfillUrbanFabric(osm, sharedMaterials, bldMats) {
    const waterPoints = [];
    if (osm.waterways) {
      osm.waterways.forEach((w) => w.p && w.p.forEach((pt) => waterPoints.push(pt)));
    }

    const roadPoints = [];
    if (osm.roads) {
      osm.roads
        .filter((r) => ['motorway', 'trunk', 'primary'].includes(r.t))
        .forEach((r) => r.p && r.p.forEach((pt) => roadPoints.push(pt)));
    }

    const bldgCenters = [];
    if (osm.buildings) {
      osm.buildings.forEach((b) => {
        if (b.p && b.p.length >= 3) {
          bldgCenters.push([
            b.p.reduce((s, p) => s + p[0], 0) / b.p.length,
            b.p.reduce((s, p) => s + p[1], 0) / b.p.length
          ]);
        }
      });
    }

    const landmarks = JAKARTA_LANDMARKS.map((l) => [l.position[0], l.position[2], l.labelHeight || 40]);

    const isClear = (x, z, r = 8) => {
      for (let i = 0; i < landmarks.length; i++) {
        const [lx, lz, lr] = landmarks[i];
        if (Math.hypot(x - lx, z - lz) < lr * 0.85 + r) return false;
      }
      for (let i = 0; i < waterPoints.length; i++) {
        const [wx, wz] = waterPoints[i];
        if (Math.hypot(x - wx, z - wz) < 14 + r) return false;
      }
      for (let i = 0; i < roadPoints.length; i++) {
        const [rx, rz] = roadPoints[i];
        if (Math.hypot(x - rx, z - rz) < 11 + r) return false;
      }
      for (let i = 0; i < bldgCenters.length; i++) {
        const [bx, bz] = bldgCenters[i];
        if (Math.hypot(x - bx, z - bz) < 12 + r) return false;
      }
      return true;
    };

    // The 6 designated void zones
    const zones = [
      // Zona 1: Tanah Abang & Kebon Kacang
      { minX: -240, maxX: -45, minZ: -190, maxZ: 10, stepX: 16, stepZ: 18, type: 'commercial-ruko' },
      // Zona 2: Cideng, Petamburan & Jatipulo
      { minX: -340, maxX: -170, minZ: -370, maxZ: -100, stepX: 18, stepZ: 18, type: 'mixed-ruko' },
      // Zona 3: Tomang Pemukiman & Mandala
      { minX: -420, maxX: -250, minZ: -320, maxZ: -150, stepX: 16, stepZ: 16, type: 'residential' },
      // Zona 4: Tanjung Duren & Kemanggisan Utara
      { minX: -580, maxX: -380, minZ: -360, maxZ: -140, stepX: 18, stepZ: 18, type: 'tanjung-duren' },
      // Zona 5: Kemanggisan & Sekitar Kampus BINUS
      { minX: -560, maxX: -340, minZ: -130, maxZ: 130, stepX: 18, stepZ: 18, type: 'kemanggisan' },
      // Zona 6: Palmerah & Senayan Barat (Belakang DPR)
      { minX: -380, maxX: -170, minZ: 130, maxZ: 370, stepX: 18, stepZ: 20, type: 'palmerah' }
    ];

    const instances = [];
    zones.forEach((z) => {
      for (let x = z.minX; x <= z.maxX; x += z.stepX) {
        for (let zi = z.minZ; zi <= z.maxZ; zi += z.stepZ) {
          const jx = x + Math.sin(x * 12.3 + zi) * (z.stepX * 0.12);
          const jz = zi + Math.cos(zi * 8.7 + x) * (z.stepZ * 0.12);
          if (isClear(jx, jz, 7)) {
            const seed = Math.sin(jx * 7.1 + jz * 13.9);
            const rand = seed - Math.floor(seed);
            let w, d, h, style;

            if (z.type === 'commercial-ruko') {
              w = 11 + rand * 4;
              d = 13 + (1 - rand) * 5;
              h = 12 + rand * 10;
              style = rand > 0.4 ? 'ruko' : 'midRise';
            } else if (z.type === 'mixed-ruko') {
              w = 12 + rand * 6;
              d = 14 + (1 - rand) * 6;
              h = 10 + rand * 16;
              style = rand > 0.6 ? 'midRise' : 'ruko';
            } else if (z.type === 'residential') {
              w = 10 + rand * 4;
              d = 12 + (1 - rand) * 4;
              h = 7 + rand * 5;
              style = 'residential';
            } else if (z.type === 'tanjung-duren') {
              w = 12 + rand * 5;
              d = 14 + (1 - rand) * 6;
              h = 11 + rand * 13;
              style = rand > 0.5 ? 'ruko' : 'residential';
            } else if (z.type === 'kemanggisan') {
              w = 10 + rand * 5;
              d = 12 + (1 - rand) * 5;
              h = 8 + rand * 9;
              style = rand > 0.7 ? 'ruko' : 'residential';
            } else {
              w = 13 + rand * 6;
              d = 14 + (1 - rand) * 6;
              h = 11 + rand * 15;
              style = rand > 0.5 ? 'midRise' : 'ruko';
            }

            instances.push({ x: jx, z: jz, w, d, h, style, rand });
          }
        }
      }
    });

    if (instances.length === 0) return;

    // High performance InstancedMesh: renders all 300+ infill buildings in just 3 draw calls!
    const rukoInstances = instances.filter((i) => i.style === 'ruko');
    const resInstances = instances.filter((i) => i.style === 'residential');
    const midInstances = instances.filter((i) => i.style === 'midRise');

    const baseBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const dummy = new THREE.Object3D();

    // Ruko procedural texture with warm night emissive windows
    const { diffuseTexture: rukoDiff, emissiveTexture: rukoEmis } = TextureGenerator.createFacadeTexture({
      style: 'modern-blue',
      floors: 4,
      windowsAcross: 4,
      litWindowRatio: 0.55
    });
    const rukoMat = new THREE.MeshStandardMaterial({
      map: rukoDiff,
      emissiveMap: rukoEmis,
      emissive: 0xffd97d,
      emissiveIntensity: 0,
      roughness: 0.65,
      metalness: 0.15
    });
    this.nightMaterials.push(rukoMat);

    // Color palettes for rich visual variety
    const rukoColors = [
      new THREE.Color(0xf1f5f9),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0xdbeafe),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xe0e7ff),
      new THREE.Color(0xf3e8ff)
    ];
    const resColors = [
      new THREE.Color(0xb45309),
      new THREE.Color(0x9a3412),
      new THREE.Color(0xc2410c),
      new THREE.Color(0x78350f),
      new THREE.Color(0xd97706)
    ];
    const midColors = [
      new THREE.Color(0x334155),
      new THREE.Color(0x475569),
      new THREE.Color(0x1e293b),
      new THREE.Color(0x0f766e),
      new THREE.Color(0x0369a1)
    ];

    const createInstancedGroup = (list, material, colorPalette) => {
      if (list.length === 0) return;
      const mesh = new THREE.InstancedMesh(baseBoxGeo, material, list.length);
      mesh.castShadow = false;
      mesh.receiveShadow = true;

      list.forEach((item, idx) => {
        dummy.position.set(item.x, item.h * 0.5, item.z);
        dummy.scale.set(item.w, item.h, item.d);
        dummy.rotation.y = (item.rand - 0.5) * 0.15;
        dummy.updateMatrix();

        mesh.setMatrixAt(idx, dummy.matrix);
        const col = colorPalette[Math.floor(item.rand * colorPalette.length)];
        mesh.setColorAt(idx, col);
      });

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.proceduralGroup.add(mesh);
    };

    createInstancedGroup(rukoInstances, rukoMat, rukoColors);
    createInstancedGroup(resInstances, bldMats.lowRiseRoofMat, resColors);
    createInstancedGroup(midInstances, sharedMaterials[0], midColors);
  }

  /**
   * Helper to get the true OSM centerline X coordinate of Jl. Jenderal Sudirman for a given Z (100..478)
   */
  getSudirmanCenterX(z) {
    if (z <= 100) return -3;
    if (z <= 190) return -3 - (z - 100) * 0.122;
    if (z <= 272) return -14 - (z - 190) * 0.561;
    if (z <= 350) return -60 - (z - 272) * 1.025;
    return -140 - (z - 350) * 1.375;
  }

  /**
   * Lush tropical vegetation along Thamrin, Sudirman, Monas, and Menteng
   */
  buildStreetVegetation() {
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.75 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });
    const treeTransforms = [];
    const addTree = (x, z, scale = 1.0) => {
      treeTransforms.push({ x, z, scale });
    };

    // Trees along straight Thamrin & Medan Merdeka Barat spine (outside Bundaran HI & Patung Kuda)
    for (let z = -325; z <= 82; z += 26) {
      if (Math.abs(z) < 29 || Math.abs(z + 215) < 26) continue;
      addTree(-15.5, z, 1.0);
      if (z > -205) {
        addTree(15.5, z, 1.0);
      }
    }

    // Trees along true OpenStreetMap curve of Jl. Jenderal Sudirman
    for (let z = 118; z <= 452; z += 28) {
      if (Math.abs(z - 350) < 48) continue; // Skip Simpang Semanggi
      const xCenter = this.getSudirmanCenterX(z);
      addTree(xCenter - 16, z, 1.0);
      addTree(xCenter + 16, z, 1.0);
    }

    // Trees along Lapangan Medan Merdeka (Monas Park perimeter & walks)
    for (let x = 12; x <= 92; x += 16) {
      addTree(x, -222, 1.0);
      addTree(x, -330, 1.0);
    }
    for (let z = -320; z <= -230; z += 18) {
      addTree(12, z, 1.0);
      addTree(92, z, 1.0);
    }

    // Taman Suropati (Lush circular urban park in Menteng)
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      addTree(135 + Math.cos(angle) * 11, 55 + Math.sin(angle) * 11, 1.15);
      addTree(135 + Math.cos(angle + 0.39) * 18, 55 + Math.sin(angle + 0.39) * 18, 1.25);
    }

    // Lapangan Banteng (Historic civic square east of Istiqlal)
    for (let x = 150; x <= 184; x += 17) {
      addTree(x, -365, 1.0);
      addTree(x, -330, 1.0);
    }
    for (let z = -355; z <= -340; z += 15) {
      addTree(150, z, 1.0);
      addTree(184, z, 1.0);
    }

    // Gelora Bung Karno (GBK Senayan parkland & perimeter)
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      addTree(-285 + Math.cos(angle) * 44, 350 + Math.sin(angle) * 44, 1.25);
      addTree(-285 + Math.cos(angle + 0.26) * 58, 350 + Math.sin(angle + 0.26) * 58, 1.15);
    }

    // Bundaran Senayan greenery
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      addTree(-195 + Math.cos(angle) * 22, 470 + Math.sin(angle) * 22, 1.0);
    }

    // 7. Jalur Hijau Bantaran Kanal Banjir Barat (KBB Green River Corridor)
    // Dari Karet melewati Tanah Abang hingga Jatipulo & Tomang
    const kbbGreenPoints = [
      [-105, 75], [-115, 60], [-130, 35], [-145, 10], [-158, -25], [-162, -55],
      [-172, -95], [-180, -135], [-190, -170], [-210, -215], [-230, -260], [-245, -295]
    ];
    kbbGreenPoints.forEach(([kx, kz]) => {
      addTree(kx - 7, kz, 1.1);
      addTree(kx + 7, kz, 1.1);
    });

    // 8. Koridor Penghijauan Jalan Letjen S. Parman (Grogol -> Tomang -> Slipi)
    for (let z = -385; z <= 65; z += 35) {
      const t = (z + 385) / 450;
      const x = -482 + t * 152;
      addTree(x - 9.5, z, 1.1);
      addTree(x + 9.5, z, 1.1);
    }

    // 9. Ruang Terbuka Hijau & Lanskap Palmerah (Sekitar Stasiun & Belakang DPR/MPR)
    for (let z = 225; z <= 285; z += 20) {
      addTree(-295, z, 1.15);
      addTree(-275, z, 1.05);
    }

    // 10. Ruang Terbuka Hijau Kampus BINUS & Kemanggisan
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      addTree(-480 + Math.cos(angle) * 22, 25 + Math.sin(angle) * 22, 1.05);
    }

    // 11. Ruang Terbuka Hijau Tanjung Duren & Tribeca Park Podomoro
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      addTree(-465 + Math.cos(angle) * 16, -245 + Math.sin(angle) * 16, 1.2);
    }

    // High performance InstancedMesh: renders all 200+ city trees in exactly 2 draw calls!
    if (treeTransforms.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.38, 4, 6);
      const foliageGeo = new THREE.ConeGeometry(2.6, 6.5, 7);

      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treeTransforms.length);
      const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, treeTransforms.length);
      trunkMesh.receiveShadow = true;
      foliageMesh.receiveShadow = true;

      const dummy = new THREE.Object3D();
      treeTransforms.forEach((t, idx) => {
        const s = t.scale || 1.0;

        dummy.position.set(t.x, 2 * s, t.z);
        dummy.scale.set(s, s, s);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(t.x, 6 * s, t.z);
        dummy.scale.set(s, s, s);
        dummy.rotation.set(0, (t.x * 2.7 + t.z * 1.3) % Math.PI, 0);
        dummy.updateMatrix();
        foliageMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.instanceMatrix.needsUpdate = true;
      foliageMesh.instanceMatrix.needsUpdate = true;
      this.proceduralGroup.add(trunkMesh);
      this.proceduralGroup.add(foliageMesh);
    }
  }

  createTree(x, z, foliageMat, trunkMat, scale = 1.0) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    if (scale !== 1.0) {
      group.scale.set(scale, scale, scale);
    }

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 4, 6), trunkMat);
    trunk.position.y = 2;
    group.add(trunk);

    const foliage = new THREE.Mesh(new THREE.ConeGeometry(2.6, 6.5, 7), foliageMat);
    foliage.position.y = 6;
    foliage.castShadow = false;
    group.add(foliage);

    this.proceduralGroup.add(group);
  }

  createVehiclePartGeometry(width, height, depth, x, y, z, color) {
    const geo = new THREE.BoxGeometry(width, height, depth);
    geo.translate(x, y, z);
    if (color !== undefined) {
      const c = new THREE.Color(color);
      const count = geo.attributes.position.count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    return geo;
  }

  createVehicleInstancedMesh(name, geometry, material, count) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    this.proceduralGroup.add(mesh);
    return mesh;
  }

  writeVehicleInstance(v) {
    const dummy = this.vehicleDummy;
    dummy.position.set(v.x, v.y || 0, v.z);
    dummy.rotation.set(0, v.rotationY, 0);
    dummy.updateMatrix();

    const meshes = this.vehicleMeshes;
    if (v.kind === 'truck') {
      meshes.truckCab.setMatrixAt(v.instanceIndex, dummy.matrix);
      meshes.truckChassis.setMatrixAt(v.instanceIndex, dummy.matrix);
      meshes.truckContainer.setMatrixAt(v.instanceIndex, dummy.matrix);
      meshes.truckLights.setMatrixAt(v.instanceIndex, dummy.matrix);
    } else if (v.kind === 'bus') {
      meshes.busBody.setMatrixAt(v.instanceIndex, dummy.matrix);
      meshes.busLights.setMatrixAt(v.instanceIndex, dummy.matrix);
    } else {
      meshes.carBody.setMatrixAt(v.instanceIndex, dummy.matrix);
      meshes.carLights.setMatrixAt(v.instanceIndex, dummy.matrix);
    }
  }

  buildVehicleInstances(vehicleSpecs) {
    const counts = { car: 0, bus: 0, truck: 0 };
    vehicleSpecs.forEach((spec) => {
      spec.instanceIndex = counts[spec.kind]++;
    });

    const bodyMat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.6, roughness: 0.3 });
    const lightsMat = new THREE.MeshBasicMaterial({ vertexColors: true });

    const carBodyGeo = this.createVehiclePartGeometry(2.0, 1.4, 4.2, 0, 0.8, 0);
    const busBodyGeo = this.createVehiclePartGeometry(2.6, 2.6, 9.2, 0, 1.4, 0);
    const truckCabGeo = this.createVehiclePartGeometry(2.5, 2.6, 3.2, 0, 1.4, 4.4);
    const truckChassisGeo = this.createVehiclePartGeometry(2.5, 0.6, 12.2, 0, 0.6, 0);
    const truckContainerGeo = this.createVehiclePartGeometry(2.44, 2.58, 11.6, 0, 2.2, -0.4);

    const carLightsGeo = BufferGeometryUtils.mergeGeometries([
      this.createVehiclePartGeometry(1.6, 0.25, 0.1, 0, 0.8, 2.15, 0xffedd5),
      this.createVehiclePartGeometry(1.6, 0.25, 0.1, 0, 0.8, -2.15, 0xef4444)
    ], false);
    const busLightsGeo = BufferGeometryUtils.mergeGeometries([
      this.createVehiclePartGeometry(1.6, 0.25, 0.1, 0, 0.8, 4.65, 0xffedd5),
      this.createVehiclePartGeometry(1.6, 0.25, 0.1, 0, 0.8, -4.65, 0xef4444)
    ], false);
    const truckLightsGeo = BufferGeometryUtils.mergeGeometries([
      this.createVehiclePartGeometry(1.8, 0.25, 0.1, 0, 0.9, 6.05, 0xffedd5),
      this.createVehiclePartGeometry(1.8, 0.25, 0.1, 0, 0.9, -6.15, 0xef4444)
    ], false);

    this.vehicleMeshes = {
      carBody: this.createVehicleInstancedMesh('vehicle-car-body', carBodyGeo, bodyMat(), counts.car),
      busBody: this.createVehicleInstancedMesh('vehicle-bus-body', busBodyGeo, bodyMat(), counts.bus),
      truckCab: this.createVehicleInstancedMesh('vehicle-truck-cab', truckCabGeo, bodyMat(), counts.truck),
      truckChassis: this.createVehicleInstancedMesh('vehicle-truck-chassis', truckChassisGeo,
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 }), counts.truck),
      truckContainer: this.createVehicleInstancedMesh('vehicle-truck-container', truckContainerGeo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.35 }), counts.truck),
      carLights: this.createVehicleInstancedMesh('vehicle-car-lights', carLightsGeo, lightsMat, counts.car),
      busLights: this.createVehicleInstancedMesh('vehicle-bus-lights', busLightsGeo, lightsMat, counts.bus),
      truckLights: this.createVehicleInstancedMesh('vehicle-truck-lights', truckLightsGeo, lightsMat, counts.truck)
    };

    const color = new THREE.Color();
    vehicleSpecs.forEach((spec) => {
      color.setHex(spec.color);
      if (spec.kind === 'truck') {
        this.vehicleMeshes.truckCab.setColorAt(spec.instanceIndex, color);
        color.setHex(spec.containerColor);
        this.vehicleMeshes.truckContainer.setColorAt(spec.instanceIndex, color);
      } else if (spec.kind === 'bus') {
        this.vehicleMeshes.busBody.setColorAt(spec.instanceIndex, color);
      } else {
        this.vehicleMeshes.carBody.setColorAt(spec.instanceIndex, color);
      }
      this.writeVehicleInstance(spec);
    });

    Object.values(this.vehicleMeshes).forEach((mesh) => {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
  }

  /**
   * Multi-Corridor Animated Traffic following the exact OpenStreetMap road geometry:
   * - Jl. Medan Merdeka Barat (North of Patung Kuda)
   * - Jl. M.H. Thamrin (Patung Kuda <-> Bundaran HI <-> Dukuh Atas)
   * - True 4-segment curve of Jl. Jenderal Sudirman (Dukuh Atas -> Setiabudi -> Karet -> Semanggi -> Senayan)
   * - True Jl. Gatot Subroto corridor (NE of DPR/MPR -> Semanggi -> Kuningan)
   * - True Jl. H.R. Rasuna Said corridor (Menteng/Setiabudi -> Mega Kuningan)
   * - Circular Roundabout Traffic around Bundaran HI, Patung Kuda, & Bundaran Senayan
   */
  buildTraffic() {
    const colors = [0x0284c7, 0xf8fafc, 0x0f172a, 0x94a3b8, 0xef4444, 0xf59e0b];

    const routes = [
      // 1. Jl. Medan Merdeka Barat (North of Patung Kuda)
      { x1: -6.0, z1: -330, x2: -6.0, z2: -240, count: 5 },
      { x1: 1.0, z1: -240, x2: 1.0, z2: -330, count: 5 },
      // 2. North Jl. M.H. Thamrin (Patung Kuda Z=-192 to Bundaran HI Z=-25)
      { x1: -4.5, z1: -192, x2: -4.5, z2: -25, count: 9 },
      { x1: 4.5, z1: -25, x2: 4.5, z2: -192, count: 9 },
      // 3. South Jl. M.H. Thamrin (Bundaran HI Z=+25 to Dukuh Atas Z=+96)
      { x1: -4.5, z1: 25, x2: -5.5, z2: 96, count: 5 },
      { x1: 2.5, z1: 96, x2: 4.5, z2: 25, count: 5 },
      // 4A. Jl. Jenderal Sudirman Segmen 1 (Dukuh Atas -> Setiabudi)
      { x1: -6.5, z1: 102, x2: -17.5, z2: 190, count: 5 },
      { x1: -10.5, z1: 190, x2: 0.5, z2: 102, count: 5 },
      // 4B. Jl. Jenderal Sudirman Segmen 2 (Setiabudi -> JPO Phinisi Karet)
      { x1: -17.5, z1: 190, x2: -63.5, z2: 272, count: 5 },
      { x1: -56.5, z1: 272, x2: -10.5, z2: 190, count: 5 },
      // 4C. Jl. Jenderal Sudirman Segmen 3 (Karet -> Simpang Semanggi)
      { x1: -63.5, z1: 272, x2: -143.5, z2: 350, count: 5 },
      { x1: -136.5, z1: 350, x2: -56.5, z2: 272, count: 5 },
      // 4D. Jl. Jenderal Sudirman Segmen 4 (Simpang Semanggi -> Bundaran Senayan)
      { x1: -143.5, z1: 350, x2: -301.0, z2: 458, count: 6 },
      { x1: -293.0, z1: 458, x2: -136.5, z2: 350, count: 6 },
      // 5. Jl. Gatot Subroto (Slipi / NE of DPR -> Semanggi -> Kuningan)
      { x1: -302.0, z1: 152, x2: -60.0, z2: 474, count: 12 },
      { x1: -52.0, z1: 470, x2: -294.0, z2: 148, count: 12 },
      // 6. Jl. H.R. Rasuna Said (Setiabudi -> Mega Kuningan)
      { x1: 93.0, z1: 192, x2: 139.0, z2: 475, count: 8 },
      { x1: 145.0, z1: 475, x2: 99.0, z2: 192, count: 8 },
      // 7. Jl. Letjen S. Parman - Arteri Utara (Slipi -> Tomang -> Grogol)
      { x1: -326.0, z1: 65, x2: -406.0, z2: -200, count: 6 },
      { x1: -406.0, z1: -200, x2: -478.0, z2: -385, count: 6 },
      // 8. Jl. Letjen S. Parman - Arteri Selatan (Grogol -> Tomang -> Slipi)
      { x1: -486.0, z1: -385, x2: -414.0, z2: -200, count: 6 },
      { x1: -414.0, z1: -200, x2: -334.0, z2: 65, count: 6 },
      // 9. Tol Dalam Kota / Viaduk Tomang (Jalur Cepat Utara & Selatan, y=0.40)
      { x1: -329.0, y: 0.40, z1: 65, x2: -481.0, z2: -385, count: 8, speedBoost: 1.4 },
      { x1: -483.0, y: 0.40, z1: -385, x2: -331.0, z2: 65, count: 8, speedBoost: 1.4 },
      // 10. Jl. Tomang Raya (Barat <-> Timur melintasi Kanal Banjir Barat)
      { x1: -415.0, z1: -205, x2: -247.0, z2: -305, count: 5 },
      { x1: -247.0, z1: -299, x2: -415.0, z2: -199, count: 5 },
      // 11. Jl. Tanjung Duren Raya (Podomoro City & Mediterania)
      { x1: -510.0, z1: -320, x2: -435.0, z2: -250, count: 5 },
      { x1: -435.0, z1: -246, x2: -510.0, z2: -316, count: 5 },
      // 12. Koridor 13 TransJakarta Elevated Flyover (Jalur Busway Layang CSW, y=22.8)
      { x1: -215.0, y: 22.8, z1: 630.0, x2: -455.0, y: 22.8, z2: 630.0, count: 2, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      { x1: -455.0, y: 22.8, z1: 633.2, x2: -215.0, y: 22.8, z2: 633.2, count: 2, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      // 13. Jl. Sisingamangaraja (Bundaran Senayan -> CSW Stasiun ASEAN)
      { x1: -319.0, z1: 480, x2: -350.5, z2: 631.6, count: 6 },
      { x1: -344.5, z1: 631.6, x2: -313.0, z2: 480, count: 6 },
      // 14. Jl. Panglima Polim (CSW -> Blok M BCA -> Selatan Melawai)
      { x1: -350.5, z1: 631.6, x2: -367.0, z2: 750, count: 6 },
      { x1: -361.0, z1: 750, x2: -344.5, z2: 631.6, count: 6 },
      // 15. Jl. Trunojoyo & Jl. Kyai Maja (Arteri Barat-Timur CSW & Mabes Polri)
      { x1: -225.0, z1: 629.0, x2: -435.0, z2: 629.0, count: 5 },
      { x1: -435.0, z1: 634.2, x2: -225.0, z2: 634.2, count: 5 },
      // 16. Jl. Melawai Raya (Kawasan Niaga Blok M & Little Tokyo)
      { x1: -245.0, z1: 703.0, x2: -425.0, z2: 703.0, count: 4 },
      { x1: -425.0, z1: 707.0, x2: -245.0, z2: 707.0, count: 4 },
      // 17. Jl. Senopati (Bundaran Senayan -> Senopati Gastronomy Corridor)
      { x1: -310.0, z1: 500, x2: -210.0, z2: 550, count: 4 },
      { x1: -210.0, z1: 554, x2: -310.0, z2: 504, count: 4 },
      // 18. Boulevard Benyamin Sueb (Kemayoran Runway Dual Carriageway)
      { x1: 224.0, z1: -360, x2: 224.0, z2: -680, count: 6 },
      { x1: 236.0, z1: -680, x2: 236.0, z2: -360, count: 6 },
      // 19. Jl. Letjen Suprapto (Simpang Lima Senen -> Cempaka Putih)
      { x1: 300.0, z1: -286, x2: 450.0, z2: -290, count: 5 },
      { x1: 450.0, z1: -294, x2: 300.0, z2: -290, count: 5 },
      // 20. Jl. Kramat Raya / Salemba (Senen -> Cikini / RSCM FKUI)
      { x1: 285.0, z1: -280, x2: 285.0, z2: -70, count: 5 },
      { x1: 291.0, z1: -70, x2: 291.0, z2: -280, count: 5 },
      // 21. TransJakarta Koridor 2 & 5 (Simpang Lima Senen Hub)
      { x1: 297.0, z1: -320, x2: 297.0, z2: -240, count: 3, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      { x1: 303.0, z1: -240, x2: 303.0, z2: -320, count: 3, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      // 22. Flyover Simpang Lima Senen (Elevated Overpass, y=7.8)
      { x1: 288.0, y: 7.8, z1: -230, x2: 288.0, y: 7.8, z2: -345, count: 3, speedBoost: 1.25 },
      { x1: 293.0, y: 7.8, z1: -345, x2: 293.0, y: 7.8, z2: -230, count: 3, speedBoost: 1.25 },
      // 23. Jalan Tol JORR TB Simatupang - Jalur Cepat Timur & Barat (koridor OSM asli Z=1376..1553)
      { x1: -550.0, y: 0.28, z1: 1378.0, x2: -240.0, y: 0.28, z2: 1376.0, count: 5, speedBoost: 1.45 },
      { x1: -240.0, y: 0.28, z1: 1376.0, x2: 380.0, y: 0.28, z2: 1553.0, count: 5, speedBoost: 1.45 },
      { x1: 380.0, y: 0.28, z1: 1553.0, x2: -240.0, y: 0.28, z2: 1376.0, count: 5, speedBoost: 1.45 },
      { x1: -240.0, y: 0.28, z1: 1376.0, x2: -550.0, y: 0.28, z2: 1378.0, count: 5, speedBoost: 1.45 },
      // 24. TransJakarta Koridor 6 (Ragunan - Mampang - Rasuna Said Hub) — arahkan ke Ragunan asli [-43, 1655]
      { x1: -43.0, z1: 1655.0, x2: 135.0, z2: 435.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      { x1: 135.0, z1: 435.0, x2: -43.0, z2: 1655.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      // 25. TransJakarta Koridor 9 (Pinang Ranti - Pancoran - Semanggi)
      { x1: 360.0, z1: 515.0, x2: 135.0, z2: 435.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      { x1: 135.0, z1: 435.0, x2: 360.0, z2: 515.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      // 26. Flyover Simpang Susun Pancoran (Elevated Overpass, y=7.8)
      { x1: 180.0, y: 7.8, z1: 475.0, x2: 310.0, y: 7.8, z2: 508.0, count: 4, speedBoost: 1.3 },
      { x1: 310.0, y: 7.8, z1: 508.0, x2: 180.0, y: 7.8, z2: 475.0, count: 4, speedBoost: 1.3 },
      // 27. Boulevard Jl. Metro Pondok Indah (PIM 1-3)
      { x1: -460.0, z1: 700.0, x2: -520.0, z2: 990.0, count: 6 },
      { x1: -520.0, z1: 990.0, x2: -460.0, z2: 700.0, count: 6 },
      // 28. Flyover Non-Tol Pangeran Antasari (Kemang, y=9.0)
      { x1: -85.0, y: 9.0, z1: 680.0, x2: -85.0, y: 9.0, z2: 900.0, count: 4, speedBoost: 1.25 },
      { x1: -85.0, y: 9.0, z1: 900.0, x2: -85.0, y: 9.0, z2: 680.0, count: 4, speedBoost: 1.25 },
      // 29. TransJakarta Koridor 5 (Ancol Hub <-> Benyamin Sueb / Kemayoran)
      { x1: 267.2, z1: -920.0, x2: 267.2, z2: -520.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      { x1: 267.2, z1: -520.0, x2: 267.2, z2: -920.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      // 30. TransJakarta Koridor 12 (Pluit <-> Ancol <-> Tanjung Priok)
      { x1: -350.0, z1: -922.0, x2: 830.0, z2: -1162.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      { x1: 830.0, z1: -1158.0, x2: -350.0, z2: -918.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      // 31. Tol Pelabuhan Viaduct - Armada Truk Trailer Kontainer (y=8.5, speedBoost=1.2)
      { x1: -480.0, y: 8.5, z1: -935.0, x2: 820.0, y: 8.5, z2: -1175.0, count: 5, isTruck: true, speedBoost: 1.2 },
      { x1: 820.0, y: 8.5, z1: -1175.0, x2: -480.0, y: 8.5, z2: -935.0, count: 5, isTruck: true, speedBoost: 1.2 },
      // 32. Jl. RE Martadinata - Armada Truk Logistik Pelabuhan (y=0.15)
      { x1: -350.0, y: 0.15, z1: -920.0, x2: 830.0, y: 0.15, z2: -1160.0, count: 5, isTruck: true, speedBoost: 1.0 },
      { x1: 830.0, y: 0.15, z1: -1160.0, x2: -350.0, y: 0.15, z2: -920.0, count: 5, isTruck: true, speedBoost: 1.0 },
      // 33. Boulevard Raya Kelapa Gading (Dual Carriageway Flanking LRT Viaduct)
      { x1: 1192.0, z1: -220.0, x2: 1192.0, z2: -820.0, count: 6 },
      { x1: 1204.0, z1: -820.0, x2: 1204.0, z2: -220.0, count: 6 },
      // 34. TransJakarta Koridor 3 (Kalideres <-> Grogol <-> Monas via Jl. Daan Mogot)
      { x1: -484.0, z1: -403.0, x2: -1320.0, z2: -450.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      { x1: -1320.0, z1: -450.0, x2: -484.0, z2: -403.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      // 35. TransJakarta Koridor 8 (Lebak Bulus <-> Kebon Jeruk <-> Harmoni via Jl. Panjang)
      { x1: -775.0, z1: 300.0, x2: -775.0, z2: -400.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      { x1: -775.0, z1: -400.0, x2: -775.0, z2: 300.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      // 36. Tol Jakarta - Tangerang Express Viaduct (Tomang <-> Kebon Jeruk <-> Kembangan, y=7.9)
      { x1: -418.0, y: 7.9, z1: -224.0, x2: -1350.0, y: 7.9, z2: -85.0, count: 7, speedBoost: 1.5 },
      { x1: -1350.0, y: 7.9, z1: -85.0, x2: -418.0, y: 7.9, z2: -224.0, count: 7, speedBoost: 1.5 },
      // 37. Tol Jakarta - Tangerang - Armada Truk Logistik (y=7.9)
      { x1: -418.0, y: 7.9, z1: -224.0, x2: -1350.0, y: 7.9, z2: -85.0, count: 4, isTruck: true, speedBoost: 1.25 },
      { x1: -1350.0, y: 7.9, z1: -85.0, x2: -418.0, y: 7.9, z2: -224.0, count: 4, isTruck: true, speedBoost: 1.25 },
      // 38. Tol Lingkar Luar Barat (JORR W1 Viaduct, y=9.9)
      { x1: -1040.0, y: 9.9, z1: 260.0, x2: -1040.0, y: 9.9, z2: -420.0, count: 6, speedBoost: 1.45 },
      { x1: -1040.0, y: 9.9, z1: -420.0, x2: -1040.0, y: 9.9, z2: 260.0, count: 6, speedBoost: 1.45 },
      // 39. Boulevard Puri Indah & Kembangan Ring Road
      { x1: -1040.0, z1: -85.0, x2: -1185.0, z2: -75.0, count: 4, speedBoost: 1.0 },
      { x1: -1185.0, z1: -160.0, x2: -1010.0, z2: -160.0, count: 4, speedBoost: 1.0 },
      // 40. Koridor Pecinan Bersejarah Glodok (Jl. Pancoran & Gajah Mada Barat)
      { x1: -120.0, z1: -620.0, x2: -120.0, z2: -750.0, count: 4, speedBoost: 0.95 },
      { x1: -95.0, z1: -780.0, x2: -95.0, z2: -590.0, count: 4, speedBoost: 1.0 },
      // 41. TransJakarta Koridor 5 (Kampung Melayu <-> Jatinegara <-> Salemba <-> Ancol)
      { x1: 580.0, z1: 420.0, x2: 420.0, z2: -120.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      { x1: 420.0, z1: -120.0, x2: 580.0, z2: 420.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.1 },
      // 42. TransJakarta Koridor 7 (Kampung Rambutan <-> TMII <-> Cililitan <-> Cawang <-> Kampung Melayu)
      { x1: 1040.0, z1: 1500.0, x2: 712.0, z2: 724.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      { x1: 712.0, z1: 724.0, x2: 1040.0, z2: 1500.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      // 43. TransJakarta Koridor 9 (Pinang Ranti <-> Garuda Tamini <-> Cawang Hub <-> Pancoran)
      { x1: 893.0, z1: 993.0, x2: 712.0, z2: 724.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      { x1: 712.0, z1: 724.0, x2: 893.0, z2: 993.0, count: 4, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      // 44. TransJakarta Koridor 11 (Kampung Melayu <-> Jatinegara <-> Klender <-> Buaran <-> Pulogebang)
      { x1: 580.0, z1: 520.0, x2: 1400.0, z2: 520.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      { x1: 1400.0, z1: 520.0, x2: 580.0, z2: 520.0, count: 5, isBus: true, busColor: 0x0284c7, speedBoost: 1.15 },
      // 45. Jalan Tol Jagorawi Express (Cawang Interchange <-> TMII <-> Cibubur, y=7.5)
      { x1: 712.0, y: 7.5, z1: 724.0, x2: 1120.0, y: 6.5, z2: 1850.0, count: 8, speedBoost: 1.45 },
      { x1: 1120.0, y: 6.5, z1: 1850.0, x2: 712.0, y: 7.5, z2: 724.0, count: 8, speedBoost: 1.45 },
      // 46. Tol Jakarta - Cikampek Express & Truk Logistik (Cawang <-> Halim <-> Bekasi, y=7.5)
      { x1: 712.0, y: 7.5, z1: 724.0, x2: 1450.0, y: 7.5, z2: 1150.0, count: 8, speedBoost: 1.45 },
      { x1: 1450.0, y: 7.5, z1: 1150.0, x2: 712.0, y: 7.5, z2: 724.0, count: 8, speedBoost: 1.45 },
      { x1: 712.0, y: 7.5, z1: 724.0, x2: 1450.0, y: 7.5, z2: 1150.0, count: 4, isTruck: true, speedBoost: 1.25 },
      { x1: 1450.0, y: 7.5, z1: 1150.0, x2: 712.0, y: 7.5, z2: 724.0, count: 4, isTruck: true, speedBoost: 1.25 },
      // 47. Tol Becakayu Viaduct Layang (Bekasi - Cawang - Kp. Melayu di atas Kalimalang, y=9.8)
      { x1: 712.0, y: 9.8, z1: 600.0, x2: 1400.0, y: 9.8, z2: 720.0, count: 6, speedBoost: 1.35 },
      { x1: 1400.0, y: 9.8, z1: 720.0, x2: 712.0, y: 9.8, z2: 600.0, count: 6, speedBoost: 1.35 },
      // 48. Tol Ir. Wiyoto Wiyono (By-Pass Cawang -> Jatinegara -> Rawamangun -> Priok, y=9.3)
      { x1: 712.0, y: 9.3, z1: 724.0, x2: 850.0, y: 9.3, z2: -350.0, count: 7, speedBoost: 1.4 },
      { x1: 850.0, y: 9.3, z1: -350.0, x2: 712.0, y: 9.3, z2: 724.0, count: 7, speedBoost: 1.4 },
      // 49. Feeder Mikrotrans & Arteri Jl. Greenville Raya (Tanjung Duren <-> Sentra Kuliner <-> Jl. Panjang)
      { x1: -580.0, z1: -180.0, x2: -775.0, z2: -180.0, count: 4, speedBoost: 1.05 },
      { x1: -775.0, z1: -180.0, x2: -580.0, z2: -180.0, count: 4, speedBoost: 1.05 },
      // 50. Koridor Arteri Jl. Kedoya Raya & Sunrise Garden (RS Graha Kedoya <-> Sunrise Garden <-> Puri Kencana)
      { x1: -775.0, z1: -260.0, x2: -950.0, z2: -220.0, count: 4, speedBoost: 1.1 },
      { x1: -950.0, z1: -220.0, x2: -775.0, z2: -260.0, count: 4, speedBoost: 1.1 },
      // 51. TransJakarta Feeder & Arteri 4-Lajur Jl. Pos Pengumben Raya (Palmerah <-> Sentra Pos Pengumben <-> Joglo)
      { x1: -580.0, z1: 210.0, x2: -1040.0, z2: 210.0, count: 6, isBus: true, busColor: 0x0284c7, speedBoost: 1.2 },
      { x1: -1040.0, z1: 210.0, x2: -580.0, z2: 210.0, count: 6, isBus: true, busColor: 0x0284c7, speedBoost: 1.2 },
      // 52. Sirkulasi Arteri Jl. Perjuangan & Akses Underpass Tol Kebon Jeruk (MNC Studios & MACAN)
      { x1: -650.0, z1: -45.0, x2: -920.0, z2: -45.0, count: 5, speedBoost: 1.15 },
      { x1: -920.0, z1: -45.0, x2: -650.0, z2: -45.0, count: 5, speedBoost: 1.15 },
      // 53. Sirkulasi Jl. Kebon Jeruk Raya / Kemanggisan Ilir (BINUS Kemanggisan <-> Sukabumi Utara <-> Jl. Panjang)
      { x1: -480.0, z1: 20.0, x2: -775.0, z2: 50.0, count: 4, speedBoost: 1.05 },
      { x1: -775.0, z1: 50.0, x2: -480.0, z2: 20.0, count: 4, speedBoost: 1.05 },
      // 54. Sirkulasi Lingkar Taman Cattleya & Simpang Tomang Barat (S. Parman <-> Tanjung Duren)
      { x1: -480.0, z1: -110.0, x2: -580.0, z2: -110.0, count: 4, speedBoost: 1.1 },
      { x1: -580.0, z1: -110.0, x2: -480.0, z2: -110.0, count: 4, speedBoost: 1.1 }
    ];

    const vehicleSpecs = [];
    let idx = 0;
    routes.forEach((route) => {
      const dx = route.x2 - route.x1;
      const dz = route.z2 - route.z1;
      const angle = Math.atan2(dx, dz);
      const y = route.y || 0;

      for (let j = 0; j < route.count; j++) {
        const isBus = route.isBus || (idx % 6 === 0);
        const isTruck = route.isTruck || false;
        const busColor = route.busColor || 0x0284c7;
        const truckContainerColor = [0x0080a5, 0x006633, 0xeb5310, 0xd91458, 0x1d4ed8, 0x8b0000][(idx + j) % 6];
        const t = j / route.count;

        vehicleSpecs.push({
          kind: isTruck ? 'truck' : (isBus ? 'bus' : 'car'),
          color: isBus ? busColor : colors[idx % colors.length],
          containerColor: truckContainerColor,
          isCircular: false,
          x1: route.x1,
          y,
          z1: route.z1,
          dx,
          dz,
          progress: t,
          speed: ((isTruck ? 0.055 : (isBus ? 0.065 : 0.095)) + (idx % 4) * 0.014) * (route.speedBoost || 1.0),
          x: route.x1 + dx * t,
          z: route.z1 + dz * t,
          rotationY: angle
        });
        idx++;
      }
    });

    // Halte Busway TransJakarta Koridor 8 di Sepanjang Koridor Jl. Panjang (Void A)
    const tjShelterMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.5 });
    const tjGlassMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, transparent: true, opacity: 0.75 });
    const tjPlatformMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.7 });

    const shelterPositions = [
      { name: "Halte Kedoya Green Garden", x: -775.0, z: -230.0 },
      { name: "Halte Kebon Jeruk (MACAN)", x: -775.0, z: 0.0 },
      { name: "Halte Pos Pengumben", x: -775.0, z: 180.0 }
    ];

    shelterPositions.forEach((sh) => {
      // Concrete Raised Platform
      const plat = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.7, 18), tjPlatformMat);
      plat.position.set(sh.x, 0.35, sh.z);
      plat.receiveShadow = true;
      this.proceduralGroup.add(plat);

      // Steel Canopy Roof
      const roof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.4, 18.4), tjShelterMat);
      roof.position.set(sh.x, 3.8, sh.z);
      roof.castShadow = true;
      this.proceduralGroup.add(roof);

      // Glass Enclosure Walls
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.8, 16), tjGlassMat);
      glass.position.set(sh.x, 2.1, sh.z);
      this.proceduralGroup.add(glass);
    });

    // Circular Roundabout Traffic orbiting Bundaran HI (0,0), Patung Kuda (-3,-215), Bundaran Senayan (-316,478), Bundaran PIM (-515,915), & Pancoran (248,492)
    const roundabouts = [
      { cx: 0, cz: 0, radius: 16.5, count: 6, speed: 0.45 },
      { cx: 0, cz: 0, radius: 20.2, count: 6, speed: 0.52 },
      { cx: -3, cz: -215, radius: 18.0, count: 5, speed: 0.48 },
      { cx: -316, cz: 478, radius: 22.0, count: 5, speed: 0.44 },
      { cx: -515, cz: 915, radius: 19.5, count: 5, speed: 0.45 },
      { cx: 248, cz: 492, radius: 21.0, count: 6, speed: 0.48 }
    ];

    roundabouts.forEach((rb, rIdx) => {
      for (let k = 0; k < rb.count; k++) {
        const isBus = k === 0 && rIdx === 0;
        const angle = (k / rb.count) * Math.PI * 2;
        vehicleSpecs.push({
          kind: isBus ? 'bus' : 'car',
          color: isBus ? 0x0284c7 : colors[(k + rIdx) % colors.length],
          isCircular: true,
          cx: rb.cx,
          cz: rb.cz,
          radius: rb.radius,
          angle,
          angularSpeed: rb.speed,
          y: 0,
          x: rb.cx + Math.cos(angle) * rb.radius,
          z: rb.cz + Math.sin(angle) * rb.radius,
          rotationY: Math.atan2(-Math.sin(angle), Math.cos(angle))
        });
      }
    });

    this.vehicles = vehicleSpecs;
    this.buildVehicleInstances(vehicleSpecs);

    // Dynamic Kereta Rel Listrik (KRL) Commuter Line Consists running on dual mainline tracks
    const krlTrackPoints = [
      new THREE.Vector3(-285, 0.48, 255),
      new THREE.Vector3(-318, 0.48, 180),
      new THREE.Vector3(-320, 0.48, 131),
      new THREE.Vector3(-250, 0.48, 85),
      new THREE.Vector3(-188, 0.48, 48),
      new THREE.Vector3(-173, 0.48, 10),
      new THREE.Vector3(-171, 0.48, -35),
      new THREE.Vector3(-168, 0.48, -85),
      new THREE.Vector3(-170, 0.48, -135),
      new THREE.Vector3(-177, 0.48, -180),
      new THREE.Vector3(-190, 0.48, -230),
      new THREE.Vector3(-233, 0.48, -292)
    ];
    this.krlCurve = new THREE.CatmullRomCurve3(krlTrackPoints, false, 'catmullrom', 0.15);
    this.krlCurveLength = this.krlCurve.getLength();

    // Dynamic Kereta MRT Jakarta (Ratangga) running on the elevated viaduct
    const mrtTrackPoints = [
      new THREE.Vector3(-321, 4.0, 508),
      new THREE.Vector3(-324, 8.5, 532),
      new THREE.Vector3(-328, 12.35, 555),
      new THREE.Vector3(-334, 12.35, 580),
      new THREE.Vector3(-339.1, 12.35, 599.0),
      new THREE.Vector3(-347.5, 12.35, 631.6),
      new THREE.Vector3(-351.8, 12.35, 660.0),
      new THREE.Vector3(-355.0, 12.35, 685.0),
      new THREE.Vector3(-357.4, 12.35, 702.5),
      new THREE.Vector3(-364.0, 12.35, 750.0),
      new THREE.Vector3(-368.0, 12.0, 815.0),
      new THREE.Vector3(-372.0, 12.5, 885.0),
      new THREE.Vector3(-377.0, 13.0, 960.0),
      new THREE.Vector3(-382.0, 14.0, 1035.0),
      new THREE.Vector3(-425.0, 13.0, 1060.0),
      new THREE.Vector3(-465.0, 12.0, 1075.0)
    ];
    this.mrtCurve = new THREE.CatmullRomCurve3(mrtTrackPoints, false, 'catmullrom', 0.15);
    this.mrtCurveLength = this.mrtCurve.getLength();

    // Dynamic Kereta LRT Jabodebek (Lin Cibubur & Bekasi) running on elevated viaduct
    const lrtTrackPoints = [
      new THREE.Vector3(360.0, 15.5, 515.0),  // Cawang Barat
      new THREE.Vector3(318.0, 15.5, 506.0),  // Menara Saidah
      new THREE.Vector3(248.0, 15.5, 492.0),  // Stasiun LRT Pancoran
      new THREE.Vector3(185.0, 15.5, 465.0),  // Smesco / Bidakara
      new THREE.Vector3(145.0, 16.0, 440.0),  // Tikungan Kuningan Timur
      new THREE.Vector3(138.0, 15.5, 350.0),  // Rasuna Said Selatan
      new THREE.Vector3(135.0, 15.5, 260.0),  // Rasuna Said Tengah
      new THREE.Vector3(135.0, 15.5, 160.0)   // Menuju Setiabudi / Dukuh Atas
    ];
    this.lrtCurve = new THREE.CatmullRomCurve3(lrtTrackPoints, false, 'catmullrom', 0.15);
    this.lrtCurveLength = this.lrtCurve.getLength();

    // Dynamic Kereta Api Antarkota KAI (CC 206 Locomotive + Eksekutif/Ekonomi Coaches)
    // Running on double track through Stasiun Pasar Senen & Kemayoran corridor
    const senenTrackPoints = [
      new THREE.Vector3(285.0, 0.48, -80.0),
      new THREE.Vector3(290.0, 0.48, -170.0),
      new THREE.Vector3(299.7, 0.48, -288.7),
      new THREE.Vector3(292.0, 0.48, -380.0),
      new THREE.Vector3(278.0, 0.48, -480.0),
      new THREE.Vector3(255.0, 0.48, -670.0)
    ];
    this.senenRailCurve = new THREE.CatmullRomCurve3(senenTrackPoints, false, 'catmullrom', 0.15);
    this.senenRailCurveLength = this.senenRailCurve.getLength();

    // =========================================================================
    // Dynamic Kereta LRT Jakarta (Lin 1 Kelapa Gading - Velodrome)
    // Viaduk layang median Jl. Boulevard Raya Kelapa Gading (y=11.5m, track y=12.0m)
    // =========================================================================
    const lrtViaductMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65 });
    const lrtParapetMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 });
    const lrtPierMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6 });

    // Track deck box: panjang 600m
    const lrtDeck = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.7, 600), lrtViaductMat);
    lrtDeck.position.set(1198.0, 11.5, -520.0);
    lrtDeck.receiveShadow = true;
    this.proceduralGroup.add(lrtDeck);

    // Parapets
    [-3.8, 3.8].forEach((px) => {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.9, 600), lrtParapetMat);
      p.position.set(1198.0 + px, 12.0, -520.0);
      this.proceduralGroup.add(p);
    });

    // Support pillars every 40m
    for (let pz = -220; pz >= -820; pz -= 40) {
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.4, 11.5, 8), lrtPierMat);
      pier.position.set(1198.0, 5.75, pz);
      pier.receiveShadow = true;
      this.proceduralGroup.add(pier);
    }

    const lrtJktTrackPoints = [
      new THREE.Vector3(1198.0, 12.0, -220.0),
      new THREE.Vector3(1198.0, 12.0, -380.0),
      new THREE.Vector3(1198.0, 12.0, -531.0), // Mall Kelapa Gading / Stasiun Boulevard Utara
      new THREE.Vector3(1198.0, 12.0, -680.0),
      new THREE.Vector3(1198.0, 12.0, -820.0)
    ];
    this.lrtJakartaCurve = new THREE.CatmullRomCurve3(lrtJktTrackPoints, false, 'catmullrom', 0.15);
    this.lrtJakartaCurveLength = this.lrtJakartaCurve.getLength();

    // =========================================================================
    // Dynamic KRL Commuter Line Lintas Tanjung Priok (Pink Line)
    // Melintasi jalur Kampung Bandan -> Ancol -> JIS -> Stasiun Tanjung Priok 1914
    // =========================================================================
    const priokRailPoints = [
      new THREE.Vector3(-150.0, 0.48, -840.0), // Kota / Kampung Bandan
      new THREE.Vector3(50.0, 0.48, -890.0),
      new THREE.Vector3(150.0, 0.48, -925.0),  // Stasiun Ancol
      new THREE.Vector3(528.0, 0.48, -940.0),  // JIS / Sunter
      new THREE.Vector3(720.0, 0.48, -1060.0),
      new THREE.Vector3(831.0, 0.48, -1230.0)  // Stasiun Tanjung Priok 1914 Art Deco
    ];
    this.priokRailCurve = new THREE.CatmullRomCurve3(priokRailPoints, false, 'catmullrom', 0.15);
    this.priokRailCurveLength = this.priokRailCurve.getLength();

    // =========================================================================
    // Dynamic KRL Commuter Line Lintas Tangerang (Brown Line)
    // Melintasi jalur Duri -> Simpang Grogol Barat -> Stasiun Pesing -> Rawa Buaya -> Tangerang
    // =========================================================================
    const tangerangRailPoints = [
      new THREE.Vector3(-320.0, 0.48, -400.0), // Arah Stasiun Duri
      new THREE.Vector3(-484.0, 0.48, -412.0), // Simpang Grogol Barat
      new THREE.Vector3(-650.0, 0.48, -425.0), // Stasiun Pesing (di bawah Flyover Pesing)
      new THREE.Vector3(-880.0, 0.48, -440.0), // Stasiun Taman Kota
      new THREE.Vector3(-1080.0, 0.48, -446.0), // Stasiun Bojong Indah / Rawa Buaya
      new THREE.Vector3(-1260.0, 0.48, -452.0)  // Menuju Kalideres & Tangerang
    ];
    this.tangerangRailCurve = new THREE.CatmullRomCurve3(tangerangRailPoints, false, 'catmullrom', 0.15);
    this.tangerangRailCurveLength = this.tangerangRailCurve.getLength();

    const ballastMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85 });
    const ballastMesh = new THREE.Mesh(new THREE.BoxGeometry(940, 0.22, 5.5), ballastMat);
    ballastMesh.position.set(-790.0, 0.22, -430.0);
    ballastMesh.rotation.y = 0.055;
    ballastMesh.receiveShadow = true;
    this.proceduralGroup.add(ballastMesh);

    // =========================================================================
    // Dynamic KRL Commuter Line Lintas Cikarang / Bekasi (DDT Jatinegara)
    // Melintasi Manggarai/Matraman -> Stasiun Jatinegara 1910 -> Klender -> Buaran
    // -> Klender Baru -> Cakung / Terminal Pulo Gebang menuju Bekasi
    // =========================================================================
    const cikarangRailPoints = CIKARANG_RAIL_CORRIDOR.map(
      ([x, z]) => new THREE.Vector3(x, 0.48, z)
    );
    this.cikarangRailCurve = new THREE.CatmullRomCurve3(cikarangRailPoints, false, 'catmullrom', 0.15);
    this.cikarangRailCurveLength = this.cikarangRailCurve.getLength();

    this.addCurveBallastRibbon(this.cikarangRailCurve, 21.5, ballastMat);

    // =========================================================================
    // Dynamic LRT Jabodebek Lin Cibubur
    // Melintasi Stasiun Hub Cawang -> Cililitan -> Kramat Jati -> Stasiun TMII -> Ciracas/Harjamukti
    // Elevated Viaduct y=15.0m
    // =========================================================================
    const lrtCibuburPoints = LRT_CIBUBUR_CORRIDOR.map(
      ([x, z]) => new THREE.Vector3(x, 15.0, z)
    );
    this.lrtCibuburCurve = new THREE.CatmullRomCurve3(lrtCibuburPoints, false, 'catmullrom', 0.15);
    this.lrtCibuburCurveLength = this.lrtCibuburCurve.getLength();

    // =========================================================================
    // Dynamic LRT Jakarta Lin 1 (Extension Rawamangun Velodrome <-> Pulomas <-> Boulevard Kelapa Gading)
    // Melintasi Stasiun Velodrome -> Pulomas/Ria Rio -> Kayu Putih -> Boulevard Kelapa Gading
    // Elevated Viaduct y=12.0m
    // =========================================================================
    const velodromeLrtPoints = [
      new THREE.Vector3(945.5, 12.0, -57.6),   // Stasiun Velodrome Rawamangun
      new THREE.Vector3(960.0, 12.0, -200.0),  // Pulomas / Waduk Ria Rio
      new THREE.Vector3(1100.0, 12.0, -220.0), // Kayu Putih
      new THREE.Vector3(1198.0, 12.0, -220.0)  // Menyambung ke Koridor Boulevard Kelapa Gading
    ];
    this.velodromeLrtCurve = new THREE.CatmullRomCurve3(velodromeLrtPoints, false, 'catmullrom', 0.15);
    this.velodromeLrtCurveLength = this.velodromeLrtCurve.getLength();

    this.animatedTrains = [];
    const trainConfigs = [
      { id: 'krl-northbound', curve: this.krlCurve, curveLength: this.krlCurveLength, carSpacing: 17.8, trackOffset: -1.35, speed: 0.024, progress: 0.15, type: 'krl' },
      { id: 'krl-southbound', curve: this.krlCurve, curveLength: this.krlCurveLength, carSpacing: 17.8, trackOffset: 1.35, speed: -0.024, progress: 0.65, type: 'krl' },
      { id: 'mrt-southbound', curve: this.mrtCurve, curveLength: this.mrtCurveLength, carSpacing: 17.35, trackOffset: 1.6, speed: 0.035, progress: 0.2, type: 'mrt' },
      { id: 'mrt-northbound', curve: this.mrtCurve, curveLength: this.mrtCurveLength, carSpacing: 17.35, trackOffset: -1.6, speed: -0.035, progress: 0.75, type: 'mrt' },
      { id: 'kai-antarkota-northbound', curve: this.senenRailCurve, curveLength: this.senenRailCurveLength, carSpacing: 18.2, trackOffset: -1.7, speed: 0.022, progress: 0.1, type: 'kai' },
      { id: 'kai-antarkota-southbound', curve: this.senenRailCurve, curveLength: this.senenRailCurveLength, carSpacing: 18.2, trackOffset: 1.7, speed: -0.022, progress: 0.6, type: 'kai' },
      { id: 'lrt-eastbound', curve: this.lrtCurve, curveLength: this.lrtCurveLength, carSpacing: 16.5, trackOffset: 1.4, speed: 0.026, progress: 0.15, type: 'lrt' },
      { id: 'lrt-westbound', curve: this.lrtCurve, curveLength: this.lrtCurveLength, carSpacing: 16.5, trackOffset: -1.4, speed: -0.026, progress: 0.65, type: 'lrt' },
      { id: 'lrt-jkt-northbound', curve: this.lrtJakartaCurve, curveLength: this.lrtJakartaCurveLength, carSpacing: 15.8, trackOffset: -1.35, speed: 0.026, progress: 0.15, type: 'lrt-jakarta', carCount: 2 },
      { id: 'lrt-jkt-southbound', curve: this.lrtJakartaCurve, curveLength: this.lrtJakartaCurveLength, carSpacing: 15.8, trackOffset: 1.35, speed: -0.026, progress: 0.65, type: 'lrt-jakarta', carCount: 2 },
      { id: 'krl-priok-eastbound', curve: this.priokRailCurve, curveLength: this.priokRailCurveLength, carSpacing: 17.8, trackOffset: 1.4, speed: 0.022, progress: 0.2, type: 'krl', carCount: 4 },
      { id: 'krl-priok-westbound', curve: this.priokRailCurve, curveLength: this.priokRailCurveLength, carSpacing: 17.8, trackOffset: -1.4, speed: -0.022, progress: 0.7, type: 'krl', carCount: 4 },
      { id: 'krl-tangerang-westbound', curve: this.tangerangRailCurve, curveLength: this.tangerangRailCurveLength, carSpacing: 17.8, trackOffset: -1.35, speed: 0.023, progress: 0.25, type: 'krl', carCount: 4 },
      { id: 'krl-tangerang-eastbound', curve: this.tangerangRailCurve, curveLength: this.tangerangRailCurveLength, carSpacing: 17.8, trackOffset: 1.35, speed: -0.023, progress: 0.75, type: 'krl', carCount: 4 },
      { id: 'krl-cikarang-eastbound', curve: this.cikarangRailCurve, curveLength: this.cikarangRailCurveLength, carSpacing: 17.8, trackOffset: 5.0, speed: 0.024, progress: 0.2, type: 'krl', carCount: 4 },
      { id: 'krl-cikarang-westbound', curve: this.cikarangRailCurve, curveLength: this.cikarangRailCurveLength, carSpacing: 17.8, trackOffset: -5.0, speed: -0.024, progress: 0.7, type: 'krl', carCount: 4 },
      { id: 'lrt-cibubur-southbound', curve: this.lrtCibuburCurve, curveLength: this.lrtCibuburCurveLength, carSpacing: 16.5, trackOffset: 1.4, speed: 0.026, progress: 0.15, type: 'lrt', carCount: 4 },
      { id: 'lrt-cibubur-northbound', curve: this.lrtCibuburCurve, curveLength: this.lrtCibuburCurveLength, carSpacing: 16.5, trackOffset: -1.4, speed: -0.026, progress: 0.65, type: 'lrt', carCount: 4 },
      { id: 'lrt-velodrome-northbound', curve: this.velodromeLrtCurve, curveLength: this.velodromeLrtCurveLength, carSpacing: 15.8, trackOffset: -1.35, speed: 0.025, progress: 0.2, type: 'lrt-jakarta', carCount: 2 },
      { id: 'lrt-velodrome-southbound', curve: this.velodromeLrtCurve, curveLength: this.velodromeLrtCurveLength, carSpacing: 15.8, trackOffset: 1.35, speed: -0.025, progress: 0.7, type: 'lrt-jakarta', carCount: 2 },
      { id: 'ka-bandara-outbound', curve: this.bandaraRailCurve, curveLength: this.bandaraRailCurveLength, carSpacing: 19.8, trackOffset: -1.4, speed: 0.02, progress: 0.18, type: 'ka-bandara', carCount: 2 },
      { id: 'ka-bandara-inbound', curve: this.bandaraRailCurve, curveLength: this.bandaraRailCurveLength, carSpacing: 19.8, trackOffset: 1.4, speed: -0.02, progress: 0.68, type: 'ka-bandara', carCount: 2 }
    ];

    trainConfigs.forEach((cfg) => {
      const train = {
        curve: cfg.curve,
        curveLength: cfg.curveLength,
        carSpacing: cfg.carSpacing,
        trackOffset: cfg.trackOffset,
        speed: cfg.speed,
        progress: cfg.progress,
        cars: []
      };

      const numCars = cfg.carCount || 4;
      for (let c = 0; c < numCars; c++) {
        let carMesh;
        if (cfg.type === 'mrt') {
          carMesh = LandmarkModels.createSingleMRTRatanggaCar(c, 4);
        } else if (cfg.type === 'kai') {
          carMesh = LandmarkModels.createSingleKAIAntarkotaCar(c, 4);
        } else if (cfg.type === 'lrt') {
          carMesh = LandmarkModels.createSingleLRTJabodebekCar(c, 4);
        } else if (cfg.type === 'lrt-jakarta') {
          carMesh = LandmarkModels.createSingleLRTJakartaCar(c, 2);
        } else if (cfg.type === 'ka-bandara') {
          carMesh = LandmarkModels.createSingleKABandaraCar(c, 2);
        } else {
          carMesh = LandmarkModels.createSingleKRLCar(c, 4);
        }
        this.proceduralGroup.add(carMesh);
        train.cars.push(carMesh);
      }

      this.animatedTrains.push(train);
    });
  }

  addCurveBallastRibbon(curve, width, material) {
    const divisions = 160;
    const half = width / 2;
    const positions = [];
    const indices = [];
    const point = new THREE.Vector3();
    const tangent = new THREE.Vector3();

    for (let i = 0; i <= divisions; i++) {
      const u = i / divisions;
      curve.getPointAt(u, point);
      curve.getTangentAt(u, tangent);
      const nx = -tangent.z;
      const nz = tangent.x;
      const len = Math.hypot(nx, nz) || 1;
      const ox = (nx / len) * half;
      const oz = (nz / len) * half;
      positions.push(
        point.x + ox, 0.33, point.z + oz,
        point.x - ox, 0.33, point.z - oz,
        point.x + ox, 0.02, point.z + oz,
        point.x - ox, 0.02, point.z - oz
      );
    }

    for (let i = 0; i < divisions; i++) {
      const a = i * 4;
      const b = (i + 1) * 4;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
      indices.push(a, a + 2, b, b, a + 2, b + 2);
      indices.push(a + 1, b + 1, a + 3, b + 1, b + 3, a + 3);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'cikarang-rail-ballast';
    mesh.receiveShadow = true;
    this.proceduralGroup.add(mesh);
    return mesh;
  }

  updateTraffic(delta) {
    this.vehicles.forEach((v) => {
      if (v.isCircular) {
        v.angle += v.angularSpeed * delta;
        v.x = v.cx + Math.cos(v.angle) * v.radius;
        v.z = v.cz + Math.sin(v.angle) * v.radius;
        // Tangent direction for clockwise movement in XZ
        v.rotationY = Math.atan2(-Math.sin(v.angle), Math.cos(v.angle));
      } else {
        v.progress += v.speed * delta;
        if (v.progress > 1.0) v.progress -= 1.0;
        v.x = v.x1 + v.dx * v.progress;
        v.z = v.z1 + v.dz * v.progress;
      }
      this.writeVehicleInstance(v);
    });

    if (this.vehicleMeshes) {
      Object.values(this.vehicleMeshes).forEach((mesh) => {
        mesh.instanceMatrix.needsUpdate = true;
      });
    }

    if (this.animatedTrains && this.animatedTrains.length) {
      this.animatedTrains.forEach((train) => {
        const totalLen = train.curveLength;
        const carSpacing = train.carSpacing;

        train.progress += train.speed * delta;
        if (train.progress > 1.0) train.progress -= 1.0;
        if (train.progress < 0.0) train.progress += 1.0;

        const forward = train.speed > 0;

        train.cars.forEach((car, cIdx) => {
          const carOffset = forward ? -cIdx * carSpacing : cIdx * carSpacing;
          let carDist = train.progress * totalLen + carOffset;
          while (carDist < 0) carDist += totalLen;
          while (carDist > totalLen) carDist -= totalLen;

          const u = carDist / totalLen;
          const pt = train.curve.getPointAt(u);
          const tangent = train.curve.getTangentAt(u);

          // Track lateral normal offset for dual tracks
          const nx = -tangent.z * train.trackOffset;
          const nz = tangent.x * train.trackOffset;

          car.position.set(pt.x + nx, pt.y, pt.z + nz);
          const dirX = forward ? -tangent.x : tangent.x;
          const dirZ = forward ? -tangent.z : tangent.z;
          car.rotation.y = Math.atan2(dirX, dirZ);
        });
      });
    }
  }

  collectGlowMaterials() {
    this.proceduralGroup.traverse((child) => {
      if (child.isMesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((m) => {
          if (m && m.name && ['pju-bulb', 'monas-flame', 'menara-bca-crown', 'led-taman-anggrek'].includes(m.name)) {
            if (!this.glowMaterials.includes(m)) {
              this.glowMaterials.push(m);
            }
          }
        });
      }
    });
  }

  registerNightMaterial(material, { emissive = 0xffc46b, nightIntensity = 0.88 } = {}) {
    if (!material || this.nightMaterials.includes(material)) return material;
    material.emissive = new THREE.Color(emissive);
    material.emissiveIntensity = 0;
    material.userData = material.userData || {};
    material.userData.nightIntensity = nightIntensity;
    this.nightMaterials.push(material);
    return material;
  }

  setTimePreset(preset) {
    const isNight = preset === 'night';
    const isGolden = preset === 'golden';

    // Dynamic ground & grid colors
    if (this.groundMat) {
      if (preset === 'day') {
        this.groundMat.color.setHex(0x283344);
        this.groundMat.roughness = 0.92;
      } else if (isGolden) {
        this.groundMat.color.setHex(0x522f1c);
        this.groundMat.roughness = 0.9;
      } else {
        this.groundMat.color.setHex(0x060b14);
        this.groundMat.roughness = 0.92;
      }
    }

    if (this.gridHelper) {
      if (preset === 'day') {
        this.gridHelper.material.color.setHex(0x3e4c63);
        this.gridHelper.material.opacity = 0.4;
      } else if (isGolden) {
        this.gridHelper.material.color.setHex(0x78350f);
        this.gridHelper.material.opacity = 0.35;
      } else {
        this.gridHelper.material.color.setHex(0x1e293b);
        this.gridHelper.material.opacity = 0.6;
      }
    }

    this.currentTimePreset = preset;
    this.lastPjuLightPosition.set(Infinity, Infinity, Infinity);
    if (preset === 'day') this.pjuLightsActive = false;
    this.pjuLightPool.forEach((light) => {
      light.intensity = isNight ? 1.8 : isGolden ? 0.6 : 0;
      if (preset === 'day') light.visible = false;
    });

    const monasSpots = this.scene.getObjectsByProperty("name", "monas-spotlight");
    monasSpots.forEach((s) => {
      s.intensity = isNight ? 4.5 : isGolden ? 1.2 : 0;
    });

    this.nightMaterials.forEach((m) => {
      const intensity = m.userData?.nightIntensity ?? 0.88;
      m.emissiveIntensity = isNight ? intensity : isGolden ? intensity * 0.4 : 0;
    });

    // Selective Night Bloom Targets: PJU, Taman Anggrek LED, Menara BCA Crown, and Monas Flame
    this.glowMaterials.forEach((m) => {
      if (m.name === 'pju-bulb') {
        m.emissiveIntensity = isNight ? 2.6 : isGolden ? 1.0 : 0.0;
      } else if (m.name === 'monas-flame') {
        m.emissiveIntensity = isNight ? 2.8 : isGolden ? 1.4 : 0.6;
      } else if (m.name === 'menara-bca-crown') {
        m.emissiveIntensity = isNight ? 2.7 : isGolden ? 1.2 : 0.3;
      } else if (m.name === 'led-taman-anggrek') {
        m.emissiveIntensity = isNight ? 2.4 : isGolden ? 1.0 : 0.4;
      }
    });
  }

  setNightMode(isNight, nightFactor = 1.0) {
    this.setTimePreset(isNight ? 'night' : 'day');
  }
}
