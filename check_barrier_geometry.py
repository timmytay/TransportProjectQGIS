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
from app import generate_cluster_polygons, _load_road_graph, GRAPH_FILE
from shapely.geometry import shape, Point
from shapely.ops import unary_union
from scipy.sparse.csgraph import dijkstra
import numpy as np

wet = unary_union(water.geometry.tolist())
wet_m = gpd.GeoSeries([wet],crs=4326).to_crs(32648).iloc[0]

def measure(r):
    cmd = subprocess.run(['node','-e',script],text=True,check=True,capture_output=True,
                         input=json.dumps(dict(points=buildings,assign=r['assign'],k=10)))
    labels=json.loads(cmd.stdout)
    feats=[dict(type='Feature',geometry=dict(type='Point',coordinates=xy),
                properties=dict(cluster_id=l,face_id=f)) for xy,l,f in zip(coords,labels,r['assign'])]
    response=asyncio.run(generate_cluster_polygons(dict(clustered_features=feats,faces=r['faces'] if r is blocked else None)))
    assert response.status_code==200, response.body
    items=json.loads(response.body)['features']
    geoms=gpd.GeoSeries([shape(f['geometry']) for f in items],crs=4326).to_crs(32648)
    overlaps=geoms.intersection(wet_m).length
    print('Polygons, river line > 1 m, sum m, max area-field error %:',
          len(items),int((overlaps>1).sum()),round(overlaps.sum(),2),
          round(max(abs(f['properties']['area_sqkm']*1e6-a)/a*100 for f,a in zip(items,geoms.area)),2))
measure(baseline)
measure(blocked)

roads=gpd.read_file(GRAPH_FILE).to_crs(4326).explode(index_parts=False)
roads=roads.loc[roads.geometry.intersects(area) & (roads.geom_type=='LineString')].to_crs(32648)
angara=gpd.GeoSeries(water.loc[water['name']=='Ангара','geometry'],crs=4326).to_crs(32648).union_all()
crossings=roads[roads.geometry.crosses(angara)]
nodes,adj,tree,main=_load_road_graph()
for _, row in crossings.iterrows():
    line=row.geometry
    dist,i=tree.query([line.coords[0],line.coords[-1]])
    u,v=main[i]
    if max(dist)>4:continue
    crossing=line.intersection(angara)
    ll=gpd.GeoSeries([crossing],crs=32648).to_crs(4326).iloc[0].centroid
    if not area.covers(ll):continue
    print(f'{ll.x:.6f}, {ll.y:.6f} | {row["name"]} | edge {max(adj[u,v],adj[v,u]):.0f} m | route {dijkstra(adj,directed=False,indices=u)[v]:.0f} m')
