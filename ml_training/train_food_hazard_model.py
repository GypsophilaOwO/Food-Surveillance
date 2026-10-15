#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食品安全交叉隐患识别模型训练与评估脚本
使用 Random Forest / Gradient Boosting 算法训练
输出分类性能指标，并将模型决策树结构与特征重要性导出为 JSON 供 Java 原生高并发推理使用
"""

import os
import json
import joblib
import numpy as np
import pandas as pd
from sklearn.model_selection import train_test_split
from sklearn.ensemble import RandomForestClassifier, GradientBoostingClassifier
from sklearn.metrics import classification_report, confusion_matrix, accuracy_score, f1_score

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

CLASS_NAMES = ['SAFE', 'LOW_RISK', 'MEDIUM_RISK', 'HIGH_HAZARD']

def train():
    current_dir = os.path.dirname(os.path.abspath(__file__))
    dataset_path = os.path.join(current_dir, 'campus_food_hazard_dataset.csv')

    if not os.path.exists(dataset_path):
        print("Dataset not found. Generating...")
        from generate_food_dataset import generate_dataset
        df = generate_dataset(12000)
    else:
        df = pd.read_csv(dataset_path)

    X = df[FEATURE_NAMES]
    y = df['risk_level']

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    print("=== Training Random Forest Classifier ===")
    rf = RandomForestClassifier(
        n_estimators=30,  # 适量估计器方便导出紧凑且高效的推理规则
        max_depth=8,
        min_samples_split=5,
        min_samples_leaf=2,
        random_state=42
    )
    rf.fit(X_train, y_train)

    y_pred_rf = rf.predict(X_test)
    acc_rf = accuracy_score(y_test, y_pred_rf)
    f1_rf = f1_score(y_test, y_pred_rf, average='macro')
    print(f"Random Forest Accuracy: {acc_rf * 100:.2f}% | Macro F1: {f1_rf * 100:.2f}%")
    print("\nClassification Report (Random Forest):")
    print(classification_report(y_test, y_pred_rf, target_names=CLASS_NAMES))
    print("Confusion Matrix:")
    print(confusion_matrix(y_test, y_pred_rf))

    # 特征重要性
    importances = dict(zip(FEATURE_NAMES, [round(float(v), 4) for v in rf.feature_importances_]))
    print("\nFeature Importances:")
    for k, v in sorted(importances.items(), key=lambda item: item[1], reverse=True):
        print(f"  {k:22s}: {v * 100:.2f}%")

    # 导出 Python pkl 模型
    pkl_path = os.path.join(current_dir, 'food_hazard_rf_model.pkl')
    joblib.dump(rf, pkl_path)
    print(f"\nSaved Python model to: {pkl_path}")

    # 将 Random Forest 决策树结构导出为 JSON，以便 Java 零依赖高效推理
    trees_json = []
    for estimator in rf.estimators_:
        tree_ = estimator.tree_
        def recurse(node):
            if tree_.feature[node] != -2:  # not leaf
                feature_idx = int(tree_.feature[node])
                threshold = round(float(tree_.threshold[node]), 5)
                return {
                    'leaf': False,
                    'feature_idx': feature_idx,
                    'feature_name': FEATURE_NAMES[feature_idx],
                    'threshold': threshold,
                    'left': recurse(tree_.children_left[node]),
                    'right': recurse(tree_.children_right[node])
                }
            else:  # leaf
                values = [round(float(v), 5) for v in tree_.value[node][0]]
                total = sum(values)
                probabilities = [round(v / total, 5) if total > 0 else 0.0 for v in values]
                prediction = int(np.argmax(values))
                return {
                    'leaf': True,
                    'prediction': prediction,
                    'probabilities': probabilities
                }
        trees_json.append(recurse(0))

    model_metadata = {
        'model_name': 'FoodHazardRandomForestClassifier',
        'version': '1.0.0',
        'framework': 'Scikit-Learn + Java Native Inference Engine',
        'n_estimators': len(trees_json),
        'max_depth': 8,
        'accuracy': round(float(acc_rf), 4),
        'macro_f1': round(float(f1_rf), 4),
        'classes': CLASS_NAMES,
        'feature_names': FEATURE_NAMES,
        'feature_importances': importances,
        'trees': trees_json
    }

    # 保存到两个位置：ml_training 和 Spring Boot 资源目录
    json_path_ml = os.path.join(current_dir, 'food_hazard_model_weights.json')
    with open(json_path_ml, 'w', encoding='utf-8') as f:
        json.dump(model_metadata, f, ensure_ascii=False, indent=2)
    print(f"Exported model weights JSON to: {json_path_ml}")

    spring_resources_path = os.path.join(
        current_dir, '..', 'src', 'main', 'resources', 'models', 'food_hazard_model_weights.json'
    )
    os.makedirs(os.path.dirname(spring_resources_path), exist_ok=True)
    with open(spring_resources_path, 'w', encoding='utf-8') as f:
        json.dump(model_metadata, f, ensure_ascii=False, indent=2)
    print(f"Exported model weights JSON for Spring Boot: {spring_resources_path}")

    # 编写评估指标总结
    metrics_summary = {
        'accuracy': round(float(acc_rf), 4),
        'macro_f1': round(float(f1_rf), 4),
        'confusion_matrix': confusion_matrix(y_test, y_pred_rf).tolist(),
        'feature_importances': importances,
        'sample_count': len(df)
    }
    with open(os.path.join(current_dir, 'evaluation_summary.json'), 'w', encoding='utf-8') as f:
        json.dump(metrics_summary, f, ensure_ascii=False, indent=2)

    print("\nModel Training and Export Pipeline completed successfully!")

if __name__ == '__main__':
    train()
