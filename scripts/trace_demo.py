"""python -m scripts.trace_demo 默认离线生成并核对。--apply-demo 仅写入空的 DEMO 账本。"""
import argparse
from collections import defaultdict, Counter
from datetime import date, timedelta
import os
from pathlib import Path
from random import Random

from dl_service.ingest_dual_domain_data import load_samples, require, literal, mysql, find_client

SCENES = ['RESTAURANT', 'COMMUNITY', 'DELIVERY', 'CAMPUS', 'CENTRAL', 'CATERING', 'CAMPUS', 'RETAIL']
SUPPLIERS = ['青禾农场', '溪桥鲜蔬', '新港水产', '山南粮油', '南岭果园', '旭晨乳业', '合兴调味',
             '秋谷粮仓', '源泉生鲜', '石桥豆坊', '百川商贸', '东林禽蛋', '五谷食品', '田园配送',
             '金湾冷链', '同丰批发', '南湖食品', '千禾集配', '向阳鲜供', '丰源农贸']
TABLES = ('supplier', 'material', 'lot', 'receipt', 'run', 'usage', 'event')


def plan(end=None):
    end = end or date.today() - timedelta(days=1)
    start = end - timedelta(days=41)
    data = load_samples()
    rng = Random(210)
    stalls = {int(x['source_id']): x['stall_name'] for x in data['stalls'] if x['data_domain'] == 'CN'}
    menu = defaultdict(list)
    recipes = defaultdict(list)
    names = {x['source_id']: x['name'] for x in data['ingredients']}
    dish = {x['source_id']: x for x in data['dishes'] if x['data_domain'] == 'CN'}
    for key, row in dish.items():
        menu[int(row['stall_id'])].append(key)
    for row in data['recipes']:
        if row['dish_id'] in dish:
            recipes[row['dish_id']].append(names[row['ingredient_id']])
    units = {x: ('枚' if x == '鸡蛋' else '克') for r in recipes.values() for x in r}
    lots, receipts, runs, uses = [], [], [], []
    consumed = Counter()
    tickets = {}
    # 每周每种原料一批，按需要分别验收入店，周内换菜、跨门店共用批号。
    for week in range(6):
        first = start + timedelta(days=week*7)
        for j, name in enumerate(sorted(units)):
            code = f'D21-{week+1}-{j+1:03}'
            lots.append((code, 1+(j+week)%20, name, code.replace('D21','PK'), 0))
            for site in stalls:
                if not any(name in recipes[d] for d in menu[site]):
                    continue
                ticket = f'{code}-S{site}'
                tickets[week,site,name] = ticket
                receipts.append((code, ticket, stalls[site], f'{first} 05:00:00', 1))
        for day in range(7):
            current = first + timedelta(days=day)
            for site, place in stalls.items():
                for slot in range(6):
                    d = menu[site][(day*6+slot+week) % len(menu[site])]
                    pot = f'D21-{len(runs)+1:04}'
                    h = [7, 10, 11, 12, 17, 18][slot]
                    meal = ['早餐','午餐','午餐','午餐','晚餐','晚餐'][slot]
                    missing = len(runs) % 37 == 0
                    runs.append((pot, place, dish[d]['dish_name'], SCENES[site-1], meal,
                                 f'{current} {h:02}:00:00', f'{current} {h+1:02}:00:00', int(not missing)))
                    for name in recipes[d][1 if missing else 0:]:
                        ticket = tickets[week,site,name]
                        n = rng.randint(8,30) if units[name]=='枚' else rng.randint(1,80)*10
                        uses.append((pot,ticket,n))
                        consumed[ticket] += n

    # 两批供货、同锅混批、同名菜跨餐次、预留缺失、重号、拒收和暂停。
    for k, suffix in enumerate(['A','B','C','D','E','F']):
        code = 'D21-EGG-'+suffix
        external = ['EG-1215-A','EG-1215-B','EG-1215-A','','EG-1215-E','EG-1215-F'][k]
        lots.append((code,12 if k!=2 else 16,'鸡蛋',external,int(suffix=='F')))
        receipts.append((code, code+'-S1', stalls[1], f'{end} 06:00:00',int(suffix!='E')))
    for index,(d,h,parts) in enumerate([('1',11,[('A',20)]),('688',12,[('A',5),('B',10)]),
                                       ('1',17,[('B',18)]),('688',18,[])]):
        pot = 'D21-EGG-'+str(index+1)
        runs.append((pot,stalls[1],dish[d]['dish_name'],SCENES[0],'午餐' if h<14 else '晚餐',
                     f'{end} {h}:00:00',f'{end} {h+1}:00:00',int(bool(parts))))
        for name in recipes[d]:
            pieces = [('D21-EGG-'+s+'-S1',n) for s,n in parts] if name=='鸡蛋' else [(tickets[5,1,name],120)]
            for ticket,n in pieces:
                uses.append((pot,ticket,n))
                consumed[ticket] += n
    incoming = []
    eggs = {t for (_,_,name),t in tickets.items() if name=='鸡蛋'}
    for code, ticket, place, time, accepted in receipts:
        reserve = 50 if 'EGG' in code else (15 if ticket in eggs else 500)
        returned = 5 if ticket=='D21-EGG-B-S1' else 0
        incoming.append((code,ticket,place,time,accepted,consumed[ticket]+reserve,returned))
    require(len({x[1] for x in incoming})==len(incoming) and len(consumed)<=len(incoming),'验收单关联错误')
    require(len(uses)==len({(x,y) for x,y,_ in uses}),'重复投料')
    return dict(supplier=[(i+1,'模拟 · '+s) for i,s in enumerate(SUPPLIERS)],
                material=sorted(units.items()),lot=lots,receipt=incoming,run=runs,usage=uses)


def sql_batch(data, *, align_to_import=False):
    sql = ["SET NAMES utf8mb4;", "SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION';",
           "CREATE TEMPORARY TABLE trace_guard (reason VARCHAR(120) PRIMARY KEY);"]
    schemas = {
        'supplier':'n INT,name VARCHAR(120)',
        'material':'name VARCHAR(100),unit VARCHAR(8)',
        'lot':'code VARCHAR(48),supplier INT,name VARCHAR(100),external_code VARCHAR(100),paused TINYINT',
        'receipt':'code VARCHAR(48),ticket VARCHAR(120),site VARCHAR(100),arrival DATETIME,accepted TINYINT,qty INT,returned INT',
        'run':'pot VARCHAR(32),site VARCHAR(100),dish VARCHAR(100),scene VARCHAR(24),meal VARCHAR(20),beg DATETIME,end_at DATETIME,complete TINYINT',
        'usage':'pot VARCHAR(32),ticket VARCHAR(120),qty INT',
    }
    for name, fields in schemas.items():
        sql.append(f'CREATE TEMPORARY TABLE sample_{name} ({fields}) DEFAULT CHARSET=utf8mb4;')
        rows = ['('+','.join(literal(v) if isinstance(v,str) else str(v) for v in row)+')' for row in data[name]]
        for offset in range(0,len(rows),500):
            sql.append(f'INSERT INTO sample_{name} VALUES '+','.join(rows[offset:offset+500])+';')
    if align_to_import:
        # Docker images may be built long before the first run. Shift temporary rows only.
        sql.extend([
            "SET @shift_days = (SELECT DATEDIFF(CURDATE(), MAX(beg)) - 1 FROM sample_run);",
            "UPDATE sample_run SET beg=TIMESTAMPADD(DAY,@shift_days,beg), end_at=TIMESTAMPADD(DAY,@shift_days,end_at);",
            "UPDATE sample_receipt SET arrival=TIMESTAMPADD(DAY,@shift_days,arrival);",
        ])
    sql.extend(["SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;", "START TRANSACTION;"])

    def guard(condition, label):
        sql.append(f"INSERT INTO trace_guard VALUES ('{label}');")
        sql.append(f"INSERT INTO trace_guard SELECT '{label}' WHERE NOT ({condition});")

    guard(' AND '.join(f"NOT EXISTS(SELECT 1 FROM trace_{t} WHERE source='DEMO')" for t in TABLES),
          'Demo ledger already populated')
    sql.append(Path(__file__).with_name('demo').joinpath('trace.sql.in').read_text(encoding='utf8'))
    for t,rows in data.items():
        guard(f"(SELECT COUNT(*) FROM trace_{t} WHERE source='DEMO')={len(rows)}", 'Reconcile '+t)
    guard(balance_sql()+' = 0','Stock mismatch')
    guard("""NOT EXISTS(SELECT 1 FROM trace_run s WHERE s.source='DEMO' AND s.complete=1 AND
         JSON_LENGTH(s.recipe)<>(SELECT COUNT(DISTINCT l.ingredient_id) FROM trace_usage u
          JOIN trace_receipt r ON r.id=u.receipt_id JOIN trace_lot l ON l.id=r.lot_id
          WHERE u.run_id=s.id))""",'Incomplete snapshot')
    sql.append("COMMIT;")
    return '\n'.join(sql)


def balance_sql():
    return """(SELECT COUNT(*) FROM trace_receipt r LEFT JOIN
       (SELECT receipt_id,SUM(quantity) used FROM trace_usage WHERE source='DEMO' GROUP BY receipt_id) u ON u.receipt_id=r.id
       LEFT JOIN (SELECT parent_id,SUM(quantity) sent FROM trace_receipt WHERE source='DEMO' GROUP BY parent_id) t ON t.parent_id=r.id
       WHERE r.source='DEMO' AND IF(r.accepted=1,r.quantity,0)<>r.available+r.returned+COALESCE(u.used,0)+COALESCE(t.sent,0))"""


def apply(query, data):
    def count_seeded():
        return query("SELECT COUNT(*) FROM trace_lot WHERE source='DEMO' AND code LIKE 'D21-%';")
    seeded = count_seeded() or count_seeded()
    if seeded == '0':
        query(sql_batch(data))
    else:
        require(seeded==str(len(data['lot'])), '未获取完整批次计数或已有同名模拟批次，请核对后再操作')
    require(query('SELECT '+balance_sql()+';')=='0', '模拟账本余量不符')
    return query("SELECT "+",".join(f"(SELECT COUNT(*) FROM trace_{t} WHERE source='DEMO')" for t in TABLES)+";")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply-demo',action='store_true')
    parser.add_argument('--mysql-bin',default=find_client())
    parser.add_argument('--database',default='food_surveillance_db')
    parser.add_argument('--port',type=int,default=3306)
    parser.add_argument('--user',default=os.getenv('SPRING_DATASOURCE_USERNAME','root'))
    args = parser.parse_args()
    sample = plan()
    print({k:len(v) for k,v in sample.items()})
    if args.apply_demo:
        cmd = [args.mysql_bin,'--batch','--skip-column-names','--skip-force','--skip-reconnect',
               '--default-character-set=utf8mb4','--host=127.0.0.1',f'--port={args.port}',
               f'--user={args.user}',f'--database={args.database}']
        print(TABLES,apply(lambda sql:mysql(cmd,sql),sample))
