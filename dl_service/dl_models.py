#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
前沿 PyTorch 多模态深度学习模型定义 (NeurIPS 2021 & SemEval-2025 规范升级版):
1. SimpleFoodTokenizer:
   - 双语混合分词：英文单词 + ConText 状态词元 (`neg_*` / `uncertain_*`) + 中文连续 2-gram/短词切分，
     避免新菜品/生僻中文配料直接退化为 `<unk>`。
2. MultimodalFTTransformer:
   - 依据 Gorishniy et al. (2021) NeurIPS Sec. 3.3 移除首层 LayerNorm、保留 FeatureTokenizer 独立偏置；
   - 依据 SemEval-2025 Task 9 Fig. 6 支持 `decoupled_heads=True` 多任务独立投影解耦（防辅助头梯度负迁移）
     及耦合模式对照消融 (`decoupled_heads=False`)；
   - 依据 Gorishniy et al. (2021) Appendix E.3 提供 `build_adamw_param_groups`（跳过 Tokenizer/Norm/Bias 的权重衰减）。
3. TabularTextResNet:
   - 严格实现 Gorishniy et al. (2021) Sec. 3.2 Eq. (2) 强基线:
     `ResNetBlock(x) = x + Dropout(Linear(Dropout(ReLU(Linear(BatchNorm(x))))))`
4. TabularTextMLP:
   - 标准 MLP + Mean-Pooled Embedding 基线对比模型。
"""

import math
import re
from collections import Counter
from typing import Dict, List, Optional, Tuple

import torch
import torch.nn as nn
import torch.nn.functional as F

SEGMENT_RE = re.compile(r"[a-z0-9]+(?:[_'-][a-z0-9]+)*|[\u4e00-\u9fff]+")


class SimpleFoodTokenizer:
    """中英双语 + ConText 否定前缀混合分词器（支持词表构建、序列化保存与词元还原）"""

    PAD_TOKEN = "<pad>"
    UNK_TOKEN = "<unk>"

    def __init__(self, max_vocab_size: int = 16000, min_freq: int = 3, max_len: int = 96):
        self.max_vocab_size = max_vocab_size
        self.min_freq = min_freq
        self.max_len = max_len
        self.vocab: Dict[str, int] = {self.PAD_TOKEN: 0, self.UNK_TOKEN: 1}
        self.inv_vocab: Dict[int, str] = {0: self.PAD_TOKEN, 1: self.UNK_TOKEN}

    @staticmethod
    def tokenize(text: str) -> List[str]:
        if not isinstance(text, str):
            return []
        tokens: List[str] = []
        for chunk in SEGMENT_RE.findall(text.lower()):
            if "\u4e00" <= chunk[0] <= "\u9fff":
                n = len(chunk)
                if n == 1:
                    tokens.append(chunk)
                else:
                    if 2 <= n <= 4:
                        tokens.append(chunk)
                    # 中文连续 2-gram 子词切片，保证未登录新菜名仍可有效表征与可解释归因
                    for i in range(n - 1):
                        tokens.append(chunk[i:i + 2])
            else:
                tokens.append(chunk)
        return tokens

    def fit(self, texts: List[str]) -> "SimpleFoodTokenizer":
        counter: Counter = Counter()
        for t in texts:
            counter.update(self.tokenize(t))
        most_common = [
            tok for tok, freq in counter.most_common(self.max_vocab_size - 2)
            if freq >= self.min_freq
        ]
        self.vocab = {self.PAD_TOKEN: 0, self.UNK_TOKEN: 1}
        for idx, tok in enumerate(most_common, start=2):
            self.vocab[tok] = idx
        self.inv_vocab = {idx: tok for tok, idx in self.vocab.items()}
        return self

    def encode(self, text: str) -> Tuple[List[int], List[str]]:
        tokens = self.tokenize(text)[: self.max_len]
        ids = [self.vocab.get(tok, 1) for tok in tokens]
        if len(ids) < self.max_len:
            pad_len = self.max_len - len(ids)
            ids.extend([0] * pad_len)
            tokens.extend([self.PAD_TOKEN] * pad_len)
        return ids, tokens

    def batch_encode(self, texts: List[str]) -> torch.Tensor:
        return torch.tensor([self.encode(t)[0] for t in texts], dtype=torch.long)

    def to_dict(self) -> dict:
        return {
            "max_vocab_size": self.max_vocab_size,
            "min_freq": self.min_freq,
            "max_len": self.max_len,
            "vocab": self.vocab,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "SimpleFoodTokenizer":
        obj = cls(
            max_vocab_size=data["max_vocab_size"],
            min_freq=data["min_freq"],
            max_len=data["max_len"],
        )
        obj.vocab = data["vocab"]
        obj.inv_vocab = {int(v): k for k, v in obj.vocab.items()}
        return obj


class FocalCrossEntropyLoss(nn.Module):
    """类别加权 + Label Smoothing Focal Loss（对齐 SemEval-2025 优胜方案）"""

    weight: Optional[torch.Tensor]

    def __init__(self, weight: Optional[torch.Tensor] = None, gamma: float = 1.5, label_smoothing: float = 0.05):
        super().__init__()
        self.register_buffer("weight", weight)
        self.gamma = gamma
        self.label_smoothing = label_smoothing

    def forward(self, logits: torch.Tensor, targets: torch.Tensor) -> torch.Tensor:
        ce = F.cross_entropy(
            logits,
            targets,
            weight=self.weight,
            reduction="none",
            label_smoothing=self.label_smoothing,
        )
        pt = torch.exp(-F.cross_entropy(logits, targets, reduction="none"))
        focal_factor = (1.0 - pt).clamp(min=1e-6) ** self.gamma
        return (focal_factor * ce).mean()


class GEGLU(nn.Module):
    def __init__(self, d_in: int, d_ff: int, dropout: float = 0.1):
        super().__init__()
        self.proj = nn.Linear(d_in, d_ff * 2)
        self.drop = nn.Dropout(dropout)
        self.out = nn.Linear(d_ff, d_in)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        a, b = self.proj(x).chunk(2, dim=-1)
        return self.out(self.drop(a * F.gelu(b)))


class FTTransformerBlock(nn.Module):
    """
    Pre-Norm Transformer Block:
    按 Gorishniy et al. (2021) Sec. 3.3 建议，首个 Transformer Block 跳过输入端 LayerNorm (`skip_first_norm=True`)。
    """

    def __init__(self, d_model: int, n_heads: int, d_ff: int, dropout: float = 0.15, skip_first_norm: bool = False):
        super().__init__()
        self.norm1 = nn.Identity() if skip_first_norm else nn.LayerNorm(d_model)
        self.attn = nn.MultiheadAttention(d_model, n_heads, dropout=dropout, batch_first=True)
        self.drop1 = nn.Dropout(dropout)
        self.norm2 = nn.LayerNorm(d_model)
        self.ffn = GEGLU(d_model, d_ff, dropout=dropout)
        self.drop2 = nn.Dropout(dropout)

    def forward(self, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        x_norm = self.norm1(x)
        attn_out, attn_weights = self.attn(
            x_norm, x_norm, x_norm, need_weights=True, average_attn_weights=True
        )
        x = x + self.drop1(attn_out)
        x = x + self.drop2(self.ffn(self.norm2(x)))
        return x, attn_weights


class FeatureTokenizer(nn.Module):
    """将结构化数值特征与类别特征映射为统一维度 Token 序列，并前置 [CLS] Token"""

    def __init__(self, num_features: int, cat_cardinalities: List[int], d_model: int):
        super().__init__()
        self.num_features = num_features
        self.num_weight = nn.Parameter(torch.empty(num_features, d_model))
        self.num_bias = nn.Parameter(torch.zeros(num_features, d_model))
        nn.init.kaiming_uniform_(self.num_weight, a=math.sqrt(5))

        self.cat_embeddings = nn.ModuleList([
            nn.Embedding(card, d_model) for card in cat_cardinalities
        ])
        self.cls_token = nn.Parameter(torch.zeros(1, 1, d_model))
        nn.init.normal_(self.cls_token, std=0.02)

    def forward(self, x_num: torch.Tensor, x_cat: Optional[torch.Tensor] = None) -> torch.Tensor:
        num_tokens = x_num.unsqueeze(-1) * self.num_weight.unsqueeze(0) + self.num_bias.unsqueeze(0)
        tokens = [self.cls_token.expand(x_num.size(0), -1, -1), num_tokens]
        if x_cat is not None and len(self.cat_embeddings) > 0:
            cat_toks = torch.stack(
                [emb(x_cat[:, i]) for i, emb in enumerate(self.cat_embeddings)], dim=1
            )
            tokens.append(cat_toks)
        return torch.cat(tokens, dim=1)


class AttentionTextEncoder(nn.Module):
    """文本模态编码器：词嵌入 + 多尺度卷积 + BiGRU + 多头自注意力 + 词元级注意力池化"""

    def __init__(self, vocab_size: int, d_model: int, n_heads: int = 4, max_len: int = 96, dropout: float = 0.2):
        super().__init__()
        self.embedding = nn.Embedding(vocab_size, d_model, padding_idx=0)
        self.pos_emb = nn.Embedding(max_len, d_model)
        self.emb_drop = nn.Dropout(dropout)

        self.conv_local = nn.Conv1d(d_model, d_model, kernel_size=3, padding=1)
        self.gru = nn.GRU(
            d_model, d_model // 2, num_layers=1, batch_first=True, bidirectional=True
        )
        self.norm1 = nn.LayerNorm(d_model)
        self.self_attn = nn.MultiheadAttention(d_model, n_heads, dropout=dropout, batch_first=True)
        self.norm2 = nn.LayerNorm(d_model)

        self.pool_proj = nn.Linear(d_model, d_model // 2)
        self.pool_v = nn.Linear(d_model // 2, 1, bias=False)

    def forward(self, input_ids: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        B, L = input_ids.shape
        pad_mask = input_ids == 0
        positions = torch.arange(L, device=input_ids.device).unsqueeze(0).expand(B, L)

        x = self.embedding(input_ids) + self.pos_emb(positions)
        x = self.emb_drop(x)

        conv_feat = F.gelu(self.conv_local(x.transpose(1, 2)).transpose(1, 2))
        gru_feat, _ = self.gru(x + 0.5 * conv_feat)
        h = self.norm1(x + gru_feat)

        all_padded = pad_mask.all(dim=1)
        safe_pad_mask = pad_mask.clone()
        if all_padded.any():
            safe_pad_mask[all_padded, 0] = False

        attn_out, _ = self.self_attn(h, h, h, key_padding_mask=safe_pad_mask, need_weights=False)
        h = self.norm2(h + attn_out)

        scores = self.pool_v(torch.tanh(self.pool_proj(h))).squeeze(-1)
        scores = scores.masked_fill(safe_pad_mask, -1e4)
        token_attn = F.softmax(scores, dim=-1)
        pooled = torch.bmm(token_attn.unsqueeze(1), h).squeeze(1)
        return h, pooled, token_attn, safe_pad_mask


class GatedResidualNetwork(nn.Module):
    """门控残差融合单元 (GRN)"""

    def __init__(self, d_in: int, d_hidden: int, d_out: int, dropout: float = 0.2):
        super().__init__()
        self.fc1 = nn.Linear(d_in, d_hidden)
        self.fc2 = nn.Linear(d_hidden, d_out)
        self.gate = nn.Linear(d_hidden, d_out)
        self.skip = nn.Linear(d_in, d_out) if d_in != d_out else nn.Identity()
        self.drop = nn.Dropout(dropout)
        self.norm = nn.LayerNorm(d_out)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = F.elu(self.fc1(x))
        h = self.drop(h)
        gated = torch.sigmoid(self.gate(h)) * self.fc2(h)
        return self.norm(self.skip(x) + gated)


class MultimodalFTTransformer(nn.Module):
    """
    双流跨模态交叉注意力多任务网络:
      FT-Transformer (Tabular) + BiGRU-SelfAttention (Text) + Bidirectional Cross-Attention + GRN
      支持 decoupled_heads=True (SemEval-2025 Fig. 6 启发，避免辅助任务梯度干扰主风险头校准)。
    """

    def __init__(
        self,
        num_features: int,
        cat_cardinalities: List[int],
        vocab_size: int,
        d_model: int = 128,
        n_heads: int = 4,
        n_tab_layers: int = 3,
        max_len: int = 96,
        num_classes: int = 4,
        num_aux_classes: int = 0,
        num_multilabels: int = 0,
        has_critical_head: bool = False,
        decoupled_heads: bool = True,
        semantic_dim: int = 0,
        dropout: float = 0.2,
    ):
        super().__init__()
        self.num_features = num_features
        self.num_cats = len(cat_cardinalities)
        self.decoupled_heads = decoupled_heads
        self.semantic_dim = semantic_dim

        self.tab_tokenizer = FeatureTokenizer(num_features, cat_cardinalities, d_model)
        if semantic_dim > 0:
            self.sem_proj = nn.Sequential(
                nn.Linear(semantic_dim, d_model),
                nn.LayerNorm(d_model),
                nn.Dropout(dropout),
            )
        else:
            self.sem_proj = None

        self.tab_layers = nn.ModuleList([
            FTTransformerBlock(
                d_model, n_heads, d_model * 2, dropout=dropout, skip_first_norm=(i == 0)
            )
            for i in range(n_tab_layers)
        ])
        self.tab_norm = nn.LayerNorm(d_model)

        self.text_encoder = AttentionTextEncoder(
            vocab_size=vocab_size, d_model=d_model, n_heads=n_heads, max_len=max_len, dropout=dropout
        )

        self.cross_tab_to_text = nn.MultiheadAttention(d_model, n_heads, dropout=dropout, batch_first=True)
        self.cross_text_to_tab = nn.MultiheadAttention(d_model, n_heads, dropout=dropout, batch_first=True)
        self.cross_norm1 = nn.LayerNorm(d_model)
        self.cross_norm2 = nn.LayerNorm(d_model)

        fusion_in_dim = d_model * (5 if semantic_dim > 0 else 4)
        self.fusion_grn = GatedResidualNetwork(fusion_in_dim, d_model * 2, d_model, dropout=dropout)

        # 如果启用多任务解耦，NOVA 与 Allergen 使用源自跨模态基础拼合状态的专属 GRN，防止拉偏主风险梯度
        if decoupled_heads and (num_aux_classes > 0 or num_multilabels > 0):
            self.aux_fusion_grn = GatedResidualNetwork(fusion_in_dim, d_model * 2, d_model, dropout=dropout)
        else:
            self.aux_fusion_grn = None

        self.risk_head = nn.Sequential(
            nn.Linear(d_model, d_model // 2),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_model // 2, num_classes),
        )
        self.score_head = nn.Sequential(
            nn.Linear(d_model, d_model // 2),
            nn.GELU(),
            nn.Linear(d_model // 2, 1),
        )
        self.aux_head = nn.Linear(d_model, num_aux_classes) if num_aux_classes > 0 else None
        self.multilabel_head = (
            nn.Sequential(
                nn.Linear(d_model, d_model // 2),
                nn.GELU(),
                nn.Dropout(dropout),
                nn.Linear(d_model // 2, num_multilabels),
            )
            if num_multilabels > 0
            else None
        )
        self.critical_head = nn.Linear(d_model, 1) if has_critical_head else None

    def forward(
        self,
        x_num: torch.Tensor,
        x_cat: Optional[torch.Tensor],
        input_ids: torch.Tensor,
        sem_emb: Optional[torch.Tensor] = None,
    ) -> Dict[str, torch.Tensor]:
        tab_seq = self.tab_tokenizer(x_num, x_cat)
        sem_tok = None
        if self.sem_proj is not None:
            if sem_emb is None:
                sem_emb = torch.zeros(
                    (x_num.size(0), self.semantic_dim),
                    device=x_num.device,
                    dtype=x_num.dtype,
                )
            sem_tok = self.sem_proj(sem_emb)
            # 将预训练双语语义表征作为 [SEM] Token 与数值 FeatureTokenizer 一起进行多层自注意力交互
            tab_seq = torch.cat([tab_seq, sem_tok.unsqueeze(1)], dim=1)

        last_tab_attn = None
        for layer in self.tab_layers:
            tab_seq, last_tab_attn = layer(tab_seq)
        tab_seq = self.tab_norm(tab_seq)
        tab_cls = tab_seq[:, 0, :]
        n_tab_feats = self.num_features + self.num_cats
        feature_attn = last_tab_attn[:, 0, 1 : 1 + n_tab_feats] if last_tab_attn is not None else None
        sem_attn = (
            last_tab_attn[:, 0, -1]
            if (last_tab_attn is not None and self.sem_proj is not None)
            else None
        )

        text_seq, text_pooled, token_attn, text_pad_mask = self.text_encoder(input_ids)

        t2x, cross_txt_attn = self.cross_tab_to_text(
            tab_cls.unsqueeze(1), text_seq, text_seq,
            key_padding_mask=text_pad_mask, need_weights=True, average_attn_weights=True
        )
        t2x = self.cross_norm1(tab_cls + t2x.squeeze(1))

        x2t, _ = self.cross_text_to_tab(
            text_pooled.unsqueeze(1), tab_seq[:, 1:, :], tab_seq[:, 1:, :],
            need_weights=False
        )
        x2t = self.cross_norm2(text_pooled + x2t.squeeze(1))

        concat_parts = [tab_cls, text_pooled, t2x, x2t]
        if sem_tok is not None:
            concat_parts.append(sem_tok)
        concat_repr = torch.cat(concat_parts, dim=-1)
        fused = self.fusion_grn(concat_repr)
        aux_repr = self.aux_fusion_grn(concat_repr) if self.aux_fusion_grn is not None else fused

        combined_token_attn = 0.5 * token_attn + 0.5 * cross_txt_attn.squeeze(1)

        out = {
            "risk_logits": self.risk_head(fused),
            "score_pred": torch.sigmoid(self.score_head(fused)).squeeze(-1) * 100.0,
            "feature_attn": feature_attn,
            "sem_attn": sem_attn,
            "token_attn": combined_token_attn,
            "fused_repr": fused,
        }
        if self.aux_head is not None:
            out["aux_logits"] = self.aux_head(aux_repr)
        if self.multilabel_head is not None:
            out["multilabel_logits"] = self.multilabel_head(aux_repr)
        if self.critical_head is not None:
            out["critical_logit"] = self.critical_head(fused).squeeze(-1)
        return out


class TabularResNetBlock(nn.Module):
    """
    Gorishniy et al. (2021) Sec. 3.2 Eq. (2) ResNetBlock:
      x + Dropout(Linear(Dropout(ReLU(Linear(BatchNorm(x))))))
    """

    def __init__(self, d_main: int, d_hidden: int, dropout_first: float = 0.2, dropout_second: float = 0.0):
        super().__init__()
        self.norm = nn.BatchNorm1d(d_main)
        self.fc1 = nn.Linear(d_main, d_hidden)
        self.drop1 = nn.Dropout(dropout_first)
        self.fc2 = nn.Linear(d_hidden, d_main)
        self.drop2 = nn.Dropout(dropout_second)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = self.fc1(self.norm(x))
        h = self.drop1(F.relu(h))
        h = self.drop2(self.fc2(h))
        return x + h


class TabularTextResNet(nn.Module):
    """
    Gorishniy et al. (2021) NeurIPS 强深度学习基线架构 (ResNet for Tabular + Text Embeddings)
    """

    def __init__(
        self,
        num_features: int,
        cat_cardinalities: List[int],
        vocab_size: int,
        d_main: int = 192,
        d_hidden_factor: float = 2.0,
        n_layers: int = 3,
        num_classes: int = 4,
        dropout_first: float = 0.25,
        dropout_second: float = 0.05,
    ):
        super().__init__()
        self.cat_embeddings = nn.ModuleList([nn.Embedding(c, 24) for c in cat_cardinalities])
        self.text_emb = nn.Embedding(vocab_size, 96, padding_idx=0)
        in_dim = num_features + 24 * len(cat_cardinalities) + 96
        self.input_layer = nn.Linear(in_dim, d_main)
        d_hidden = max(64, int(d_main * d_hidden_factor))
        self.blocks = nn.ModuleList([
            TabularResNetBlock(d_main, d_hidden, dropout_first=dropout_first, dropout_second=dropout_second)
            for _ in range(n_layers)
        ])
        self.head_norm = nn.BatchNorm1d(d_main)
        self.head_out = nn.Linear(d_main, num_classes)

    def forward(self, x_num: torch.Tensor, x_cat: Optional[torch.Tensor], input_ids: torch.Tensor) -> torch.Tensor:
        parts = [x_num]
        if x_cat is not None and len(self.cat_embeddings) > 0:
            for i, emb in enumerate(self.cat_embeddings):
                parts.append(emb(x_cat[:, i]))
        mask = (input_ids != 0).float().unsqueeze(-1)
        emb_sum = (self.text_emb(input_ids) * mask).sum(dim=1)
        lengths = mask.sum(dim=1).clamp(min=1.0)
        parts.append(emb_sum / lengths)

        h = self.input_layer(torch.cat(parts, dim=-1))
        for block in self.blocks:
            h = block(h)
        return self.head_out(F.relu(self.head_norm(h)))


class TabularTextMLP(nn.Module):
    """标准 PyTorch MLP + 词向量均值池化基线模型，用于对比消融实验"""

    def __init__(
        self,
        num_features: int,
        cat_cardinalities: List[int],
        vocab_size: int,
        hidden_dim: int = 192,
        num_classes: int = 4,
        dropout: float = 0.2,
    ):
        super().__init__()
        self.cat_embeddings = nn.ModuleList([nn.Embedding(c, 16) for c in cat_cardinalities])
        self.text_emb = nn.Embedding(vocab_size, 64, padding_idx=0)
        in_dim = num_features + 16 * len(cat_cardinalities) + 64
        self.net = nn.Sequential(
            nn.Linear(in_dim, hidden_dim),
            nn.BatchNorm1d(hidden_dim),
            nn.ReLU(),
            nn.Dropout(dropout),
            nn.Linear(hidden_dim, hidden_dim // 2),
            nn.BatchNorm1d(hidden_dim // 2),
            nn.ReLU(),
            nn.Dropout(dropout),
            nn.Linear(hidden_dim // 2, num_classes),
        )

    def forward(self, x_num: torch.Tensor, x_cat: Optional[torch.Tensor], input_ids: torch.Tensor) -> torch.Tensor:
        parts = [x_num]
        if x_cat is not None and len(self.cat_embeddings) > 0:
            for i, emb in enumerate(self.cat_embeddings):
                parts.append(emb(x_cat[:, i]))
        mask = (input_ids != 0).float().unsqueeze(-1)
        emb_sum = (self.text_emb(input_ids) * mask).sum(dim=1)
        lengths = mask.sum(dim=1).clamp(min=1.0)
        parts.append(emb_sum / lengths)
        return self.net(torch.cat(parts, dim=-1))


def build_adamw_param_groups(model: nn.Module, lr: float, weight_decay: float = 2e-4):
    """
    Gorishniy et al. (2021) Appendix E.3 优化分组规范:
    不对 FeatureTokenizer、LayerNorm/BatchNorm、Embedding 与 bias 施加权重衰减，仅对投影/线性/卷积权重施加 decay。
    """
    decay_params, no_decay_params = [], []
    no_decay_keywords = ("tab_tokenizer", "norm", "bias", "embedding", "pos_emb", "cls_token")
    for name, param in model.named_parameters():
        if not param.requires_grad:
            continue
        lower_n = name.lower()
        if any(k in lower_n for k in no_decay_keywords) or param.ndim <= 1:
            no_decay_params.append(param)
        else:
            decay_params.append(param)
    groups = []
    if decay_params:
        groups.append({"params": decay_params, "lr": lr, "weight_decay": weight_decay})
    if no_decay_params:
        groups.append({"params": no_decay_params, "lr": lr, "weight_decay": 0.0})
    return groups
