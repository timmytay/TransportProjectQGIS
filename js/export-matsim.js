window.exportMatsimScenario = async function () {
    const centers = window.currentCentroids || [];
    if (centers.length < 2 || !currentClusteredPoints?.length) {
        showStatus('Для MATSim нужно минимум два рассчитанных района', 'info');
        return;
    }
    const answer = prompt('Количество агентов в сценарии MATSim', '300');
    if (answer === null) return;
    const agents = Number(answer);
    if (!Number.isSafeInteger(agents) || agents < 1) {
        showStatus('Количество агентов должно быть целым положительным числом', 'error');
        return;
    }
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    function include(x, y) {
        bounds[0] = Math.min(bounds[0],x);
        bounds[1] = Math.min(bounds[1],y);
        bounds[2] = Math.max(bounds[2],x);
        bounds[3] = Math.max(bounds[3],y);
    }
    for (const f of currentClusteredPoints) include(...f.geometry.coordinates);
    const zones = centers.map(c => {
        include(c.lng,c.lat);
        return {id:Number(c.clusterId),lng:c.lng,lat:c.lat,residents:c.totalPopulation,
                organizations:c.profile?.nOrgs ?? 0, buildings:c.pointCount, floor_area:c.totalArea};
    });
    const button = document.getElementById('exportMatsimBtn');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Готовим файлы MATSim…';
    try {
        const response = await fetch('/export-matsim', {
            method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({zones,bounds,agents})
        });
        if (!response.ok) {
            const error = await response.json().catch(() => null);
            throw new Error(typeof error?.detail === 'string' ? error.detail : 'HTTP ' + response.status);
        }
        const url = URL.createObjectURL(await response.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = 'matsim_scenario.zip';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showStatus('Сценарий MATSim выгружен', 'success');
    } catch (error) {
        showStatus('Ошибка выгрузки MATSim — ' + error.message, 'error');
    } finally {
        button.removeAttribute('aria-busy');
        button.textContent = 'Сценарий MATSim (ZIP)';
        updateDistrictExportButtons();
    }
};
