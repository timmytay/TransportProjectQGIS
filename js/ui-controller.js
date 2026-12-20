// Показ статуса
function showStatus(msg, type) {
    const div = document.createElement('div');
    div.className = `status ${type}`;
    div.textContent = msg;
    div.style.cssText = 'position:fixed; bottom:20px; right:360px; z-index:2000; padding:10px 15px; border-radius:6px; max-width:350px; box-shadow:0 2px 8px rgba(0,0,0,0.2); background:white; font-weight:500; z-index:10000;';
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 4000);
}

// Переключение группы слоев
function toggleGroup(header) {
    const content = header.nextElementSibling;
    const icon = header.querySelector('.toggle-icon');
    if (content.classList.contains('collapsed')) {
        content.classList.remove('collapsed');
        icon.textContent = '▼';
    } else {
        content.classList.add('collapsed');
        icon.textContent = '▶';
    }
}

// Глобальные переменные
let drawControl = null;
let drawnItems = null;
let selectedArea = null;
let drawHandler = null;
let editToolbar = null;
const areaStyle = { color: '#ff0000', weight: 3, fillOpacity: 0.2 };

function initDrawnItems() {
    drawnItems = new L.FeatureGroup().addTo(map);
    drawnItems.on('layeradd layerremove', () => {
        setSelectionLegend(drawnItems.getLayers().length > 0);
    });
}

function setAreaStatus(message, kind = 'info') {
    const status = document.getElementById('areaStatus');
    status.textContent = message;
    status.className = 'status ' + kind;
}

function stopAreaDrawing() {
    drawHandler?.disable();
    drawHandler = null;
}

function areaReady() {
    setAreaStatus('Область выбрана. Можно выполнить районирование.', 'success');
}

function useArea(layer) {
    clearClustering();
    drawnItems.clearLayers();
    drawnItems.addLayer(layer);
    selectedArea = layer;
    editToolbar.hidden = false;
    areaReady();
}

function clearSelectedArea() {
    stopAreaDrawing();
    // Отменяем активное редактирование перед удалением слоя.
    drawControl._toolbars.edit.disable();
    drawnItems.clearLayers();
    selectedArea = null;
    editToolbar.hidden = true;
    clearClustering();
    setAreaStatus('Выберите форму области');
}

function createDrawControl() {
    drawControl = new L.Control.Draw({
        position: 'topleft',
        draw: false,
        edit: { featureGroup: drawnItems, edit: true, remove: false }
    });
    map.addControl(drawControl);
    editToolbar = drawControl.getContainer();
    editToolbar.hidden = true;
    const tools = editToolbar.querySelector('.leaflet-draw-toolbar');
    const pencil = tools.querySelector('.leaflet-draw-edit-edit');
    pencil.title = 'Изменить область';
    pencil.setAttribute('aria-label', pencil.title);
    const trash = document.createElement('a');
    trash.href = '#';
    trash.className = 'leaflet-draw-edit-remove';
    trash.title = 'Очистить область';
    trash.setAttribute('aria-label', trash.title);
    trash.setAttribute('role', 'button');
    tools.append(trash);
    L.DomEvent.on(trash, 'click', L.DomEvent.stop);
    L.DomEvent.on(trash, 'click', clearSelectedArea);
    trash.addEventListener('keydown', event => {
        if (event.key === ' ') {
            event.preventDefault();
            clearSelectedArea();
        }
    });
    map.on(L.Draw.Event.CREATED, event => useArea(event.layer));
    map.on(L.Draw.Event.EDITSTART, stopAreaDrawing);
    map.on(L.Draw.Event.EDITED, event => {
        event.layers.eachLayer(layer => {
            if (layer.areaShape === 'square') {
                const bounds = layer.getBounds();
                const center = bounds.getCenter();
                const ne = bounds.getNorthEast();
                const north = L.latLng(ne.lat, center.lng);
                const east = L.latLng(center.lat, ne.lng);
                const half = Math.min(center.distanceTo(north), center.distanceTo(east));
                layer.setBounds(squareBounds(center, half * 2));
            }
        });
        clearClustering();
        areaReady();
    });
}

function squareBounds(center, side) {
    const halfDegrees = (side / 2) / L.CRS.Earth.R * 180 / Math.PI;
    const eastDegrees = halfDegrees / Math.cos(center.lat * Math.PI / 180);
    return L.latLngBounds([center.lat - halfDegrees, center.lng - eastDegrees],
                          [center.lat + halfDegrees, center.lng + eastDegrees]);
}

function changeDrawType(type) {
    stopAreaDrawing();
    drawControl._toolbars.edit.disable();
    const Tool = { circle: L.Draw.Circle, rectangle: L.Draw.Rectangle, polygon: L.Draw.Polygon }[type];
    drawHandler = new Tool(map, { shapeOptions: areaStyle, repeatMode: false, allowIntersection: false });
    drawHandler.enable();
    const hints = {
        circle: 'Потяните от центра круга',
        rectangle: 'Потяните от угла прямоугольника',
        polygon: 'Поставьте хотя бы три вершины и нажмите на первую, чтобы замкнуть контур'
    };
    setAreaStatus(hints[type]);
}

function initAreaButtons() {
    document.getElementById('selectCircleBtn').onclick = () => changeDrawType('circle');
    document.getElementById('selectRectangleBtn').onclick = () => changeDrawType('rectangle');
    document.getElementById('selectPolygonBtn').onclick = () => changeDrawType('polygon');
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && drawHandler) {
            stopAreaDrawing();
            if (selectedArea) areaReady();
            else setAreaStatus('Выберите форму области');
        }
    });
}

// Инициализация всех UI обработчиков
function initUIEventListeners() {
    console.log("Инициализация UI обработчиков...");

    // Чекбоксы слоев
    document.querySelectorAll('.layer-checkbox').forEach(cb => {
        cb.addEventListener('change', e => {
            const layerKey = e.target.dataset.layer;
            if (typeof toggleLayer === 'function') {
                toggleLayer(layerKey, e.target.checked);
            }
        });
    });

    initAreaButtons();
    const performBtn = document.getElementById('performClusteringBtn');
    const clearClusteringBtn = document.getElementById('clearClusteringBtn');

    // ГЛАВНАЯ КНОПКА - ВЫПОЛНИТЬ РАЙОНИРОВАНИЕ
    if (performBtn) {
        // Удаляем старые слушатели
        const newPerformBtn = performBtn.cloneNode(true);
        performBtn.parentNode.replaceChild(newPerformBtn, performBtn);

        newPerformBtn.addEventListener('click', function () {
            console.log("Кнопка районирования НАЖАТА!");
            if (typeof performClustering === 'function') {
                performClustering();
            } else {
                console.error("Функция performClustering не найдена!");
                showStatus("Ошибка: функция районирования не загружена", "error");
            }
        });
        console.log("Кнопка районирования привязана");
    } else {
        console.error("Кнопка performClusteringBtn не найдена в DOM");
    }

    if (clearClusteringBtn) {
        clearClusteringBtn.addEventListener('click', function () {
            clearMunicipalityOutline();
            console.log("Кнопка очистки результатов нажата");
            if (typeof clearClustering === 'function') {
                clearClustering();
            }
        });
    }

    // Методы кластеризации
    const methodSelect = document.getElementById('clusteringMethod');
    if (methodSelect) {
        methodSelect.addEventListener('change', () => {
            const m = methodSelect.value;
            const kmeansParams = document.getElementById('kmeansParams');
            const dbscanParams = document.getElementById('dbscanParams');
            const srcSel = document.getElementById('clusteringSource');
            if (m === 'attract' && srcSel) srcSel.value = 'buildings_centroids';   // центрам нужны площади зданий
            const attractParams = document.getElementById('attractParams');
            const auto = document.getElementById('autoCenters')?.checked;
            if (attractParams) attractParams.style.display = m === 'attract' ? 'block' : 'none';
            if (kmeansParams) kmeansParams.style.display = (m === 'kmeans' || (m === 'attract' && !auto)) ? 'block' : 'none';
            if (dbscanParams) dbscanParams.style.display = m === 'dbscan' ? 'block' : 'none';
        });
    }

    const autoCb = document.getElementById('autoCenters');
    if (autoCb) autoCb.addEventListener('change', () => methodSelect && methodSelect.dispatchEvent(new Event('change')));

    // Полигоны
    const polygonMethodSelect = document.getElementById('polygonMethod');
    if (polygonMethodSelect) {
        polygonMethodSelect.addEventListener('change', () => {
            const alphaParams = document.getElementById('alphaParams');
            if (alphaParams) alphaParams.style.display = polygonMethodSelect.value === 'alpha_shape' ? 'block' : 'none';
        });
    }

    const alphaValue = document.getElementById('alphaValue');
    if (alphaValue) {
        alphaValue.addEventListener('input', () => {
            const display = document.getElementById('alphaValueDisplay');
            if (display) display.textContent = alphaValue.value;
        });
    }

    const generatePolygonsBtn = document.getElementById('generatePolygonsBtn');
    if (generatePolygonsBtn) {
        generatePolygonsBtn.addEventListener('click', () => {
            if (typeof generatePolygons === 'function') generatePolygons();
        });
    }

    const exportPolygonsBtn = document.getElementById('exportPolygonsBtn');
    if (exportPolygonsBtn) {
        exportPolygonsBtn.addEventListener('click', () => {
            if (typeof exportPolygons === 'function') exportPolygons();
        });
    }

    const attractionDisplay = document.getElementById('attractionDisplay');
    if (attractionDisplay) {
        attractionDisplay.addEventListener('change', () => {
            if (typeof displayPolygons === 'function' && currentPolygons) {
                displayPolygons(currentPolygons);
            }
        });
    }
    console.log("Инициализация UI обработчиков завершена");
}
// The source layer remains clickable so the same municipality can be used again.
function clearMunicipalityOutline() {
    if (!selectedArea?.municipalitySelection) return;
    if (typeof stopAreaDrawing === 'function') stopAreaDrawing();
    drawnItems.removeLayer(selectedArea);
    selectedArea = null;
    if (typeof editToolbar !== 'undefined' && editToolbar) editToolbar.hidden = true;
    map.closePopup();
    const status = document.getElementById('areaStatus');
    if (status) {
        status.textContent = 'Выберите область на карте';
        status.className = 'status info';
    }
}
