// ===== ПРОФИЛЬ ЗОНЫ ПО КАТЕГОРИЯМ 2ГИС =====
const FUNCTION_ORDER = ['Жилая', 'Торговля и услуги', 'Деловая', 'Социальная', 'Отдых и спорт',
    'Производственная', 'Транспортная', 'Прочее'];
const FUNCTION_COLORS = {   // категориальная палитра (фиксированный порядок, проверена на цветовую слепоту)
    'Жилая': '#2a78d6', 'Торговля и услуги': '#eb6834', 'Деловая': '#1baf7a', 'Социальная': '#eda100',
    'Отдых и спорт': '#e87ba4', 'Производственная': '#008300', 'Транспортная': '#6250d6', 'Прочее': '#e34948'
};
const ZONE_TYPE_NAMES = {
    'Жилая': 'Жилая', 'Торговля и услуги': 'Торговая', 'Деловая': 'Деловая', 'Социальная': 'Социальная',
    'Отдых и спорт': 'Рекреационная', 'Производственная': 'Производственная', 'Транспортная': 'Транспортная',
    'Прочее': 'Прочая'
};
const ZONE_DOMINANT_SHARE = 0.6;   // функция занимает >= 60% площади -> зона названа по ней, иначе смешанная

function parsePairs(str) {
    const out = {};
    if (!str) return out;
    for (const kv of str.split(';')) {
        const i = kv.lastIndexOf(':');
        if (i > 0) out[kv.slice(0, i)] = parseFloat(kv.slice(i + 1)) || 0;
    }
    return out;
}

// Площадь этажей здания по категориям: из поля mix, иначе вся площадь — категории здания
function buildingMix(point) {
    if (point.mix) return parsePairs(point.mix);
    if (point.cat) return { [point.cat]: point.weight || 0 };
    return { NA: point.weight || 0 };
}

function computeZoneProfile(points) {
    const catArea = {}, orgCount = {}, funcArea = {};
    let leadCat = null, leadRank = Infinity, unknownArea = 0, knownArea = 0, nOrgs = 0;
    for (const pt of points) {
        for (const [code, area] of Object.entries(buildingMix(pt))) {
            if (code === 'NA') { unknownArea += area; continue; }
            catArea[code] = (catArea[code] || 0) + area;
            knownArea += area;
            const f = window.categoryInfo?.[code]?.function || 'Прочее';
            funcArea[f] = (funcArea[f] || 0) + area;
        }
        for (const [code, n] of Object.entries(parsePairs(pt.orgc))) {
            orgCount[code] = (orgCount[code] || 0) + n;
            nOrgs += n;
        }
        // ведущая категория — самая приоритетная среди зданий района
        const codes = pt.orgc ? Object.keys(parsePairs(pt.orgc)) : (pt.cat ? [pt.cat] : []);
        for (const code of codes) {
            const rank = window.categoryInfo?.[code]?.rank ?? 999;
            if (code !== 'NA' && rank < leadRank) { leadRank = rank; leadCat = code; }
        }
    }
    const funcShares = FUNCTION_ORDER
        .map(f => ({ f, area: funcArea[f] || 0, share: knownArea ? (funcArea[f] || 0) / knownArea : 0 }))
        .filter(x => x.area > 0)
        .sort((a, b) => b.share - a.share);
    let zoneType = 'Нет данных';
    if (funcShares.length) {
        const top = funcShares[0];
        zoneType = top.share >= ZONE_DOMINANT_SHARE
            ? ZONE_TYPE_NAMES[top.f]
            : `Смешанная (${ZONE_TYPE_NAMES[top.f].toLowerCase()} + ${(ZONE_TYPE_NAMES[funcShares[1]?.f] || '').toLowerCase()})`;
    }
    return {
        zoneType, funcShares, catArea, orgCount, nOrgs, leadCat,
        knownArea, unknownArea,
        unknownShare: (knownArea + unknownArea) ? unknownArea / (knownArea + unknownArea) : 0
    };
}

function zoneProfileHtml(prof) {
    if (!prof || !prof.funcShares.length) return '<b>Профиль:</b> нет данных<br>';
    const bars = prof.funcShares.map(x => `
        <div style="display:flex;align-items:center;gap:6px;font-size:11px;line-height:14px">
          <span style="width:112px">${x.f}</span>
          <span style="display:inline-block;height:8px;width:${Math.max(2, Math.round(x.share * 110))}px;background:${FUNCTION_COLORS[x.f]}"></span>
          <span>${(x.share * 100).toFixed(1)}%</span>
        </div>`).join('');
    const topOrgs = Object.entries(prof.orgCount).filter(([c]) => c !== 'NA')
        .sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([c, n]) => `${window.categoryInfo?.[c]?.name || c} — ${n}`).join('; ');
    const lead = prof.leadCat ? (typeof categoryLabel === 'function' ? categoryLabel(prof.leadCat) : prof.leadCat) : '—';
    return `<b>Тип зоны:</b> ${prof.zoneType}<br>
        <b>Профиль по площади этажей:</b>${bars}
        ${prof.unknownShare > 0.005 ? `<span style="font-size:11px;color:#888">без данных о назначении: ${(prof.unknownShare * 100).toFixed(1)}% площади</span><br>` : ''}
        <b>Организаций 2ГИС:</b> ${prof.nOrgs}${topOrgs ? ` (${topOrgs})` : ''}<br>
        <b>Ведущая категория (приоритет):</b> ${lead}<br>`;
}

// Короткая подпись организации: «Иркутский национальный исследовательский технический университет» → «ИРНИТУ»
const ORG_ABBR = { 'Иркутский национальный исследовательский технический университет': 'ИРНИТУ',
    'Иркутский государственный университет': 'ИГУ', 'Иркутский государственный медицинский университет': 'ИГМУ',
    'Байкальский государственный университет': 'БГУ', 'Иркутский государственный аграрный университет им. А.А. Ежевского': 'ИрГАУ' };
function shortOrgName(n) {
    if (ORG_ABBR[n]) return ORG_ABBR[n];
    return n.length > 30 ? n.slice(0, 28) + '…' : n;
}

// Подпись центра притяжения: аббревиатура вуза, «Торговый центр (N орг.)», «Бизнес-центр (N орг.)»
// или название главной организации
function anchorLabel(a) {
    if (!a.name) return 'здание без данных 2ГИС';
    if (ORG_ABBR[a.name]) return ORG_ABBR[a.name];
    if (a.nOrgs >= 20) {
        let trade = 0, total = 0;
        for (const [code, area] of Object.entries(parsePairs(a.mix))) {
            if (code === 'SQ1' || code === 'NA') continue;
            total += area;
            if (window.categoryInfo?.[code]?.function === 'Торговля и услуги') trade += area;
        }
        return (total && trade / total >= 0.5 ? 'Торговый центр' : 'Бизнес-центр') + ` (${a.nOrgs} орг.)`;
    }
    const nm = shortOrgName(a.name);
    return a.nOrgs >= 10 ? `${nm} и ещё ${a.nOrgs - 1} орг.` : nm;
}
