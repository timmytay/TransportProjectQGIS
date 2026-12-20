"""Из корня проекта: python check_coefficients.py. Требуется duckdb."""
import csv, duckdb, math
from collections import Counter, defaultdict
from pathlib import Path
out=Path('coefficients')
out.mkdir(exist_ok=True)
db=duckdb.connect()
db.execute("SET enable_geoparquet_conversion=false")
db.execute("""create temp table x as select b.bld_id,b.cat_code c, "Функция" f,round(b.Z_daily_total/b.total_area_m2,7) k,b.Z_daily_total z,b.geometry geom,b.src, b.total_area_m2 area,g.generator_flag from read_parquet('data/здания_центроиды.parquet') b left join read_csv_auto('data/rubriki/ukrupnenie_kategorij.csv') r on b.cat_code=r."Ключ" join read_parquet('data/здания_генерация.parquet',file_row_number=true) g on b.bld_id=g.file_row_number+1 and b.total_area_m2=g.total_area_m2 where b.inhab=0 and b.workers=0 and b.Z_daily_total>0 and b.total_area_m2>0 and (b.cat_code is not null or (b.n_orgs=0 and g.factory_name is null))""")
rows=db.execute("select bld_id,c,k,z,geom,src,area from x order by bld_id").fetchall()
names=dict(db.execute("select distinct cat_code,cat_name from 'data/здания_центроиды.parquet' where cat_code is not null").fetchall())
known=defaultdict(Counter)
blocks=defaultdict(Counter)
unknown=defaultdict(list)
import struct
for i,c,k,z,wkb,s,a in rows:
    x,y=struct.unpack_from('<dd' if wkb[0] else '>dd', wkb,5)
    assert 95<x<115 and 45<y<60
    if c:
        known[k][c]+=1
        blocks[k,math.floor(x*50),math.floor(y*100)][c]+=1
    else: unknown[k].append((i,x,y,s,a,z))
def predict(h):
    if not h:return ['', '',0,0,'нет совпадения']
    code,v=h.most_common(1)[0]
    n=sum(h.values())
    if list(h.values()).count(v)>1:return ['','',n,round(100*v/n,2),'ничья']
    return [code,names[code],n,round(100*v/n,2),'кандидат' if n>=20 and v/n>=.9 and code!='SQ999' else 'проверить']
def save(name,head,lines):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f,delimiter=';')
        w.writerow(head)
        w.writerows(lines)
summary=[]; details=[]; validation=[]
for k,group in sorted(unknown.items(),key=lambda kv:-len(kv[1])):
    p=predict(known[k])
    summary.append([k,len(group),sum(r[-1]>5000 for r in group),*p])
    for r in group:details.append([*r,k,*p])
for (k,x,y),held in blocks.items():
    if k not in unknown:continue
    pred=predict(known[k]-held)
    for code,n in held.items():validation.append([k,x,y,code,n,pred[0],pred[-1],n if code==pred[0] else 0])
head=['Код гипотезы','Категория','Известных','Доля лидера %','Статус']
save('groups.csv',['K','Зданий','Свыше 5000',*head],summary)
save('buildings.csv',['bld_id','lon','lat','src','area_m2','Z_daily_total','K',*head],details)
save('validation.csv',['K','Ячейка X','Ячейка Y','Факт','Всего','Прогноз','Статус','Верно'],validation)
print('Known',sum(map(sum,(h.values() for h in known.values()))),'target',len(details),Counter(r[-1] for r in details),'large',Counter(r[-1] for r in details if r[5]>5000))
v=[r for r in validation if r[-2]=='кандидат']
print('validation correct/selected/all overlapping',sum(r[-1] for r in v),sum(r[4] for r in v),sum(r[4] for r in validation))
