#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食品安全模型评估与示例预测演示
"""

import os
import json
import joblib
import pandas as pd

FEATURE_NAMES = [
    'ingredient_count',
    'cross_rule_hits',
    'max_cross_severity',
    'additive_count',
    'additive_stack_index',
    'raw_ingredient_flag',
    'storage_temp_risk',
    'stall_hygiene_score',
    'stall_violation_count',
    'user_allergen_match',
    'user_chronic_conflict',
    'purine_load',
    'glycemic_load'
]

CLASS_LABELS = {
    0: 'SAFE (安全合规)',
    1: 'LOW_RISK (轻微低风险)',
    2: 'MEDIUM_RISK (中度隐患需排查)',
    3: 'HIGH_HAZARD (高度严重隐患/强预警)'
}

def demo_prediction():
    current_dir = os.path.dirname(os.path.abspath(__file__))
    pkl_path = os.path.join(current_dir, 'food_hazard_rf_model.pkl')

    if not os.path.exists(pkl_path):
        print("Model file not found. Running training first...")
        from train_food_hazard_model import train
        train()

    model = joblib.load(pkl_path)
    print("=== Loaded Trained Random Forest Model ===")

    # 测试样例1：正常清炒绿叶菜，档口卫生98分，无过敏，安全
    sample_safe = {
        'ingredient_count': 3,
        'cross_rule_hits': 0,
        'max_cross_severity': 0,
        'additive_count': 0,
        'additive_stack_index': 0.0,
        'raw_ingredient_flag': 0,
        'storage_temp_risk': 1.0,
        'stall_hygiene_score': 98.0,
        'stall_violation_count': 0,
        'user_allergen_match': 0,
        'user_chronic_conflict': 0,
        'purine_load': 15.0,
        'glycemic_load': 20.0
    }

    # 测试样例2：生海鲜凉拌+添加剂较多+档口卫生一般，中高风险
    sample_hazard = {
        'ingredient_count': 8,
        'cross_rule_hits': 2,
        'max_cross_severity': 3,
        'additive_count': 3,
        'additive_stack_index': 2.4,
        'raw_ingredient_flag': 1,
        'storage_temp_risk': 7.5,
        'stall_hygiene_score': 72.0,
        'stall_violation_count': 2,
        'user_allergen_match': 0,
        'user_chronic_conflict': 1,
        'purine_load': 65.0,
        'glycemic_load': 45.0
    }

    # 测试样例3：过敏体质严重碰撞（学生花生严重过敏，菜品含有花生碎）
    sample_allergen_crisis = {
        'ingredient_count': 6,
        'cross_rule_hits': 1,
        'max_cross_severity': 2,
        'additive_count': 1,
        'additive_stack_index': 0.8,
        'raw_ingredient_flag': 0,
        'storage_temp_risk': 2.0,
        'stall_hygiene_score': 95.0,
        'stall_violation_count': 0,
        'user_allergen_match': 1,
        'user_chronic_conflict': 0,
        'purine_load': 30.0,
        'glycemic_load': 35.0
    }

    samples = [
        ("场景1 (常规安全菜品)", sample_safe),
        ("场景2 (储存不当+交叉反应中高风险)", sample_hazard),
        ("场景3 (个性化过敏原强预警)", sample_allergen_crisis)
    ]

    for name, s in samples:
        df_sample = pd.DataFrame([s])[FEATURE_NAMES]
        pred = model.predict(df_sample)[0]
        prob = model.predict_proba(df_sample)[0]
        print(f"\n[{name}]")
        print(f"预测等级: {CLASS_LABELS[pred]}")
        print(f"各分类概率分布: [SAFE: {prob[0]:.2%}, LOW: {prob[1]:.2%}, MEDIUM: {prob[2]:.2%}, HIGH: {prob[3]:.2%}]")

if __name__ == '__main__':
    demo_prediction()
