const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness() {
    const listeners = {};
    let now = 1000, elapsedFrame, observer;
    const element = () => ({
        style: {}, hidden: false, disabled: false, after() {},
        setAttribute() {},
        append(a, b) { this.firstElementChild = a; this.lastElementChild = b; }
    });
    const button = element(), panel = element();
    panel.append(element(), element());
    const errors = [];
    const ctx = {
        window: {}, performance: { now: () => now },
        console: { info() {}, warn() {}, error(e) { errors.push(e); } },
        document: {
            addEventListener(name, fn) { listeners[name] = fn; },
            createElement: element,
            getElementById(id) { return { performClusteringBtn: button, zoningProgress: panel }[id] ?? null; }
        },
        setTimeout(fn, ms) { now += ms; fn(); },
        requestAnimationFrame(fn) { elapsedFrame = fn; },
        showStatus(text) { errors.push(text); },
        PerformanceObserver: class {
            static supportedEntryTypes = ['longtask'];
            constructor(fn) { observer = fn; }
            observe() {}
        }
    };
    vm.createContext(ctx);
    for (const path of ['js/zoning-debug.js', 'js/clustering/clustering.js'])
        vm.runInContext(fs.readFileSync(path, 'utf8'), ctx, { filename: path });
    return { ctx, button, panel, listeners, errors, advance: ms => { now += ms; },
        frame: () => elapsedFrame(), entries: () => ctx.window.zoningDiagnostics.dump(),
        observe: entries => observer({ getEntries: () => entries }) };
}

test('регистрация диагностики', () => {
    const h = harness();
    assert.equal(h.entries()[0].event, 'Диагностика включена');
});
test('клик по карте регистрируется даже до обработчика карты', () => {
    const h = harness();
    h.listeners.click({ target: { closest: s => s === '#map' ? {} : null }, timeStamp: 980 });
    assert.equal(h.entries().at(-1).target, 'Карта');
    assert.equal(h.entries().at(-1).queuedMs, 20);
});
test('клик по кнопке сохраняет её ID', () => {
    const h = harness();
    h.listeners.click({ target: { closest: s => s === 'button[id]' ? { id: 'clearClusteringBtn' } : null } });
    assert.equal(h.entries().at(-1).target, 'clearClusteringBtn');
});
test('задержка кадра регистрируется после клика', () => {
    const h = harness();
    h.listeners.click({ target: { closest: s => s === '#map' ? {} : null } });
    h.advance(140);
    h.frame();
    assert.equal(h.entries().at(-1).ms, 140);
});
test('долгие задачи записываются с длительностью', () => {
    const h = harness();
    h.observe([{ duration: 60, startTime: 10 }, { duration: 120, startTime: 70 }]);
    assert.equal(h.entries().length, 2);
    assert.equal(h.entries().at(-1).ms, 120);
});
test('журнал ограничен 200 событиями', () => {
    const h = harness(), d = h.ctx.window.zoningDiagnostics;
    for (let i=0;i<220;i++) d.record('test', {i});
    assert.equal(d.dump().length, 200);
    assert.equal(d.dump()[0].i, 20);
});
test('копия журнала и очистка независимы', () => {
    const h = harness(), d = h.ctx.window.zoningDiagnostics;
    const copy = d.dump();
    copy[0].event = 'altered';
    assert.notEqual(d.dump()[0].event, copy[0].event);
    d.clear();
    assert.equal(d.dump().length, 0);
});
test('этапы, число районов и разблокировка после успеха', async () => {
    const h = harness();
    h.ctx.window.currentCentroids = [{}, {}];
    h.ctx.calculateZoning = async (id, stage) => {
        assert(h.button.disabled);
        assert(await stage('Обработка барьеров…'));
        assert(await stage('Отрисовка районов…'));
        return true;
    };
    assert(await h.ctx.performClustering());
    assert(!h.button.disabled && h.panel.lastElementChild.hidden);
    assert.equal(h.entries().filter(x => x.event === 'Этап начат').length, 2);
    assert.equal(h.entries().at(-1).districts, 2);
});
test('кнопка возвращается после исключения', async () => {
    const h = harness();
    h.ctx.calculateZoning = async () => { throw Error('test'); };
    assert.equal(await h.ctx.performClustering(), false);
    assert(!h.button.disabled);
    assert.equal(h.entries().at(-1).event, 'Не завершён');
    assert.equal(h.errors.length, 2);
});
test('очистка инвалидирует незавершённый этап', async () => {
    const h = harness();
    h.ctx.calculateZoning = async (id, stage) => {
        h.ctx.window.clusterRunId++;
        return await stage('Отрисовка районов…');
    };
    assert.equal(await h.ctx.performClustering(), false);
    assert.equal(h.entries().at(-1).event, 'Отменён');
    assert(!h.button.disabled);
});
test('старый прогон не разблокирует кнопку нового', async () => {
    const h = harness();
    const resolvers = [];
    h.ctx.calculateZoning = () => new Promise(resolve => resolvers.push(resolve));
    const a = h.ctx.performClustering();
    const b = h.ctx.performClustering();
    resolvers[0](true);
    await a;
    assert(h.button.disabled);
    resolvers[1](true);
    await b;
    assert(!h.button.disabled);
});
test('тайлы принимают 134564 точки и освобождают ссылку при очистке', () => {
    let calls = 0;
    const canvas = {style:{},getContext(){return {
        scale(){},beginPath(){},arc(){},fill(){},stroke(){},drawImage(){calls++}
    }}};
    const map = {on(){},project(){return {x:100,y:100}},getZoomScale(){return 1},getPane(){return null}};
    const ctx = {map, window:{}, L:{gridLayer(){return {addTo(){return this;}}}},
        document:{createElement(){return {...canvas}}}};
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync('js/layers-manager.js','utf8'), ctx);
    const features = Array.from({length:134564}, (_,i) => ({
        geometry:{coordinates:[104,52]}, properties:{cluster_id:i%364,population:0}
    }));
    const colors = new Map(Array.from({length:364}, (_,i)=>[i,'#123456']));
    const layer = ctx.drawDistrictPointTiles(features, colors);
    layer.createTile({x:0,y:0,z:13});
    assert.equal(calls,134564);
    ctx.discardDistrictPointTiles();
    assert.equal(vm.runInContext('layers[districtPointsKey]',ctx),undefined);
});
