// Выгрузка профилей районов в CSV (для отчёта и для кластеризации зон по профилю)
function exportZoneProfiles() {
    const cs = window.currentCentroids || [];
    if (!cs.length) { showStatus('Сначала выполните районирование', 'error'); return; }
    const codes = Object.keys(window.categoryInfo || {});
    const head = ['район', 'центр_притяжения', 'тип_зоны', 'широта', 'долгота', 'зданий', 'площадь_этажей_м2', 'население', 'организаций',
        'ведущая_категория', ...FUNCTION_ORDER.map(f => 'доля_' + f), 'доля_нет_данных',
        ...codes.map(c => 'S_' + c), ...codes.map(c => 'N_' + c)];
    const rows = cs.map(c => {
        const p = c.profile;
        const share = f => (p.funcShares.find(x => x.f === f)?.share || 0).toFixed(4);
        return [c.clusterId, c.anchor ? anchorLabel(c.anchor) : '', p.zoneType, c.lat.toFixed(6), c.lng.toFixed(6), c.pointCount, Math.round(c.totalArea),
            Math.round(c.totalPopulation), p.nOrgs, p.leadCat || '', ...FUNCTION_ORDER.map(share), p.unknownShare.toFixed(4),
            ...codes.map(k => Math.round(p.catArea[k] || 0)), ...codes.map(k => p.orgCount[k] || 0)];
    });
    const esc = v => /[";,\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;
    const csv = '﻿' + [head, ...rows].map(r => r.map(esc).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `профили_районов_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
window.exportZoneProfiles = exportZoneProfiles;

function exportODCsv(zones, matrix) {
    const rows = [['Откуда / куда', ...zones.map(z=>z.clusterId)],
        ...matrix.map((row,i)=>[zones[i].clusterId,...row.map(x=>x.toFixed(6).replace('.',','))])];
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.join(';')).join('\r\n')], {type:'text/csv;charset=utf-8'}));
    link.download = 'OD_scenario.csv';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

async function exportSmallDistrictsXls() {
    const centers = window.currentCentroids || [];
    if (!centers.length || !currentClusteredPoints?.length) {
        showStatus('Сначала выполните районирование', 'info');
        return;
    }
    const faceByDistrict = new Map();
    for (const { properties: p } of currentClusteredPoints) {
        const id = Number(p.cluster_id);
        const face = p.face_id ?? null;
        if (!faceByDistrict.has(id)) faceByDistrict.set(id, face);
        else if (faceByDistrict.get(id) !== face) faceByDistrict.set(id, null);
    }
    const districts = centers.map(c => ({
        id: Number(c.clusterId),
        face: faceByDistrict.get(Number(c.clusterId)) ?? null,
        buildings: c.pointCount,
        residents: c.totalPopulation,
        floor_area: c.totalArea
    }));

    const button = document.getElementById('exportSmallDistrictsBtn');
    if (button.classList.contains('exporting')) return;
    button.classList.add('exporting');
    button.disabled = true;
    try {
        const url = new URL('/export-districts-xls', 'http://127.0.0.1:8000');
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ districts })
        });
        if (!response.ok) {
            const error = await response.json().catch(() => null);
            throw new Error(typeof error?.detail === 'string' ? error.detail : 'HTTP ' + response.status);
        }
        const href = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = href;
        link.download = 'small_districts.xls';
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (error) {
        showStatus('Не удалось выгрузить XLS — ' + error.message, 'error');
    } finally {
        button.classList.remove('exporting');
        updateDistrictExportButtons();
    }
}
window.exportSmallDistrictsXls = exportSmallDistrictsXls;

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
    hint.hidden = districtCount === 0 || hasPolygons;
}

updateDistrictExportButtons();
