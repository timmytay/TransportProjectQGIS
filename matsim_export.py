"""MATSim export from current zoning."""
from collections import Counter
import csv
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED

import geopandas as gpd
import numpy as np
from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field
from pyproj import Transformer
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from shapely.geometry import box

CRS = 32648
SEED = 42
router = APIRouter()


class Zone(BaseModel):
    id: int = Field(ge=0)
    lng: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)
    residents: float = Field(ge=0, allow_inf_nan=False)
    organizations: int = Field(ge=0)
    buildings: int = Field(gt=0)
    floor_area: float = Field(ge=0, allow_inf_nan=False)


class ScenarioRequest(BaseModel):
    zones: list[Zone] = Field(min_length=2)
    bounds: tuple[float,float,float,float]
    agents: int = Field(default=300, ge=1)


def road_network(root, area):
    raw = gpd.read_file(root/'data/граф.gpkg').to_crs(4326).explode(index_parts=False)
    subset = raw.loc[raw.geometry.intersects(area.buffer(.012)) & (raw.geom_type=='LineString')].to_crs(CRS)
    edges = {}
    for geometry in subset.geometry:
        a,b = (tuple(np.rint(np.asarray(c[:2])/5).astype(int)*5) for c in (geometry.coords[0],geometry.coords[-1]))
        if a==b:
            continue
        length=max(1.,geometry.length)
        for key in [(a,b),(b,a)]:
            edges[key]=min(edges.get(key,float('inf')),length)
    nodes=sorted({n for pair in edges for n in pair})
    ids={node:i for i,node in enumerate(nodes)}
    links=[(ids[a],ids[b],length) for (a,b),length in sorted(edges.items())]
    if not links:
        raise ValueError('В пределах выбранной территории нет дорожной сети.')
    a,b,w=map(np.asarray,zip(*links))
    graph=coo_matrix((w,(a.astype(int),b.astype(int))),shape=(len(nodes),len(nodes))).tocsr()
    _,components=connected_components(graph,directed=False)
    main=np.flatnonzero(components==np.bincount(components).argmax())
    keep=set(main)
    links=[(a,b,w) for a,b,w in links if a in keep and b in keep]
    return np.asarray(nodes),main,links,graph


def write_xml(path, root, dtd):
    ET.indent(root)
    with path.open('wb') as file:
        file.write(f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE {root.tag} SYSTEM "http://www.matsim.org/files/dtd/{dtd}">\n'.encode())
        file.write(ET.tostring(root, encoding='utf-8'))
        file.write(b'\n')


def config_xml(output):
    root=ET.Element('config')
    def module(name,params):
        el=ET.SubElement(root,'module',name=name)
        for key,value in params.items():ET.SubElement(el,'param',name=key,value=str(value))
        return el
    module('global',dict(randomSeed=SEED,coordinateSystem='EPSG:32648',numberOfThreads=1))
    module('controller',dict(firstIteration=0,lastIteration=0,outputDirectory='output'))
    module('network',dict(inputNetworkFile='network.xml'))
    module('plans',dict(inputPlansFile='population.xml'))
    module('qsim',dict(startTime='00:00:00',endTime='24:00:00',numberOfThreads=1))
    scoring=module('scoring',{})
    for activity,duration in [('home','12:00:00'),('work','08:00:00')]:
        param=ET.SubElement(scoring,'parameterset',type='activityParams')
        ET.SubElement(param,'param',name='activityType',value=activity)
        ET.SubElement(param,'param',name='typicalDuration',value=duration)
    write_xml(output/'config.xml',root,'config_v2.dtd')


def generate_scenario(root, output, zones, area, count):
    nodes,main,links,graph=road_network(root, area)
    output.mkdir(parents=True,exist_ok=True)
    network=ET.Element('network',name='Irkutsk pilot')
    pack=ET.SubElement(network,'nodes')
    for i in main:
        ET.SubElement(pack,'node',id=str(i),x=str(nodes[i,0]),y=str(nodes[i,1]))
    pack=ET.SubElement(network,'links',capperiod='01:00:00')
    outgoing={}
    for i,(a,b,length) in enumerate(links):
        ET.SubElement(pack,'link',dict(id=str(i), **{'from':str(a),'to':str(b)},
                      length=f'{length:.3f}',freespeed='11.11',capacity='900',permlanes='1',oneway='1',modes='car'))
        outgoing.setdefault(a,i)
    write_xml(output/'network.xml',network,'network_v2.dtd')

    t=cKDTree(nodes[main])
    groups=[]
    transformer = Transformer.from_crs(4326, CRS, always_xy=True)
    for zone in zones:
        x,y = transformer.transform(zone.lng, zone.lat)
        distance,i = t.query([x,y])
        groups.append((zone.id, int(main[i]), zone.residents, zone.organizations,
                       float(distance), zone.buildings))
    travel=dijkstra(graph,indices=[g[1] for g in groups])[:,[g[1] for g in groups]]
    residents=np.asarray([g[2] for g in groups])
    attractions=np.asarray([g[3] for g in groups])
    if not attractions.any():
        attractions = np.asarray([z.floor_area for z in zones])
    weights = residents[:,None]*attractions[None,:]*np.exp(-travel/5000)
    weights[travel==0]=0
    if not np.isfinite(weights).all() or weights.sum()<=0:
        raise ValueError('Не удалось получить поездки между районами. Проверьте население, притяжение и привязку к графу.')
    rng=np.random.default_rng(SEED)
    flat=rng.choice(weights.size,size=count,p=weights.ravel()/weights.sum())
    pairs=Counter(zip(*np.unravel_index(flat,weights.shape)))
    population=ET.Element('population',desc='Irkutsk synthetic commuter sample')
    for i,coord in enumerate(flat):
        origin,destination=np.unravel_index(coord,weights.shape)
        start,end=groups[origin][1],groups[destination][1]
        person=ET.SubElement(population,'person',id=str(i))
        plan=ET.SubElement(person,'plan',selected='yes')
        for index,(kind,node,end_time) in enumerate([('home',start,7*3600+int(rng.integers(0,5400))),
                                                    ('work',end,16*3600+int(rng.integers(0,5400))),
                                                    ('home',start,None)]):
            if index:ET.SubElement(plan,'leg',mode='car')
            x,y=nodes[node]
            props=dict(type=kind,x=str(x),y=str(y),link=str(outgoing[node]))
            if end_time is not None:
                props['end_time']=f'{end_time//3600:02}:{end_time%3600//60:02}:{end_time%60:02}'
            ET.SubElement(plan,'activity',props)
    write_xml(output/'population.xml',population,'population_v6.dtd')
    config_xml(output)
    with (output/'od.csv').open('w',newline='',encoding='utf-8-sig') as file:
        writer=csv.writer(file)
        writer.writerow(['origin_zone','destination_zone','distance_m','agents'])
        for (i,j),n in sorted(pairs.items()):
            writer.writerow([groups[i][0],groups[j][0],round(travel[i,j],1),n])
    with (output/'zones.csv').open('w',newline='',encoding='utf-8-sig') as file:
        writer=csv.writer(file)
        writer.writerow(['zone','network_node','residents','organizations','snap_distance_m','buildings'])
        writer.writerows(groups)
    return len(main), len(links)


@router.post('/export-matsim')
def export_matsim(payload: ScenarioRequest):
    west,south,east,north = payload.bounds
    zones = payload.zones
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        raise HTTPException(422, 'Некорректный охват территории.')
    if len({z.id for z in zones}) != len(zones):
        raise HTTPException(422, 'ID районов должны быть уникальны.')
    if any(not (west <= z.lng <= east and south <= z.lat <= north) for z in zones):
        raise HTTPException(422, 'Центр района находится за пределами охвата.')
    data = BytesIO()
    try:
        with TemporaryDirectory() as work:
            folder = Path(work)
            nodes, links = generate_scenario(Path(__file__).resolve().parent, folder, zones,
                                             box(west,south,east,north), payload.agents)
            guide = (
                f'Районов {len(zones)}, узлов {nodes}, направленных звеньев {links}, агентов {payload.agents}.\n'
                'Пробный сценарий для MATSim 2025.0 и Java 21.\n'
                'Запуск из папки с config.xml\n'
                'java -Xmx2g -cp "C:\\matsim-2025.0\\matsim-2025.0.jar" org.matsim.run.RunMatsim config.xml\n'
                'Релиз https://github.com/matsim-org/matsim-libs/releases/tag/2025.0\n'
                'Спрос синтетический. Каждому агенту назначены две поездки.\n'
                'Дороги смоделированы двусторонними, скорость 40 км/ч, поток 900 авт./ч на звено.\n'
                'Если организаций нет ни в одном районе, притяжение считается по площади этажей.\n'
            )
            with ZipFile(data,'w',ZIP_DEFLATED) as archive:
                for file in sorted(folder.iterdir()):
                    archive.write(file,file.name)
                archive.writestr('README.txt',guide)
    except ValueError as exc:
        raise HTTPException(422,str(exc)) from exc
    return Response(data.getvalue(), media_type='application/zip',
                    headers={'Content-Disposition':'attachment; filename="matsim_scenario.zip"'})
