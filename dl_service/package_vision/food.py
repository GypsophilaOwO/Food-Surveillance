import math
import re

import numpy as np
import torch
import torch.nn.functional as F

from .assets import CL

lex = [
    r"饮料|飲料|饮品|飲品|酸[牛]?奶|牛奶|鮮乳|鲜乳|鲜奶|鮮奶|牛乳|乳饮|酸乳|豆奶|調味乳|调制乳|豆乳|豆浆|豆漿|奶粉|奶茶|牛奶飲|椰奶|燕麦奶|乳酸菌饮|发酵乳|奶昔|濃縮汁|果汁|[橙梨柠檬茄萄莓瓜桃苹茶柚蔗莓果椰米]汁|椰子水|凉茶|涼茶|[红紅乌烏绿綠白花叶菊冰奶檬果普]茶|咖啡|拿铁|气泡水|礦泉水|饮用水|矿泉水|可乐|可樂|汽水|苏打水|電解質水|电解质水|酸奶|優酪乳|yog[hu]+rt|drink|beverage|soymilk|freshmilk|milktea|juice|coffee|soda|cola|sparklingwater",
    r"饼干|餅乾|脆饼|[薯芋虾]片|洋芋|薯条|瓜子|腰果|坚果|堅果|开心果|杏仁[片小]|花生[米仁]|果干|果乾|果條|水果条|果冻|[梨花桃]酥|蛋糕|千层|布丁|雪糕|冰[淇激]淋(?!粉)|冰棒|大福|糖果|[软硬乳奶凝棒]糖|巧克力|巧克力棒|巧克力脆|威化|餅干|曲奇|[谷蛋果能白]棒|麦丽素|仙贝|[牛猪鸡]肉干|肉脯|素[牛肉]排|辣条|调味面制品|零食|[馍脆]片|锅巴|[果肉米]脆|雪饼|干脆面|脆面|膨化|[香脆]豆干|藕片|海苔|杏仁小|薯片|开心果|凍乾|凤梨酥|鳳梨酥|麻花|葡萄干|果脯|蜜饯|棉花糖|棉花糖|奶酪棒|cookie|snack|candy|biscuits?|chips|proteinbar|chocolate|cracker|icecream(?!powder)|brownie|dried|gumm[yie]",
    r"面包|麵包|吐司|卷饼|馒头|包子|[米汤骨刀拌拉切炒热干肉方肉脂味汁食丝汤意凉麦鲜鸡蛋酱虾面豚]面|[肉拌拉湯]麵|面条|面饼|方便面|意大利面|米线|米粉|粉丝|粉条|[汤方便泡]麵|大米|饭团|糙米|[炒焗鸡拌肉]饭|谷物|穀物|麦片|麥片|燕麦粥|麦皮|麥皮|[全大玉]麦粉|豆粉|燕麦片|玉米片|馄饨|[手抓烧]饼|水饺|锅贴|云吞|饺子|煎饺|三明治|粉面|火锅粉|酸辣粉|米粥|代餐粉|bread|noodle|granola|oatmeal|pasta|cereal|muesli|dumpling",
    r"酱油|醬油|蚝油|蠔油|生抽|老抽|[酿米陈白香]醋|調味料|调味料|[调調]味品|[辣豆椒肉菇拉茄沙瓜蒜腐黄鲜油芝麻果面拌酪葱茶虾米仁]酱|[味辣茄茶沙果]醬|调味汁|调和油|食用油|橄榄油|葵花[籽子]油|椒油|花生油|玉米油|菜籽油|大豆油|芝麻油|火锅底料|火鍋底料|汤底|沙司|食用盐|食盐|腐乳|鸡精|蜂蜜|底料|seasoning|sauce|vinegar|ketchup|mayonnaise|paste|oliveoil",
    r"鸡胸|雞胸|鸡肉卷|火腿|香肠|肉肠|腊肠|牛排|肉片|拉丝牛肉|牛肉丸|鸭肫|鸡翅|罐头|罐頭|[白黑]芝麻|莲藕|萝卜干|榨菜|咸菜|泡菜|雪菜|紫菜|低脂鸡肉|[魚鱼]罐|马蹄粉|豆皮|干菜|西红柿丁|烘焙|抹茶粉|冰淇淋粉|酵母|淀粉|奶酪片|牛油|火腿片|sausage|chickenbreast|hamslices?|tuna|yeast|baking|sesame",
]
rx = [re.compile(q, re.I) for q in lex]
extra = [
    r"(?:飲料|饮料|飲品|饮品|风味酸乳|酸奶|固体饮料|牛奶|果汁|奶茶|奶粉|乳饮品|豆奶|茶饮|紅茶|绿茶|红茶|汽水)$",
    r"(?:饼干|餅乾|薯片|蛋白棒|薄脆|糖果|巧克力棒|调味面制品|素牛排|冰棒|雪糕|酥饼|鸡蛋糕|蛋糕|奶糖|果干|果乾|果條|软糖)$",
    r"(?:面包|麵包|麦片|麥片|方便面|豚骨面|牛肉面|面条|挂面|拌面|米粉|三明治|粉丝|馄饨|饺子|粉条)$",
    r"(?:酱油|醬油|调味汁|調味料|调味料|底料|蘸料|椒油|食用油|葵花籽油|榨油|沙拉酱|生抽|陈醋|辣酱)$",
    r"(?:火腿片|香肠|肉肠|鸡胸|鸡胸肉|鸡肉卷|榨菜|冰淇淋粉|抹茶粉|罐头)$",
]


def words(rows):
    q = np.zeros(5, dtype="float32")
    for p, s, c in rows:
        if (
            len(s) > 50
            or c < 0.57
            or re.search(
                "配料|料表|生产|地址|储存|日期|过敏|电话|營養|营养|热量|原料|加工|[生产]商|生产线|食用方法",
                s,
            )
        ):
            continue
        weight = min(1.0, c * 1.13) * min(1.0, math.sqrt(14 / len(s)))
        for j, r in enumerate(rx):
            if r.search(s):
                w = weight * (1.0 if re.search(extra[j], s) else 0.78)
                q[j] = max(q[j], w)
    if (q >= 0.95).any():
        q[q < 0.93] *= 0.37
    return q


def project(x):
    return torch.cat([F.normalize(t, dim=-1) for t in x.chunk(2, -1)], -1) / math.sqrt(
        2
    )


def decode(m, x, txt=None):
    # x [nviews,b,768]. txt [b,5] independent semantic cues.
    z = F.normalize(project(x) - m["mean"], dim=-1) * 10
    score = (z @ m["w"].T + m["b"]).mean(0)
    if txt is not None:
        score = score + m["alpha"] * txt
    return torch.softmax(score / m["temp"], dim=1)


other = [
    r"優格|优格|酸酪乳|發酵乳|甜牛乳|杏仁飲|豆漿|豆奶|花生奶|奶粉|冲调饮品|汽水|植物饮|特濃奶|[茶果乳]飲|綠茶|绿茶粉|[乌烏][龙龍]|果蔬|鲜榨|甘蔗汁|檸檬茶|[冰白]咖啡|拿鐵|咖啡|椰青|乌龙|果味水|山泉水|乳酸菌|甘酒|鮮奶|milkbeverage|coff[e3]e|yogurt|drinkingwater|teadrink|blacktea|coconutwater",
    r"小蛋[餅饼]|[酥曲]饼|[蛋酥]卷|小饼干|蛋捲|蛋捲|蛋挞|牛轧|肉[乾干]|肉松饼|果凍|茶冻|寒天冻|巧克力|巧克力糖|牛乳糖|夹心|老婆饼|棒冰|冰淇淋|果仁糕|草莓糖|酥餅|月饼|月餅|口香糖|蜜饯|酥皮糕|姜糖|花生糖|豆干零食|麻辣小吃|[芋虾]条|锅巴|辣条|鱿鱼丝|爆米花|紫菜脆|鱼皮花生|冰棍|冷冻甜点|凤梨酥|鳳梨酥|chocolate|cookies?|pudding|biscuit|shortbread|chewinggum|tortillachips|frozendessert|eggrolls?|popsicle|wafers?|jelly|crackers?",
    r"馒[头頭]|饅頭|红薯面|挂面|麻辣面|手擀面|碗面|刀削[面麵]|乌冬|烏冬|出前|杯面|汤面|香菇面|[黄包菇肉菜]包|饺子|粽子|饅头|饭团|飯糰|通心粉|方便米粉|即食麵|方便麵|速食面|宽粉|[米肉鸡鱼八宝菜]粥|麦片|燕麥|糯米饭|高粱米|黑米|翻炒饭|toast|spaghetti|macaroni|riceball|noodles?|mantou|rolledoats",
    r"调味|調味|[蒜椒花]油|黑糖$|白砂糖$|花生[醬酱]|花生醤|果醬|桔酱|调味汁|味精|炒手|麻油$|食油|芝麻醬|芝麻酱|辣椒$|老干妈|辣椒油|橄欖油|花椒油|油辣椒|[豆鱼]豉|沙茶醬|蘸水|沙拉汁|酱料|酱汁|拌饭酱|低钠盐|[陳米]醋|米酒|peanutbutter|oliveoil|[a-z]*sauce|chilioil|seasoning|chillioil",
    r"小酥肉|即食鸡|鸡腿肉|鸭肉|牛筋丸|鱼丸|鱼豆腐|卤蛋|滷蛋|皮蛋|鹌鹑蛋|咸蛋|虾仁|冻肉|火腿肠|香腸|毛豆|原料粉|鹰嘴豆|五色豆|豌豆|[红黄黑]豆$|[红灰大]枣|奇亞籽|奇亚籽|蛋白沙拉|魔芋$|海蜇|鸡肉肠|雞肉|海带结|苔菜|[酸泡梅雪]菜|榨菜|松花蛋|meatball|chia(?:seeds?)?|mixedbeans|fishball|chickenbreast|canned",
]


def cues(rows):
    scores = words(rows)
    for box, t, c in rows:
        if (
            c < 0.61
            or len(t) > 29
            or re.search(
                "配料|成份|包装|地址|生产|原料|制造|食用方法|過敏|营养|标签|每份|原材料|许可证|配方|建议|厂商|[香口风]味剂|过敏|含有",
                t,
            )
        ):
            continue
        for j, p in enumerate(other):
            if re.search(p, t, re.I):
                z = 1.06 if len(t) < 13 or re.search(r"^[a-zA-Z]+$", t) else 0.91
                scores[j] = max(scores[j], z * min(1.0, c * 1.15))
    if scores.max() > 1:
        scores[scores < 0.92] *= 0.45
    return scores


CODES = list(CL["food"])
identity = [
    r"酸[奶乳]|优[酪格]|優[酪格]|飲[料品]|饮[料品]|鲜乳|鮮乳|牛奶|豆浆|豆漿|牛乳|燕[麦麥]奶|咖啡|[红黑绿白青烏乌奶萄果母麦麥花柚檬][茶綠绿]|奶[绿綠]|果汁|[蜂柠檸]蜜.{0,6}(?:檬|汁|水)|[椰泉泡苏打饮矿飲用礦]水|可樂|可乐|乳酸菌饮|[橙萄苹果]汁|yog[hu]+rt|(?<!oat)milk$|lemon(?:ade|drink)|water$|[a-z]tea$|coffee|beverage|fruitdrink|果露",
    r"ricecakes?|[蛋米绿豆松]糕|豆干|糖果|糯米糍|小食|曲奇|米果|鱼干|鱿鱼丝|饼乾|藕片|[软硬]糖|月[餅饼]|mooncakes?|[蛋雪糕卷米]糕|[饼餅]干|餅乾|薯[片条條]|牛肉[乾干]|肉脯|凤梨酥|鳳梨酥|[果布]冻|巧克力|牛轧糖|糖果|[软硬奶]糖|曲奇|威化|布丁|脆片|[雪冰][糕棒棍]|冰淇淋|爆米花|[果芒萄]干|果乾|海苔|辣条|魔芋[爽贡]|素牛排|坚果|堅果|花生米|即食.{0,3}栗|即食.{0,3}豆|瓜子|[a-z]?cookies?|biscuits?|potatochips|crisps?|ricecrackers?|chocolates?|snacks?|candy|wafers?|icecream|jelly|cerealbar",
    r"速食[麵面]|方便[麵面]|[臊濃汤拌骨]面|意大利粉|河粉|泡麵|[水蒸]餃|水饺|云吞|雲吞|餛飩|[飯饭]团|[烧燒]卖|荞麦面|炒饭|拉麵|細麵|米線|[白红黑]米|[方吐]包|饅頭|wontons?|sandwich(?:es)?$|麵包|面包|麪包|餃子|[水煎蒸]饺|[水煎蒸]餃|谷物片|[燕麥麦]片|燕[麦麥]|大燕片|麥皮|麥片|麦片|米粉|米线|米線|河粉|大米|香米|[乌烏]冬|[油果拉切汤挂掛拌泡速冷碗方便食牛肉粉鸡蝦虾海鮮][麵面]|馄饨|三[明文][治治]|饭团|饅頭|土司|吐司|cereals?$|bread|noodles?|oat(?:meal|s)|[a-z]rice$|vermicelli|dumplings?|macaroni|spaghetti",
    r"沙拉[醬酱]|番茄[酱醬]|[豆椒]豉|辣[油椒]酱|[番蕃]茄沙司|[酱醬]料|豆腐乳|汤底|麻辣[汁粉]|醋$|cookingwine|saladdressing|ketchup|味精|醤油|酱油|醬油|[老生]抽|麻油|食[盐鹽]|食用油|[香菜橄葵籽生油]油|調味料|调味[汁料粉酱]|调和油|辣椒粉|[麻豆椒瓣生]醬|[麻豆椒瓣生]酱|[米陳陈香]醋|椒盐|咖喱粉|麻辣火锅底料|seasoning|soysauce|oyster[s]?sauce|peanutbutter|sesameoil|oliveoil|vinegar|monosodiumglutamate|ve-tsin",
    r"[肉烟]肠|午餐肉|蛋餅皮|[鯖鮪鮭]魚|吞拿[鱼魚]|[焗红]豆|焗.{0,2}豆|porksausage|bakedbeans|cheese$|火腿|新鮮肉|香腸|香肠|午餐肉|鱼片|魚片|鲷|鯛|虾仁|蝦仁|雞胸|鸡胸|牛[排肉]片|罐頭|罐头|豆腐|枝竹|腐竹|豆皮|粉圆|贡丸|[皮滷鹵卤温泉咸鹹]蛋|泡菜|榨菜|醬菜|烘焙原料|抹茶粉|木薯粉|魚丸|魚肉|鱼肉|tapiocapearls|tofu|tuna(?:fish)?(?:in|$)|chickenbreast|slicedham|sausage|tilapia|luncheonmeat|meatball",
]
patterns = [re.compile(s, re.I) for s in identity]


def evidence(rows):
    clean = []
    exact = np.zeros(5)
    for box, s, c in rows:
        if (
            len(s) > 36
            or c < 0.59
            or re.search(
                "含量|生产|电话|许可|食品添加剂|主要原料|成分[表:]|营养|營養|製造|过敏|過敏|配料|食用方法|包装|每份|保质|制造|地址|本品含|不含|無添加|无添加|[香口风風]味(?!品)|调味面制品|过量|低脂肪|高蛋白质|本产品",
                s,
            )
        ):
            continue
        if re.search(
            "酱汁|醬汁|拌酱|黑糖$|[添搭]加|配搭|加入|佐以|採用|采用|纯正|成分", s
        ) and not re.search("酱油|醬油|调味汁|調味汁", s):
            continue
        clean.append([box, s, c])
        poly = np.asarray(box)
        h = np.linalg.norm(poly[3] - poly[0])
        w = np.linalg.norm(poly[1] - poly[0])
        sz = np.sqrt(w * h)
        weight = (
            min(1.0, 0.75 + sz * 2.25)
            * min(1.0, c * 1.09)
            * min(1.0, (16 / len(s)) ** 0.6)
        )
        for j, pat in enumerate(patterns):
            if pat.search(s):
                if j == 4 and re.search(
                    "雲吞|云吞|豆腐乳|餛飩|[面麵]$|水饺|饼干|麵包|[肉魚]乾", s
                ):
                    continue
                if j == 0 and re.search(
                    "蛋糕|饼干|糖果|奶糖|牛乳糖|巧克力|餅乾|雪糕|牛奶糖|冰棒", s
                ):
                    continue
                if j == 4 and re.search("素牛排|鱼豆腐零食", s):
                    continue
                exact[j] = max(exact[j], weight)
    prior = cues(clean).astype(float)
    if exact[1] > 0.65 and any(
        re.search(
            "cake|饼干|餅乾|蜜饯|酥餅|[软糖]糖|曲奇|糕点|巧克力棒|奶糖|脆片|威化",
            s,
            re.I,
        )
        for _, s, c in clean
    ):
        exact[0] *= 0.14
        prior[0] *= 0.28
    if exact[2] > 0.6 and any(
        re.search("方便面|餛飩|雲吞|水饺|拉面|烏冬", s) for _, s, c in clean
    ):
        exact[4] *= 0.20
        prior[4] *= 0.34
    out = np.maximum(prior * 0.83, exact)
    if exact.max() > 0.78:
        out[exact < 0.55] *= 0.42
    return out


def logits(x, m):
    z = (
        F.normalize(
            project(torch.as_tensor(x, dtype=torch.float32)) - m["mean"], dim=-1
        )
        * 10
    )
    return (z @ m["w"].T + m["b"]).cpu().numpy().astype(float)


def combine(logits4, txt):
    mu = logits4.mean(0) * 0.87
    vals = np.stack([logits4[i].argmax(1) for i in range(4)])
    tx = np.sort(txt, axis=1)
    delta = tx[:, -1] - tx[:, -2]
    top = txt.argmax(1)
    # A weak claim or a flavour suffix cannot dominate a confident visual consensus.
    weight = (4.5 + 1.45 * delta) * np.where(
        (mu.argmax(1) != top) & (tx[:, -1] < 0.78), 0.60, 1.0
    )
    out = mu + txt * weight[:, None]
    label = out.argmax(1)
    idx = np.arange(len(out))
    margins = np.sort(out, axis=1)
    sortedvis = np.sort(mu, axis=1)
    z = (out - out.max(1, keepdims=True)) / 1.6
    prob = np.exp(z)
    prob /= prob.sum(1, keepdims=True)
    features = np.column_stack(
        [
            margins[:, -1] - margins[:, -2],
            prob.max(1),
            txt[idx, label],
            delta * (top == label),
            mu[idx, label] - mu.max(1),
            np.mean(vals == label, axis=0),
            np.std(logits4, 0)[idx, label],
            (mu.argmax(1) == label) & (top == label) & (tx[:, -1] > 0.7),
            sortedvis[:, -1] - sortedvis[:, -2],
        ]
    )
    return label, features


def confidence(m, u):
    v = ((u - m["center"]) / m["scale"]) @ np.array(m["coef"]) + m["intercept"]
    return 1 / (1 + np.exp(-v))


def infer(m, x, rows):
    y, z = combine(logits(x, m), np.stack([evidence(r) for r in rows]))
    scores = confidence(m["reliability"], z)
    return [
        dict(
            code=CODES[k],
            score=round(float(p), 5),
            review=bool(p < 0.78 or f[4] < -1.5 or (f[2] < 0.59 and f[5] < 0.75)),
            support=round(float(f[2]), 3),
            consensus=round(float(f[5]), 3),
        )
        for k, p, f in zip(y, scores, z)
    ]
