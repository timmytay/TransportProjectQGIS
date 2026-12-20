function uniqueDistrictColors(ids) {
    const startHue = Math.random() * 360;
    const lightness = [47, 57, 40, 51, 61];
    return new Map(ids.map((id, i) => {
        const hue = (startHue + i * 137.50776405) % 360;
        return [id, 'hsl(' + hue.toFixed(6) + ', 72%, ' + lightness[i % lightness.length] + '%)'];
    }));
}

// Отображение результатов
function displayClusteringResults(points, labels, method) {
    if (typeof discardDistrictPointTiles === 'function') discardDistrictPointTiles();
    if (window.clusteringResultLayer) {
        map.removeLayer(window.clusteringResultLayer);
    }
    
    const uniqueClusters = [...new Set(labels.filter(l => l !== -1))];
    const colorMap = uniqueDistrictColors(uniqueClusters);
    const areaWeighted = method === 'kmeans' && points.some(point => point.hasArea);
    const centerLabel = areaWeighted ? 'Центр района (по площади зданий)' : 'Центр района';

    currentClusteredPoints = [];
    for (let i = 0; i < points.length; i++) {
        const clusterId = labels[i];
        if (clusterId !== -1) {
            currentClusteredPoints.push({
                type: "Feature",
                geometry: {
                    type: "Point",
                    coordinates: [points[i].lng, points[i].lat]
                },
                properties: {
                    cluster_id: clusterId,
                    face_id: points[i].face ?? null,
                    population: points[i].population ?? 0,
                    Насел: points[i].population ?? 0  // Для совместимости
                }
            });
        }
    }
    console.log(`Сохранено ${currentClusteredPoints.length} точек для генерации полигонов`);
    
    // ВЫЧИСЛЕНИЕ ЦЕНТРОВ КЛАСТЕРОВ
    const centroids = [];
    const clusterPoints = new Map();
    
    // Группируем точки по кластерам
    for (let i = 0; i < points.length; i++) {
        const clusterId = labels[i];
        if (clusterId === -1) continue;
        
        if (!clusterPoints.has(clusterId)) {
            clusterPoints.set(clusterId, []);
        }
        clusterPoints.get(clusterId).push(points[i]);
    }
    
    // Центр каждого района — центроид по площади зданий:
    //   X = Σ(x_i · S_i) / Σ S_i,  Y = Σ(y_i · S_i) / Σ S_i,  S_i — площадь здания
    for (const [clusterId, clusterPointList] of clusterPoints.entries()) {
        let sumLng = 0, sumLat = 0, sumW = 0;
        for (const point of clusterPointList) {
            const w = point.weight || 1;
            sumLng += point.lng * w;
            sumLat += point.lat * w;
            sumW += w;
        }
        // Профиль района (как в README руководителя): площадь этажей по категориям 2ГИС,
        // укрупнённая до функций, и число организаций по категориям
        const prof = computeZoneProfile(clusterPointList);

        const anc = window.clusterAnchors ? window.clusterAnchors[clusterId] : null;
        centroids.push({
            clusterId: clusterId,
            leadCat: prof.leadCat,
            profile: prof,
            anchor: anc ? { name: anc.point.name || null, cat: anc.point.cat || null, mass: anc.mass,
                            weight: anc.point.weight, lat: anc.point.lat, lng: anc.point.lng,
                            nOrgs: anc.point.feature?.properties?.n_orgs || 0, mix: anc.point.mix || null,
                            members: anc.members ? anc.members.length : 1, minor: !!anc.minor } : null,
            massLng: sumLng / sumW,   // центр тяжести застройки (для сравнения)
            massLat: sumLat / sumW,
            // звезда — на главном здании центра; если его центр масс снаружи контура — на точке внутри здания
            lng: anc ? (anc.point.inpt ? anc.point.inpt[0] : anc.point.lng) : sumLng / sumW,
            lat: anc ? (anc.point.inpt ? anc.point.inpt[1] : anc.point.lat) : sumLat / sumW,
            pointCount: clusterPointList.length,
            totalArea: clusterPointList.reduce((sum, p) => sum + (p.hasArea ? p.weight : 0), 0),
            totalPopulation: clusterPointList.reduce((sum, p) => sum + (p.population || 0), 0),
            color: colorMap.get(clusterId)
        });
    }
    const balance = populationBalance(points, labels, centroids, currentClusteredPoints);
    window.populationBalanceResult = balance;
    updateODPanel(centroids, balance);
    window.currentCentroids = centroids;
    updateDistrictExportButtons();

    // Точки кластеров
    const features = points.map((point, i) => ({
        type: "Feature",
        geometry: {
            type: "Point",
            coordinates: [point.lng, point.lat]
        },
        properties: {
            cluster_id: labels[i] === -1 ? 'Шум' : labels[i],
            population: point.population,
            method: method
        }
    }));
    

    const layerStarted = window.zoningDiagnostics ? performance.now() : 0;
    window.clusteringResultLayer = features.length > 15000 && typeof drawDistrictPointTiles === 'function'
        ? drawDistrictPointTiles(features, colorMap)
        : L.geoJSON({
        type: "FeatureCollection",
        features: features
    }, {
        pointToLayer: (f, latlng) => {
            const cid = f.properties.cluster_id;
            let color;
            if (cid === 'Шум') {
                color = '#95a5a6';
            } else {
                color = colorMap.get(parseInt(cid));
            }
            const pop = f.properties.population ?? 0;
            return L.circleMarker(latlng, {
                pane: 'district-points',
                radius: Math.min(8, Math.max(4, Math.sqrt(pop) / 5)),
                fillColor: color,
                color: '#fff',
                weight: 1,
                fillOpacity: 0.7,
                opacity: 0.8
            });
        },
        onEachFeature: (f, layer) => {
            layer.feature = f;
            layer.bindPopup(`
                <b>Население:</b> ${f.properties.population ?? 'нет данных'}<br>
                <b>Кластер:</b> ${f.properties.cluster_id}<br>
                <b>Метод:</b> ${f.properties.method}
            `);
        }
    }).addTo(map);
    

    window.zoningDiagnostics?.record('Слой точек', {
        points: features.length, mode: features.length > 15000 && typeof drawDistrictPointTiles === 'function' ? 'tiles' : 'leaflet',
        ms: Math.round(performance.now() - layerStarted)
    });

    // ОТОБРАЖЕНИЕ ЦЕНТРОВ КЛАСТЕРОВ (центроиды по площади зданий)
    if (window.centroidsLayer) {
        map.removeLayer(window.centroidsLayer);
        window.centroidsLayer = null;
    }
    let hasCenterMarkers = false;
    if (centroids.length > 0) {
        const active = new Set(window.lastBarrierInfo?.layers ?? []);
        const snapshots = ['parks', 'graveyard', 'roads'].flatMap(key =>
            layers[key]?.data && (active.has(key) || layers[key].visible)
                ? [{ key, entries: centerBarrierIndex(layers[key].data) }] : []);
        const markers = centroids.flatMap(c => {
            const position = districtMarkerPosition([c.lng, c.lat], clusterPoints.get(c.clusterId), snapshots);
            if (!position) return [];
            const icon = L.divIcon({
                className: 'cluster-centroid-icon',
                html: `<div style="color:${c.color}; font-size:26px; line-height:26px; text-shadow:0 0 3px #000, 0 0 2px #000;">★</div>`,
                iconSize: [26, 26],
                iconAnchor: [13, 13]
            });
            const areaTxt = c.totalArea > 0
                ? `<b>Площадь зданий:</b> ${Math.round(c.totalArea).toLocaleString('ru-RU')} м²<br>`
                : '';
            const catTxt = zoneProfileHtml(c.profile);
            return L.marker([position[1], position[0]], { icon: icon, zIndexOffset: 1000 })
                .bindPopup(`
                    <b>Центр района ${c.clusterId}</b><br>
                    ${c.anchor
                        ? `<i>центр притяжения — крупное здание</i><br><b>Объект:</b> ${anchorLabel(c.anchor)}<br>
                           ${c.anchor.name && c.anchor.nOrgs >= 10 ? `<b>Например:</b> ${c.anchor.name}<br>` : ''}
                           <b>Категория:</b> ${typeof categoryLabel === 'function' ? categoryLabel(c.anchor.cat) : (c.anchor.cat || '—')}<br>
                           ${c.anchor.members > 1 ? `<b>Комплекс:</b> ${c.anchor.members} крупных зданий в радиусе ${mergeRadius()} м<br>` : ''}
                           ${c.anchor.minor ? '<i>крупных объектов в этой части нет — центр по самому большому зданию</i><br>' : ''}
                           <b>Организаций в главном здании:</b> ${c.anchor.nOrgs}<br>
                           <b>Масса притяжения:</b> ${Math.round(c.anchor.mass).toLocaleString('ru-RU')}<br>`
                        : `<i>${centerLabel}</i><br>`}
                    <b>Зданий:</b> ${c.pointCount}<br>
                    ${areaTxt}
                    ${catTxt}
                    <b>Население:</b> ${Math.round(c.totalPopulation)}<br>
                    ${position[0] !== c.lng || position[1] !== c.lat
                        ? '<i>Метка перенесена к ближайшему зданию района вне барьера</i><br>' : ''}
                    <b>Координаты метки:</b> ${position[1].toFixed(6)}, ${position[0].toFixed(6)}
                `);
        });
        window.centroidsLayer = L.layerGroup(markers).addTo(map);
        hasCenterMarkers = markers.length > 0;
    }

    window.setDistrictLegend?.(
        uniqueClusters.length > 0,
        hasCenterMarkers ? (method === 'attract' ? 'Центр притяжения' : centerLabel) : ''
    );
    const bi = window.lastBarrierInfo;
    const hi = method === 'attract' ? window.lastHuffInfo : null;
    showStatus(`Районирование выполнено: ${uniqueClusters.length} районов` +
        (hi ? `; центров притяжения ${hi.centers}, расстояние ${hi.method === 'network+relief' ? 'по дорогам с учётом рельефа' : hi.method === 'network' ? 'по дорогам' : 'по прямой'}` : '') +
        (window.zoomRun ? `; масштаб: ${window.zoomRun.level.name}` : '') +
        (bi ? `; барьеры разделили область на ${bi.nonEmpty} частей с зданиями` : ''), "success");
}

function updateResultBarriers(barrier = null, hasResult = true) {
    const status = document.getElementById('resultBarriers');
    if (!status) return;
    let message = 'районирование ещё не выполнено';
    if (hasResult) {
        if (!barrier) {
            message = 'без барьеров';
        } else {
            const names = barrier.keys.map(key => layers[key].name).join(', ');
            message = barrier.stats.barriers_in_area
                ? names + ' · частей со зданиями ' + barrier.stats.nonempty_faces
                : names + ' · в выбранной области нет объектов барьеров';
        }
    }
    status.textContent = 'Барьеры в результате — ' + message;
}

function clearClustering() {
    window.zoningDiagnostics?.record('Очистка результата', {
        hadPoints: Boolean(window.clusteringResultLayer), hadCenters: Boolean(window.centroidsLayer)
    });
    if (typeof discardDistrictPointTiles === 'function') discardDistrictPointTiles();
    const smallExport = document.getElementById('exportSmallDistrictsBtn');
    if (smallExport) smallExport.disabled = true;
    const countStatus = document.getElementById('districtCountResult');
    if (countStatus) {
        countStatus.textContent = '';
        countStatus.hidden = true;
    }
    window.clusterRunId = (window.clusterRunId || 0) + 1;
    if (typeof scaleTimer !== 'undefined') clearTimeout(scaleTimer);
    if (typeof scalePending !== 'undefined') scalePending = false;
    updateResultBarriers(null, false);
    window.lastBarrierInfo = null;
    updateODPanel([], null);
    const profiles = document.getElementById('exportProfilesBtn');
    if (profiles) profiles.disabled = true;
    window.populationBalanceResult = null;
    window.currentCentroids = [];
    if (window.clusteringResultLayer) {
        map.removeLayer(window.clusteringResultLayer);
        window.clusteringResultLayer = null;
    }
    if (window.centroidsLayer) {
        map.removeLayer(window.centroidsLayer);
        window.centroidsLayer = null;
    }
    window.currentCentroids = null;
    if (window.barrierVisualLayer) { map.removeLayer(window.barrierVisualLayer); window.barrierVisualLayer = null; }
    window.currentFaces = null;
    currentClusteredPoints = null;  // ← ДОБАВЬТЕ
    currentPolygons = null;          // ← ДОБАВЬТЕ
    if (polygonLayer) {
        map.removeLayer(polygonLayer);
        polygonLayer = null;
    }
    updateDistrictExportButtons();
    window.setDistrictLegend?.(false);
    showStatus("Результаты районирования очищены", "info");
}

// Вспомогательная функция показа статуса
function showStatus(msg, type) {
    const div = document.createElement('div');
    div.className = `status ${type}`;
    div.textContent = msg;
    div.style.cssText = 'position:fixed; bottom:20px; right:360px; z-index:10000; padding:10px 15px; border-radius:6px; max-width:350px; box-shadow:0 2px 8px rgba(0,0,0,0.2); background:white; font-weight:500;';
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 4000);
}

const centerBarrierCache = new WeakMap();

function centerBarrierIndex(data) {
    if (centerBarrierCache.has(data)) return centerBarrierCache.get(data);
    const entries = [];
    for (const feature of data.features) {
        const g = feature.geometry;
        if (!g) continue;
        const lines = g.type === 'LineString' ? [g.coordinates]
            : g.type === 'MultiLineString' ? g.coordinates : [];
        const rings = [];
        for (const line of lines) {
            if (line.length < 4 || line[0][0] !== line.at(-1)[0] || line[0][1] !== line.at(-1)[1]) continue;
            const sign = Math.sign(line.slice(1).reduce((area, p, i) =>
                area + line[i][0] * p[1] - p[0] * line[i][1], 0));
            if (sign) rings.push({ sign, geometry: turf.polygon([line]) });
        }
        entries.push({ bounds: turf.bbox(feature), geometry: g, rings, lines: lines.filter(line => line.length >= 2).map(line => ({
            bounds: turf.bbox(turf.lineString(line)), line: turf.lineString(line)
        })) });
    }
    centerBarrierCache.set(data, entries);
    return entries;
}

function blockedCenter(coords, snapshots) {
    const [lon, lat] = coords;
    const inBounds = ([a, b, c, d], pad = 0) =>
        lon >= a - pad && lon <= c + pad && lat >= b - pad && lat <= d + pad;
    return snapshots.some(({ key, entries }) => entries.some(entry => {
        if (!inBounds(entry.bounds, .00012)) return false;
        const geo = entry.geometry;
        if (geo.type === 'Polygon' || geo.type === 'MultiPolygon') {
            return turf.booleanPointInPolygon(coords, geo);
        }
        if (key !== 'roads' && entry.rings.reduce((sum, ring) =>
            sum + (turf.booleanPointInPolygon(coords, ring.geometry) ? ring.sign : 0), 0)) return true;
        return entry.lines.some(({ bounds, line }) => inBounds(bounds, .00012) &&
            turf.pointToLineDistance(coords, line, { units: 'meters' }) <= 5);
    }));
}

function districtMarkerPosition(center, buildings, snapshots) {
    if (!blockedCenter(center, snapshots)) return center;
    const scale = Math.cos(center[1] * Math.PI / 180);
    let best = null, distance = Infinity;
    for (const p of buildings) {
        const candidate = p.inpt || [p.lng, p.lat];
        const d = ((candidate[0] - center[0]) * scale) ** 2 + (candidate[1] - center[1]) ** 2;
        if (d >= distance || blockedCenter(candidate, snapshots)) continue;
        distance = d;
        best = candidate;
    }
    return best;
}

