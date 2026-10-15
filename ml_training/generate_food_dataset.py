#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
通用食品安全成分交叉隐患与个性化预警训练数据集生成器
基于真实食品化学、毒理学、过敏原机制及现代食品餐饮与加工管理规范
"""

import numpy as np
import pandas as pd
import json
import os

np.random.seed(42)

def generate_dataset(num_samples=10000):
    data = []

    for i in range(num_samples):
        # 1. 基础成分数 (2 ~ 12种)
        ingredient_count = np.random.randint(2, 13)

        # 2. 交叉规则命中数 (0 ~ 4)
        prob_cross = [0.55, 0.25, 0.12, 0.06, 0.02]
        cross_rule_hits = np.random.choice([0, 1, 2, 3, 4], p=prob_cross)

        # 3. 命中规则的最高严重度
        # 0: 无, 1: LOW(轻微), 2: MEDIUM(中度), 3: HIGH(高度), 4: CRITICAL(致敏/剧毒)
        if cross_rule_hits == 0:
            max_cross_severity = 0
        else:
            if cross_rule_hits == 1:
                max_cross_severity = np.random.choice([1, 2, 3], p=[0.5, 0.35, 0.15])
            elif cross_rule_hits == 2:
                max_cross_severity = np.random.choice([2, 3, 4], p=[0.4, 0.45, 0.15])
            else:
                max_cross_severity = np.random.choice([3, 4], p=[0.6, 0.4])

        # 4. 食品添加剂数量 (0 ~ 6)
        additive_count = np.random.choice([0, 1, 2, 3, 4, 5], p=[0.45, 0.25, 0.15, 0.08, 0.05, 0.02])

        # 5. 添加剂叠加指数 (0.0 ~ 5.0)
        additive_stack_index = round(additive_count * np.random.uniform(0.4, 1.2), 2)

        # 6. 生鲜未热加工标识 (0: 熟食, 1: 含有生鲜未彻底熟化食材如凉拌海鲜/未熟豆浆)
        raw_ingredient_flag = np.random.choice([0, 1], p=[0.85, 0.15])

        # 7. 储存与时效温控风险 (0.0 ~ 10.0)
        # 超过2小时未保温或冷藏不达标
        storage_temp_risk = round(np.random.beta(2, 5) * 10, 2)
        if raw_ingredient_flag == 1:
            storage_temp_risk = min(10.0, storage_temp_risk + np.random.uniform(1.5, 3.5))

        # 8. 档口历史卫生评分 (60.0 ~ 100.0)
        stall_hygiene_score = round(np.random.normal(92, 6), 1)
        stall_hygiene_score = max(60.0, min(100.0, stall_hygiene_score))

        # 9. 档口历史违规次数 (0 ~ 5)
        if stall_hygiene_score > 90:
            stall_violation_count = np.random.choice([0, 1], p=[0.85, 0.15])
        elif stall_hygiene_score > 80:
            stall_violation_count = np.random.choice([0, 1, 2], p=[0.4, 0.4, 0.2])
        else:
            stall_violation_count = np.random.choice([1, 2, 3, 4], p=[0.2, 0.4, 0.3, 0.1])

        # 10. 就餐者过敏原成分命中数 (0 ~ 3)
        user_allergen_match = np.random.choice([0, 1, 2], p=[0.80, 0.16, 0.04])

        # 11. 就餐者慢性健康与代谢冲突等级 (0 ~ 3)
        user_chronic_conflict = np.random.choice([0, 1, 2, 3], p=[0.70, 0.18, 0.09, 0.03])

        # 12. 嘌呤负荷指数 (0.0 ~ 100.0)
        purine_load = round(np.random.uniform(5, 95), 1)

        # 13. 升糖指数负荷 (0.0 ~ 100.0)
        glycemic_load = round(np.random.uniform(10, 90), 1)

        # 综合风险等级计算目标变量 y:
        # 0: 安全 (SAFE)
        # 1: 低风险 (LOW_RISK)
        # 2: 中风险 (MEDIUM_RISK)
        # 3: 高危隐患 (HIGH_HAZARD)

        # 毒理学判据启发式算分
        score = (
            max_cross_severity * 28.0 +
            cross_rule_hits * 10.0 +
            additive_stack_index * 8.0 +
            raw_ingredient_flag * 15.0 +
            storage_temp_risk * 3.5 +
            (100.0 - stall_hygiene_score) * 0.4 +
            stall_violation_count * 5.0 +
            user_allergen_match * 35.0 +
            user_chronic_conflict * 16.0
        )

        # 加轻微高斯噪声模拟复杂现实扰动
        score += np.random.normal(0, 3.0)

        if user_allergen_match >= 1 and np.random.random() < 0.9:
            # 过敏原直接激增至高危
            risk_level = 3
        elif max_cross_severity >= 4:
            # 严重配伍剧毒/交叉污染直接高危
            risk_level = 3
        elif score < 25.0:
            risk_level = 0  # 安全
        elif score < 50.0:
            risk_level = 1  # 低风险
        elif score < 75.0:
            risk_level = 2  # 中风险
        else:
            risk_level = 3  # 高危隐患

        data.append({
            'ingredient_count': ingredient_count,
            'cross_rule_hits': cross_rule_hits,
            'max_cross_severity': max_cross_severity,
            'additive_count': additive_count,
            'additive_stack_index': additive_stack_index,
            'raw_ingredient_flag': raw_ingredient_flag,
            'storage_temp_risk': storage_temp_risk,
            'stall_hygiene_score': stall_hygiene_score,
            'stall_violation_count': stall_violation_count,
            'user_allergen_match': user_allergen_match,
            'user_chronic_conflict': user_chronic_conflict,
            'purine_load': purine_load,
            'glycemic_load': glycemic_load,
            'risk_score': round(max(0, min(100, score)), 2),
            'risk_level': int(risk_level)
        })

    df = pd.DataFrame(data)
    csv_path = os.path.join(os.path.dirname(__file__), 'campus_food_hazard_dataset.csv')
    df.to_csv(csv_path, index=False, encoding='utf-8')
    print(f"Dataset generated successfully at: {csv_path}")
    print(f"Total samples: {len(df)}")
    print("Class distribution:")
    print(df['risk_level'].value_counts().sort_index())
    return df

if __name__ == '__main__':
    generate_dataset(12000)
