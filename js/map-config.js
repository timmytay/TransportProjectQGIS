// Инициализация карты
var map = L.map('map', { preferCanvas: true }).setView([52.286, 104.305], 13);

map.createPane('building-points').style.zIndex = '399';
map.createPane('district-points').style.zIndex = '400';

// Базовый слой карты
const basemap = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors'
}).addTo(map);

const basemapToggle = L.control({ position: 'bottomright' });
basemapToggle.onAdd = () => {
    const container = L.DomUtil.create('div', 'map-toggle-control');
    const button = L.DomUtil.create('button', 'map-toggle-button', container);
    button.type = 'button';
    button.textContent = 'Карта';
    function syncButton() {
        const visible = map.hasLayer(basemap);
        button.setAttribute('aria-pressed', String(visible));
        button.title = visible ? 'Скрыть подложку' : 'Показать подложку';
    }
    button.addEventListener('click', () => {
        if (map.hasLayer(basemap)) map.removeLayer(basemap);
        else basemap.addTo(map);
        syncButton();
    });
    L.DomEvent.disableClickPropagation(container);
    L.DomEvent.disableScrollPropagation(container);
    syncButton();
    return container;
};
basemapToggle.addTo(map);


// Легенда
const legend = L.control({ position: 'bottomleft' });
legend.onAdd = () => {
    const div = L.DomUtil.create('div', 'info legend');
    div.id = 'mapLegendControl';
    div.hidden = true;
    div.style.cssText = 'background:white; padding:8px 12px; border-radius:6px; border:1px solid #ccc; font-size:12px; box-shadow:0 1px 3px rgba(0,0,0,0.1); max-width:200px;';
    div.innerHTML = `
        <details class="map-legend"><summary>Легенда</summary><div class="map-legend-content">
        <details id="buildingLegend" class="building-legend" hidden>
            <summary>Здания и категории</summary>
            <div id="buildingPopulationLegend" hidden><span style="background:#ff6b6b; display:inline-block; width:12px; height:12px; border-radius:50%;"></span> Здания</div>
            <div id="buildingContoursLegend" hidden><span style="background:#e74c3c; display:inline-block; width:12px; height:12px;"></span> Контуры зданий</div>
            <div id="buildingCategoriesLegend" hidden>
        <b style="font-size:11px">Центроиды зданий — приоритет категории:</b><br>
        <span style="background:#8e44ad; display:inline-block; width:10px; height:10px; border-radius:50%;"></span> 1 Транспорт, спецобъекты<br>
        <span style="background:#c0392b; display:inline-block; width:10px; height:10px; border-radius:50%;"></span> 2 Крупные центры притяжения<br>
        <span style="background:#2471a3; display:inline-block; width:10px; height:10px; border-radius:50%;"></span> 3 Социальные объекты<br>
        <span style="background:#e67e22; display:inline-block; width:10px; height:10px; border-radius:50%;"></span> 4 Торговля и услуги<br>
        <span style="background:#7f8c8d; display:inline-block; width:10px; height:10px; border-radius:50%;"></span> 5 Жильё, фон<br>
        <span style="background:#c8c8c8; display:inline-block; width:10px; height:10px; border-radius:50%;"></span> нет данных<br>
            </div>
        </details>
        <div id="layerLegend-water" hidden><span style="background:#4fc3f7; display:inline-block; width:12px; height:12px; border-radius:50%;"></span> Береговые контуры (барьер)</div>
        <div id="layerLegend-parks" hidden><span style="background:#81c784; display:inline-block; width:12px; height:12px; border-radius:50%;"></span> Парки (барьер)</div>
        <div id="layerLegend-graveyard" hidden><span style="background:#8d6e63; display:inline-block; width:12px; height:12px; border-radius:50%;"></span> Кладбища</div>
        <div id="layerLegend-landscape" hidden><span style="background:#488AC7; display:inline-block; width:12px; height:12px; border-radius:50%;"></span> Ландшафты</div>
        <div id="layerLegend-roads" hidden><span style="background:#ff9800; display:inline-block; width:15px; height:4px; margin-bottom:3px;"></span> Магистрали</div>
        <div id="layerLegend-agglom" hidden><span style="background:#d8cd88; display:inline-block; width:12px; height:12px; border-radius:50%;"></span> Агломерации</div>
        <div id="layerLegend-graph" hidden><span style="background:#9b59b6; display:inline-block; width:15px; height:4px; margin-bottom:3px;"></span> Граф</div>
        <div id="layerLegend-water_bodies" hidden><span style="background:#2980b9; display:inline-block; width:12px; height:12px; border-radius:50%;"></span> Водные объекты</div>
        <div id="layerLegend-settlements" hidden><span style="background:#f1c40f; display:inline-block; width:12px; height:12px; border-radius:50%;"></span> Нас. пункты</div>
        <div id="selectionLegend" hidden><span style="background:#ff0000; display:inline-block; width:12px; height:12px;"></span> Выделенная область</div>
        <div id="districtLegend" hidden>
            <hr style="margin:5px 0">
            <span style="background:#e74c3c; display:inline-block; width:12px; height:12px; border-radius:50%;"></span> Транспортные районы — цвет
            <div id="districtCenterLegend" hidden><span style="color:#222; font-size:14px;">★</span> <span id="districtCenterLegendLabel"></span></div>
        </div>
        </div></details>
    `;
    L.DomEvent.disableClickPropagation(div);
    L.DomEvent.disableScrollPropagation(div);
    return div;
};
legend.addTo(map);

const buildingLegendEntries = {
    buildings: 'buildingPopulationLegend',
    buildings_gen: 'buildingContoursLegend',
    buildings_centroids: 'buildingCategoriesLegend'
};

const otherLegendLayers = ['water', 'parks', 'graveyard', 'landscape', 'roads', 'agglom', 'graph', 'water_bodies', 'settlements'];
const layerLegendEntries = {
    ...Object.fromEntries(otherLegendLayers.map(key => [key, 'layerLegend-' + key])),
    ...buildingLegendEntries
};

map.on('layeradd layerremove', ({ layer }) => {
    const key = Object.keys(layerLegendEntries).find(key => window.layers?.[key]?.layer === layer);
    if (!key) return;
    document.getElementById(layerLegendEntries[key]).hidden = !map.hasLayer(layer);
    document.getElementById('buildingLegend').hidden = !Object.keys(buildingLegendEntries).some(key => {
        const buildingLayer = window.layers?.[key]?.layer;
        return buildingLayer && map.hasLayer(buildingLayer);
    });
    syncLegendVisibility();
});

function syncLegendVisibility() {
    const ids = ['buildingLegend', 'selectionLegend', 'districtLegend',
        ...otherLegendLayers.map(key => 'layerLegend-' + key)];
    document.getElementById('mapLegendControl').hidden =
        ids.every(id => document.getElementById(id).hidden);
}

function setSelectionLegend(visible) {
    document.getElementById('selectionLegend').hidden = !visible;
    syncLegendVisibility();
}

function setDistrictLegend(hasDistricts, centerLabel = '') {
    document.getElementById('districtLegend').hidden = !hasDistricts;
    document.getElementById('districtCenterLegend').hidden = !centerLabel;
    document.getElementById('districtCenterLegendLabel').textContent = centerLabel;
    syncLegendVisibility();
}

// Глобальные переменные
let clusteringResultLayer = null;
let currentPolygons = null;
let currentClusteredPoints = null;
let polygonLayer = null;
let barrierGeometries = [];

// Функция для генерации случайного цвета
function getRandomColor() {
    const hue = Math.random() * 360;
    return `hsl(${hue}, 70%, 55%)`;
}

// Функция для генерации набора цветов
function generateClusterColors(count) {
    const colors = [];
    for (let i = 0; i < count; i++) {
        const hue = (i * 137.5) % 360;
        colors.push(`hsl(${hue}, 70%, 55%)`);
    }
    return colors;
}

// Функция для обновления цветов кластеров
function updateClusterColors(colorCount) {
    clusterColors = generateClusterColors(colorCount);
}