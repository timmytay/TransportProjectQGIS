// ===== ЦЕНТРЫ ПРИТЯЖЕНИЯ: МОДЕЛЬ ХАФФА ПО УЛИЧНО-ДОРОЖНОЙ СЕТИ =====
// Центр района — реальный крупный объект (вуз, ТЦ, больница, завод, вокзал), к которому
// «тянутся» окружающие здания. Так строят зоны тяготения в транспортном моделировании:
//  1) масса (привлекательность) здания  M = нежилая площадь этажей × коэффициент группы приоритета;
//  2) центры притяжения программа находит сама: здания с M ≥ порога; крупные здания ближе R_MERGE
//     друг к другу (корпуса одного вуза, корпуса ТЦ) объединяются в один центр, массы складываются;
//  3) каждое здание относится к центру с наибольшим притяжением (модель Хаффа)
//        A_ij = M_j / max(d_ij, d0)^β,
//     где d_ij — расстояние по улично-дорожной сети (граф.gpkg), а не по прямой;
//  4) районы не пересекают барьеры: здание может тянуться только к центру своей части области;
//  5) слабые центры (зона тяготения < MIN_CATCHMENT зданий) отсеиваются, распределение пересчитывается;
//  6) каждый район делается сплошным: оторванные куски передаются соседнему району (сервер);
//  7) соседние районы раскрашиваются разными цветами (как раскраска политической карты).
const ATTRACT_GROUP_FACTOR = { 1: 3, 2: 2.5, 3: 2, 4: 1.5, 5: 0, 0: 1 };  // 0 — категория неизвестна
const GRAVITY_BETA = 2;        // показатель затухания с расстоянием (типично 1,5–2)
const GRAVITY_D0_M = 100;      // минимальное расстояние, м
const CENTER_MERGE_M = 500;    // крупные здания ближе 500 м (5–7 мин пешком) — один центр (кампус, комплекс ТЦ)
const MIN_CATCHMENT = 50;      // центр, к которому тянется меньше 50 зданий, отсеивается (слабый центр)
// в режиме масштабирования радиус комплекса и минимальная зона тяготения зависят от уровня масштаба
const mergeRadius = () => window.zoomRun ? window.zoomRun.level.merge : CENTER_MERGE_M;
const minCatchment = () => window.zoomRun ? window.zoomRun.level.minCatch : MIN_CATCHMENT;
const CONTIG_RADIUS_M = 150;   // район — сплошная территория: соседние здания района не дальше 150 м

// Нежилая площадь этажей здания (по профилю mix: всё, кроме SQ1 «Жильё»)
function nonResidentialArea(p) {
    if (p.mix) {
        let s = 0;
        for (const [c, a] of Object.entries(parsePairs(p.mix))) if (c !== 'SQ1') s += a;
        return s;
    }
    if (p.cat === 'SQ1') return 0;          // жилой дом без организаций
    return p.weight || 0;                    // нежилое здание без данных (склад, производство…)
}
function attractionMass(p) {
    return nonResidentialArea(p) * (ATTRACT_GROUP_FACTOR[p.prio || 0] ?? 1);
}

// Локальные метры: долгота × 111 320·cos φ, широта × 110 540
function setLocalXY(points) {
    if (!points.length) return;
    const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length;
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
    for (const p of points) { p._x = p.lng * kx; p._y = p.lat * ky; }
}
function distM(a, b) { return Math.hypot(a._x - b._x, a._y - b._y); }

// Автоматический поиск центров притяжения в части области
function detectCenters(gp, minMass) {
    const cands = gp.filter(p => p.mass >= minMass).sort((a, b) => b.mass - a.mass);
    const centers = [];
    for (const c of cands) {
        const near = centers.find(z => distM(z.point, c) <= mergeRadius());
        if (near) { near.mass += c.mass; near.members.push(c); }     // часть того же комплекса
        else centers.push({ point: c, mass: c.mass, members: [c] });
    }
    return centers;
}

// Ручной режим: ровно n центров — самые «тяжёлые» здания, не ближе D_min = ½·√(S/n)
function pickAnchors(groupPoints, n, areaM2) {
    let dmin = 0.5 * Math.sqrt(areaM2 / n);
    const byMass = groupPoints.filter(p => p.mass > 0).sort((a, b) => b.mass - a.mass);
    const byArea = [...groupPoints].sort((a, b) => (b.weight || 0) - (a.weight || 0));
    const chosen = [];
    for (let pass = 0; pass < 4 && chosen.length < n; pass++) {
        for (const list of [byMass, byArea]) {
            for (const c of list) {
                if (chosen.length >= n) break;
                if (chosen.includes(c)) continue;
                if (chosen.every(a => distM(a, c) >= dmin)) chosen.push(c);
            }
        }
        dmin /= 2;
    }
    return chosen;
}

async function attractionClustering(points, k, groups, auto, minMass) {
    setLocalXY(points);
    for (const p of points) p.mass = attractionMass(p);
    const alloc = auto ? null : allocateClusters(groups, k);
    const faceArea = new Map();
    (window.currentFaces?.features || []).forEach(f => faceArea.set(f.properties.face_id, f.properties.area_km2 * 1e6));

    const anchors = [];
    for (const [face, gp] of groups.entries()) {
        if (!gp.length) continue;
        let C;
        if (auto) {
            C = detectCenters(gp, minMass);
        } else {
            let area = faceArea.get(face);
            if (!area) {
                let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
                for (const p of gp) {
                    x0 = Math.min(x0, p._x); x1 = Math.max(x1, p._x);
                    y0 = Math.min(y0, p._y); y1 = Math.max(y1, p._y);
                }
                area = Math.max(1, (x1 - x0) * (y1 - y0));
            }
            C = pickAnchors(gp, alloc.get(face) || 1, area).map(p => ({ point: p, mass: p.mass, members: [p] }));
        }
        if (!C.length) {   // в части нет крупных объектов — центром становится самое большое здание
            const big = gp.reduce((m, p) => (p.mass > m.mass || (p.mass === m.mass && (p.weight || 0) > (m.weight || 0))) ? p : m, gp[0]);
            C = [{ point: big, mass: big.mass, members: [big], minor: true }];
        }
        C.forEach(c => { c.face = face; if (!(c.mass > 0)) c.mass = c.point.weight || 1; anchors.push(c); });
    }

    // final = false — промежуточный расчёт при отсеве слабых центров: без «склейки» районов (быстрее)
    const huff = async (anc, final = true) => {
        const resp = await fetch('http://127.0.0.1:8000/api/huff-assign', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                points: points.map(p => [p.lng, p.lat]),
                faces: points.map(p => p.face ?? 0),
                anchors: anc.map(a => ({ lng: a.point.lng, lat: a.point.lat, mass: a.mass, face: a.face,
                                         members: a.members.map(m => m.idx) })),
                beta: GRAVITY_BETA, d0: GRAVITY_D0_M, network: true,
                contiguous: final, contig_radius: CONTIG_RADIUS_M,
                relief: reliefOn()
            })
        });
        const r = await resp.json();
        if (r.error) throw new Error(r.error);
        return r;
    };
    let res = await huff(anchors, !auto);
    // отсев слабых центров (только в автоматическом режиме): пока есть центр с маленькой зоной
    // тяготения, убираем самый слабый (в части области должен остаться хотя бы один центр)
    for (let it = 0; auto && it < 30; it++) {
        const cnt = new Array(anchors.length).fill(0);
        res.labels.forEach(l => cnt[l]++);
        const perFace = {};
        anchors.forEach(a => perFace[a.face] = (perFace[a.face] || 0) + 1);
        let worst = -1;
        anchors.forEach((a, j) => {
            if (cnt[j] < minCatchment() && perFace[a.face] > 1 && (worst < 0 || cnt[j] < cnt[worst] || (cnt[j] === cnt[worst] && a.mass < anchors[worst].mass))) worst = j;
        });
        if (worst < 0) break;
        anchors.splice(worst, 1);
        res = await huff(anchors, false);
    }
    if (auto) res = await huff(anchors, true);   // окончательное распределение — со «склейкой» районов
    // после «склейки» районов здание-центр могло уйти в соседний район (если оно стояло отдельно от
    // основной массы своего района) — тогда звезда переносится на самое крупное здание своего района
    anchors.forEach((a, j) => {
        if (res.labels[a.point.idx] === j) return;
        let best = null;
        points.forEach((p, i) => { if (res.labels[i] === j && (!best || p.mass > best.mass ||
            (p.mass === best.mass && (p.weight || 0) > (best.weight || 0)))) best = p; });
        if (best) { a.point = best; a.moved = true; }
    });
    window.districtAdjacency = res.adjacency || [];
    window.clusterAnchors = anchors;
    window.lastHuffInfo = { method: res.method, centers: anchors.length, medianDist: res.median_dist_m, moved: res.moved, relief: res.relief };
    return res.labels;
}
