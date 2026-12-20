"""Run from the project root: python check_barriers.py (requires Node.js)."""
import asyncio
import json
import subprocess

import geopandas as gpd
from fastapi.responses import JSONResponse
from shapely.geometry import box, mapping

# Run the production endpoint without starting the web server.
from app import barrier_faces

area = box(104.235, 52.265, 104.32, 52.31)
points = gpd.read_parquet('data/здания_центроиды.parquet', columns=['geometry', 'weight_area'])
points = points.loc[points.geometry.intersects(area)]
coords = [[float(p.x), float(p.y)] for p in points.geometry]
water = gpd.read_file('data/воды.gpkg').to_crs(4326)
water = water.loc[water.geometry.intersects(area.buffer(.003))]
features = [
    dict(type='Feature', geometry=mapping(g), properties={'layer':'water_bodies'})
    for g in water.geometry
]
def split(feats):
    response = asyncio.run(barrier_faces(dict(
        area=mapping(area), barriers={'features': feats}, points=coords, buffer_m=5,
    )))
    if isinstance(response, JSONResponse):
        raise RuntimeError(response.body.decode())
    assert len(response['assign']) == len(coords)
    return response

script = """
const fs = require('fs'), vm = require('vm');
const context = {console:{log(){}}};
vm.createContext(context);
for (const name of ['clustering-data','clustering-kmeans']) {
    vm.runInContext(fs.readFileSync('js/clustering/' + name + '.js','utf8'),context);
}
const d = JSON.parse(fs.readFileSync(0,'utf8'));
(async () => {
    const groups = context.groupPointsByFaces(d.points, {assign:d.assign});
    console.log(JSON.stringify(await context.kMeansWithBarriers(d.points,d.k,groups)));
})();
"""
baseline, blocked = split([]), split(features)
assert blocked['stats']['nonempty_faces'] > 1, blocked['stats']
buildings = [dict(idx=i,lng=x,lat=y,weight=float(w) if w>0 else 1)
             for i,((x,y),w) in enumerate(zip(coords,points.weight_area))]
for k in (3, 5, 10):
    for name,r in [('без барьеров',baseline),('с водой',blocked)]:
        cmd = subprocess.run(['node','-e',script],text=True,check=True,capture_output=True,
                             input=json.dumps(dict(points=buildings,assign=r['assign'],k=k)))
        labels=json.loads(cmd.stdout)
        faces={}
        for label,face in zip(labels,blocked['assign']):
            faces.setdefault(label,set()).add(face)
        mixed=sum(len(ids)>1 for ids in faces.values())
        print(f'K={k} | {name} | районов {len(faces)} | с точками по разные стороны водных границ {mixed}')
        if r is blocked:
            assert mixed == 0
print(f'Зданий {len(coords)}')
