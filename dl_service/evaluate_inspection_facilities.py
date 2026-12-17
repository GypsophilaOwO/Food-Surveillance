"""在现有 test 分区上分业态复评巡检分类器，不重训，不修改权重、输入、缓存或原始基准。"""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import confusion_matrix, f1_score
from sklearn.model_selection import StratifiedShuffleSplit
import torch

from dl_models import MultimodalFTTransformer, SimpleFoodTokenizer
from semantic_encoder import _compute_corpus_signature, training_signature, get_semantic_encoder

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / 'artifacts/inspection_multimodal_ft.pt'
DATA = ROOT / 'data/inspection_unified_clean.csv'


def metrics(group):
    actual = group.risk_level.to_numpy()
    predicted = group.predicted.to_numpy()
    critical = int((actual == 3).sum())
    identified = int(((actual == 3) & (predicted == 3)).sum())
    return dict(samples=len(group), sites=int(group.entity_id.nunique()),
                accuracy=round(float((actual == predicted).mean()), 4),
                macroF1=round(float(f1_score(actual, predicted, labels=[0, 1, 2, 3],
                                            average='macro', zero_division=0)), 4),
                highestClass=critical, identified=identified,
                highestRecall=round(identified/critical, 4) if critical else None)


def evaluate():
    ck = torch.load(MODEL, map_location='cpu', weights_only=True)
    repaired = ck.get("data_contract") == "grouped-v231"
    df = pd.read_csv(DATA)
    if repaired:
        from train_inspection_model import training_frame
        from data_quality import grouped
        df = training_frame(df)
    else:
        # Reconstruct the historical inputs only for the historical checkpoint.
        df['violation_text'] = df.violation_text.fillna('No violations recorded during routine inspection.')
    train = df[df.split == 'train']
    val = df[df.split == 'val']
    test = df[df.split == 'test'].copy()
    if set(test.entity_id) & set(df[df.split != 'test'].entity_id):
        raise ValueError('同一主体跨越测试集与其他分区，请先核实数据划分')
    # 复用 train_inspection_model.run 的验证/校准分区顺序，校验缓存后再截取末尾的测试段。
    if repaired:
        va, cal = grouped(val, .5)
        texts = pd.concat([train, va, cal, test]).violation_text.tolist()
        signature = training_signature(texts, get_semantic_encoder())
    else:
        a,b = next(StratifiedShuffleSplit(n_splits=1,test_size=.5,random_state=42).split(val,val.risk_level))
        texts = pd.concat([train, val.iloc[a], val.iloc[b], test]).violation_text.tolist()
        signature = _compute_corpus_signature(texts,96)
    with np.load(ROOT/'artifacts/emb_inspection.npz') as cache:
        if signature != cache['signature'].item():
            raise ValueError('语义缓存与数据顺序不一致')
        vectors = cache['embeddings']
    device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    if vectors.shape != (len(df), ck['semantic_dim']):
        raise ValueError('语义缓存维度不匹配')
    sem = torch.as_tensor(vectors[-len(test):],dtype=torch.float32)
    tok = SimpleFoodTokenizer.from_dict(ck['tokenizer'])
    ids = tok.batch_encode(test.violation_text.tolist())
    enc = ck['cat_encoders']
    cat = torch.tensor(np.stack([
        pd.Categorical(test[c].astype(str),categories=enc[c]).codes for c in ck['cat_cols']
    ],axis=1),dtype=torch.long)
    if (cat < 0).any():
        raise ValueError('发现模型不支持的分类')
    num = torch.as_tensor((test[ck['num_cols']].values-ck['scaler_mean'])/ck['scaler_scale'],dtype=torch.float32)
    model = MultimodalFTTransformer(
        num_features=num.shape[1],cat_cardinalities=[len(enc[c]) for c in ck['cat_cols']],
        vocab_size=len(tok.vocab),d_model=128,n_heads=4,n_tab_layers=3,max_len=tok.max_len,
        num_classes=4,num_aux_classes=0,num_multilabels=0,has_critical_head=True,
        decoupled_heads=False,semantic_dim=ck['semantic_dim'],dropout=0.0)
    model.load_state_dict(ck['model_state'])
    model.to(device).eval()
    labels = []
    with torch.inference_mode():
        for start in range(0,len(test),128):
            batch = slice(start,start+128)
            out = model(num[batch].to(device),cat[batch].to(device),ids[batch].to(device),
                        sem_emb=sem[batch].to(device))
            labels.extend(out['risk_logits'].argmax(-1).cpu().tolist())
    test['predicted'] = labels
    cm = confusion_matrix(test.risk_level,test.predicted,labels=[0,1,2,3]).tolist()
    reference = json.loads((ROOT/'artifacts/inspection_metrics.json').read_text(encoding='utf8'))
    return dict(modelSha256=hashlib.sha256(MODEL.read_bytes()).hexdigest(),
                dataSha256=hashlib.sha256(DATA.read_bytes()).hexdigest(),
                confusionMatrix=cm, matchesReference=cm==reference['flagship_model']['confusion_matrix'],
                overall=metrics(test),
                facilities={str(key):metrics(group) for key,group in test.groupby('facility_category')},
                cities={str(key):metrics(group) for key,group in test.groupby('city')})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=Path)
    args = parser.parse_args()
    report = json.dumps(evaluate(),ensure_ascii=False,indent=2)
    if args.output:
        args.output.write_text(report+'\n',encoding='utf8')
    print(report)
