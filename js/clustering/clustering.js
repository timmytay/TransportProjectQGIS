// Выполнение кластеризации
function zoningProgressPanel(button) {
    let panel = document.getElementById('zoningProgress');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'zoningProgress';
        panel.style.cssText = 'font-size:12px;line-height:1.45;margin:6px 0';
        const text = document.createElement('div');
        text.setAttribute('role', 'status');
        const bar = document.createElement('progress');
        bar.setAttribute('aria-label', 'Ход районирования');
        bar.style.cssText = 'width:100%;height:8px;margin-top:3px';
        panel.append(text, bar);
        button.after(panel);
    }
    return panel;
}

async function performClustering() {
    const runId = window.clusterRunId = (window.clusterRunId || 0) + 1;
    window.zoningProgressOwner = runId;
    const button = document.getElementById('performClusteringBtn');
    const panel = button ? zoningProgressPanel(button) : null;
    const started = performance.now();
    const diagnostics = window.zoningDiagnostics;
    let phase = null, phaseStarted = started;
    diagnostics?.record('Запуск', {
        method: document.getElementById('clusteringMethod')?.value,
        zoomMode: Boolean(window.zoomRun),
        municipality: Boolean(typeof selectedArea !== 'undefined' && selectedArea?.municipalitySelection)
    });
    const status = panel?.firstElementChild;
    const bar = panel?.lastElementChild;
    if (button) {
        button.disabled = true;
        button.textContent = 'Выполняется…';
    }
    if (bar) bar.hidden = false;
    async function stage(message) {
        if (window.clusterRunId !== runId) return false;
        if (status) status.textContent = message;
        if (phase) diagnostics?.record('Этап завершён', { phase, ms: Math.round(performance.now() - phaseStarted) });
        phase = message;
        phaseStarted = performance.now();
        diagnostics?.record('Этап начат', { phase });
        // Даём браузеру отрисовать этап перед синхронной работой.
        await new Promise(resolve => setTimeout(resolve, 35));
        return window.clusterRunId === runId;
    }
    let complete = false;
    try {
        complete = (await calculateZoning(runId, stage)) === true;
        return complete;
    } catch (error) {
        if (window.clusterRunId === runId) {
            console.error(error);
            showStatus('Ошибка районирования — ' + error.message, 'error');
        }
        return false;
    } finally {
        if (window.zoningProgressOwner === runId) {
            const cancelled = window.clusterRunId !== runId;
            diagnostics?.record(cancelled ? 'Отменён' : complete ? 'Готово' : 'Не завершён', {
                phase, phaseMs: Math.round(performance.now() - phaseStarted),
                totalMs: Math.round(performance.now() - started),
                districts: complete && !cancelled ? window.currentCentroids?.length : null
            }, !complete && !cancelled);
            if (button) {
                button.disabled = false;
                button.textContent = 'Выполнить районирование';
            }
            if (bar) bar.hidden = true;
            if (status) {
                const elapsed = ((performance.now() - started) / 1000).toFixed(1);
                const count = window.currentCentroids?.length ?? 0;
                status.textContent = complete && window.clusterRunId === runId
                    ? 'Районов ' + count + ' · ' + elapsed + ' с'
                    : window.clusterRunId === runId ? 'Расчёт не завершён' : '';
            }
        }
    }
}

async function calculateZoning(runId, stage) {
   // старые незавершённые расчёты не рисуем
    const Z = window.zoomRun ? window.zoomRun.level : null;               // параметры уровня масштаба
    // Центрам притяжения нужны площади, этажность и категории зданий — они есть только
    // в слое «Центроиды зданий». В точках «Население зданий» площадей нет: все здания
    // получили бы одинаковую массу, и центр ставился бы на случайный дом.
    const methodSel = document.getElementById('clusteringMethod');
    const srcSel = document.getElementById('clusteringSource');
    if (methodSel && methodSel.value === 'attract' && srcSel && srcSel.value !== 'buildings_centroids') {
        srcSel.value = 'buildings_centroids';
        showStatus('Для центров притяжения нужны площади зданий — использую слой «Центроиды зданий»', 'info');
    }
    const sourceKey = getClusteringSourceKey();
    const sourceLayer = layers[sourceKey];

    // Если выбранный слой зданий ещё не загружен — загружаем
    if (sourceLayer && !sourceLayer.data) {
        showStatus("Загрузка зданий...", "info");
        if (!(await stage('Загрузка зданий…'))) return false;
        await loadLayer(sourceKey);
    }

    if (!sourceLayer || !sourceLayer.data || sourceLayer.data.features.length === 0) {
        showStatus("Нет данных о зданиях", "error");
        return;
    }

    const municipalityGeometry = selectedArea?.municipalitySelection
        ? selectedArea.toGeoJSON(false).geometry : null;
    if (!(await stage('Отбор зданий по границе…'))) return false;
    let targetPoints;

    if (selectedArea || window.zoomRun) {
        targetPoints = getPointsInArea(sourceLayer);
        if (targetPoints.length === 0) {
            showStatus("В выбранной области нет зданий", "error");
            return;
        }
    } else {
        if (sourceKey === 'buildings_centroids') {
            showStatus("Выделите область на карте: центроидов слишком много для всей территории", "error");
            return;
        }
        targetPoints = [];
        sourceLayer.data.features.forEach(f => {
            const bp = featureToBuildingPoint(f, targetPoints.length);
            if (bp) targetPoints.push(bp);
        });
    }

    // Барьеры: выделенная область разрезается всеми включёнными барьерами на части,
    // каждое здание относится к своей части (раздел «Барьеры» в отчёте)
    let barrier = null;
    try {
        if (activeBarrierKeys().length) showStatus('Разрезаю область барьерами...', 'info');
        if (!(await stage('Обработка барьеров…'))) return false;
        barrier = await updateBarriers(selectionGeometry(targetPoints), targetPoints);
    } catch (e) {
        console.error('Барьеры:', e);
        showStatus('Ошибка обработки барьеров: ' + e.message, 'error');
        return;
    }
    if (!(await stage('Расчёт районов…'))) return false;
    const groups = groupPointsByFaces(targetPoints, barrier);
    const nonEmpty = [...groups.values()].filter(g => g.length).length;

    let labels = [];
    let requestedCount = null;
    const method = document.getElementById('clusteringMethod').value;

    window.clusterAnchors = null;
    if (method === 'attract') {
        // в режиме масштабирования порог крупного объекта и число районов задаёт уровень масштаба
        const k = Z ? scaleK(targetPoints, Z) : parseInt(document.getElementById('kmeansClusters').value);
        const auto = Z ? true : (document.getElementById('autoCenters')?.checked ?? true);
        const minMass = Z ? Z.minMass : parseFloat(document.getElementById('attractMinMass')?.value || 20000);
        showStatus('Ищу центры притяжения и считаю расстояния по дорогам...', 'info');
        try {
            labels = await attractionClustering(targetPoints, k, groups, auto, minMass);
        } catch (e) {
            console.error(e); showStatus('Ошибка модели притяжения: ' + e.message, 'error'); return;
        }
    } else if (method === 'kmeans') {
        const k = Z ? scaleK(targetPoints, Z) : parseInt(document.getElementById('kmeansClusters').value);
        requestedCount = k;
        labels = await kMeansWithBarriers(targetPoints, k, groups);
    } else if (method === 'dbscan') {
        const epsilon = Z ? Z.eps : parseFloat(document.getElementById('dbscanEpsilon')?.value ?? 300);
        const minSamples = parseInt(document.getElementById('dbscanMinSamples')?.value ?? 5);
        labels = await dbscanWithBarriers(targetPoints, epsilon, minSamples, groups);
    }

    if (runId !== window.clusterRunId) return false;   // пока считали, карту сдвинули — рисует новый расчёт
    if (typeof polygonLayer !== 'undefined' && polygonLayer) {   // полигоны относятся к предыдущему расчёту
        map.removeLayer(polygonLayer); polygonLayer = null; currentPolygons = null;
    }
    window.lastBarrierInfo = barrier ? { layers: barrier.keys, faces: barrier.stats.faces, nonEmpty } : null;
    if (!(await stage('Отрисовка районов…'))) return false;
    window.zoningDiagnostics?.record('Результат расчёта', { buildings: targetPoints.length,
        occupiedFaces: nonEmpty, barrierLayers: barrier?.keys ?? [],
        districts: new Set(labels.filter(label => label >= 0)).size });
    displayClusteringResults(targetPoints, labels, method);
    const countStatus = document.getElementById('districtCountResult');
    if (countStatus) {
        countStatus.hidden = requestedCount === null;
        const actual = new Set(labels.filter(label => label >= 0)).size;
        let message = 'Запрошено ' + requestedCount + ' · получено ' + actual;
        if (barrier && nonEmpty > requestedCount) {
            message += '. Барьеры выделили ' + nonEmpty + ' частей со зданиями.';
        }
        countStatus.textContent = requestedCount === null ? '' : message;
    }
    window.currentFaces = barrier?.faces ?? null;
    updateResultBarriers(barrier);
    if (municipalityGeometry) {
        window.currentFaces = barrier?.faces ?? {
            type: 'FeatureCollection',
            features: [{
                type: 'Feature', geometry: municipalityGeometry,
                properties: { face_id: 0 }
            }]
        };
    }
    return true;
}
function updateDistrictExportButtons() {
    const districtCount = window.currentCentroids?.length ?? 0;
    const hasPoints = Boolean(currentClusteredPoints?.length);
    const hasPolygons = Boolean(currentPolygons?.features?.length);

    const profiles = document.getElementById('exportProfilesBtn');
    const statistics = document.getElementById('exportSmallDistrictsBtn');
    const matsim = document.getElementById('exportMatsimBtn');
    const geojson = document.getElementById('exportPolygonsBtn');
    const hint = document.getElementById('exportPolygonsHint');

    profiles.disabled = districtCount === 0;
    statistics.disabled = districtCount === 0 || !hasPoints ||
        statistics.classList.contains('exporting');
    matsim.disabled = districtCount < 2 || !hasPoints ||
        matsim.getAttribute('aria-busy') === 'true';
    geojson.disabled = !hasPolygons;

    if (hint) hint.hidden = districtCount === 0 || hasPolygons;
}

updateDistrictExportButtons();