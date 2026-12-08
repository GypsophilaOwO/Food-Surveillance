#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
预测微生物学物理机理引擎 (Predictive Food Microbiology Engine)
--------------------------------------------------------------------
核心同行评审文献依据:
1. Primary Model & Dynamic ODE:
   Baranyi, J., & Roberts, T. A. (1994). A dynamic approach to predicting bacterial growth in food.
   International Journal of Food Microbiology, 23(3-4), 277-294. Eq. (4b), (5b), (6), (7a-7c), (8).
2. Tertiary Mixed-Culture Envelope & Bacillus cereus Kinetics:
   Baranyi, J., Buss da Silva, N., & Ellouze, M. (2017). Rethinking Tertiary Models: Relationships between
   Growth Parameters of Bacillus cereus Strains. Frontiers in Microbiology, 8:1890. Table 1, Eq. (1)-(8).
3. Cardinal Temperature & Multiplicative Gamma Model:
   Rosso, L., Lobry, J. R., & Flandrois, J. P. (1993). Journal of Theoretical Biology, 162(4), 447-463;
   as documented cleanly in R CRAN `nlsMicrobio` v1.0-0 (`baranyi`, `cpm_T`, `cpm_pH_4p`, `cpm_aw_3p`, `cpm_T_pH_aw`).
"""

from dataclasses import dataclass
import math
import re
from typing import Any, Callable, Dict, List, Optional, Tuple

import numpy as np
from scipy.integrate import solve_ivp


@dataclass(frozen=True)
class PathogenKineticProfile:
    key: str
    pathogen_en: str
    pathogen_zh: str
    citation: str
    T_min: float
    T_opt: float
    T_max: float
    mu_opt: float  # natural-log specific growth rate (1/h) under optimal broth conditions
    pH_min: float
    pH_opt: float
    pH_max: float
    aw_min: float
    aw_opt: float
    h0: float  # physiological state parameter h0 = mu_max * lag = ln(1 + 1/q0)
    log_n0: float
    log_nmax: float
    food_bias_factor: float  # matrix attenuation from laboratory broth to structured food


# 权威文献标定四大典型食品安全监控病原体/基质动力学配置
PATHOGEN_PROFILES: Dict[str, PathogenKineticProfile] = {
    "vibrio_parahaemolyticus": PathogenKineticProfile(
        key="vibrio_parahaemolyticus",
        pathogen_en="Vibrio parahaemolyticus",
        pathogen_zh="副溶血性弧菌 (生鲜水产/刺身)",
        citation="Miles et al. (1997) Int. J. Food Microbiol. & Rosso (1993) CTMI",
        T_min=5.5,
        T_opt=37.0,
        T_max=43.0,
        mu_opt=3.10,
        pH_min=4.8,
        pH_opt=7.2,
        pH_max=10.5,
        aw_min=0.940,
        aw_opt=0.985,
        h0=1.15,
        log_n0=1.8,
        log_nmax=7.8,
        food_bias_factor=0.82,
    ),
    "listeria_monocytogenes": PathogenKineticProfile(
        key="listeria_monocytogenes",
        pathogen_en="Listeria monocytogenes",
        pathogen_zh="单核细胞增生李斯特菌 (冷链乳品/即食熟肉)",
        citation="Augustin, Rosso & Carlier (2000) Int. J. Food Microbiol. / nlsMicrobio cpm_T_pH_aw",
        T_min=-1.5,
        T_opt=37.0,
        T_max=45.0,
        mu_opt=1.05,
        pH_min=4.3,
        pH_opt=7.1,
        pH_max=9.4,
        aw_min=0.920,
        aw_opt=0.995,
        h0=2.20,
        log_n0=1.4,
        log_nmax=7.6,
        food_bias_factor=0.72,
    ),
    "bacillus_cereus_mixed": PathogenKineticProfile(
        key="bacillus_cereus_mixed",
        pathogen_en="Bacillus cereus sensu lato (6-Group Envelope)",
        pathogen_zh="蜡样芽孢杆菌混合群 (熟食/米面/保温热菜)",
        citation="Baranyi, Buss da Silva & Ellouze (2017) Front. Microbiol. 8:1890 (B-line R2=0.97, Eq. 5-8)",
        T_min=0.10,   # Group VI psychrotrophic lower cardinal limit (KBA-B4 in Table 1)
        T_opt=39.09,  # Group IV dominant mesophilic optimum (F4430/73 in Table 1)
        T_max=56.14,  # Group VII thermotolerant upper bound (NVH-883/00 in Table 1)
        mu_opt=2.35,
        pH_min=4.6,
        pH_opt=7.0,
        pH_max=9.2,
        aw_min=0.930,
        aw_opt=0.995,
        h0=2.50,
        log_n0=1.5,
        log_nmax=7.5,
        food_bias_factor=0.68,
    ),
    "low_aw_shelf_stable": PathogenKineticProfile(
        key="low_aw_shelf_stable",
        pathogen_en="Xerophilic Spoilage / Low-aw Staphylococcal Boundary",
        pathogen_zh="低水分活度耐旱抑制边界 (烘焙零食/调味干料)",
        citation="Rosso & Robinson (2001) & nlsMicrobio Gamma cpm_aw_3p",
        T_min=8.0,
        T_opt=37.0,
        T_max=46.0,
        mu_opt=0.95,
        pH_min=4.5,
        pH_opt=7.0,
        pH_max=9.3,
        aw_min=0.860,
        aw_opt=0.995,
        h0=2.80,
        log_n0=1.2,
        log_nmax=6.5,
        food_bias_factor=0.55,
    ),
}


def rosso_cpm_temperature(T: float, T_min: float, T_opt: float, T_max: float) -> float:
    """
    Rosso et al. (1993) 基数温度折减因子 gamma_T(T) in [0, 1] (`nlsMicrobio::cpm_T`).
    """
    if T <= T_min or T >= T_max:
        return 0.0
    t_opt_min = T_opt - T_min
    t_opt_max = T_opt - T_max
    den = t_opt_min * (t_opt_min * (T - T_opt) - t_opt_max * (T_opt + T_min - 2.0 * T))
    if abs(den) <= 1e-12:
        return 0.0
    num = (T - T_max) * ((T - T_min) ** 2)
    return float(max(0.0, min(1.0, num / den)))


def rosso_cpm_ph(pH: float, pH_min: float, pH_opt: float, pH_max: float) -> float:
    """
    Rosso (1995) / `nlsMicrobio::cpm_pH_4p` 酸碱度抑制因子 gamma_pH in [0, 1].
    """
    if pH <= pH_min or pH >= pH_max:
        return 0.0
    num = (pH - pH_min) * (pH - pH_max)
    den = num - ((pH - pH_opt) ** 2)
    if abs(den) <= 1e-12:
        return 0.0
    return float(max(0.0, min(1.0, num / den)))


def rosso_cpm_aw(aw: float, aw_min: float, aw_opt: float = 0.995) -> float:
    """
    Rosso & Robinson (2001) / `nlsMicrobio::cpm_aw_3p` 水分活度抑制因子 gamma_aw in [0, 1].
    """
    if aw <= aw_min:
        return 0.0
    if aw >= aw_opt:
        return 1.0
    aw_max = 1.001
    t_opt_min = aw_opt - aw_min
    t_opt_max = aw_opt - aw_max
    den = t_opt_min * (t_opt_min * (aw - aw_opt) - t_opt_max * (aw_opt + aw_min - 2.0 * aw))
    if abs(den) <= 1e-12:
        return 0.0
    num = (aw - aw_max) * ((aw - aw_min) ** 2)
    return float(max(0.0, min(1.0, num / den)))


def _solve_ratkowsky_c(T_opt: float, T_min: float, T_max: float) -> float:
    """
    Baranyi et al. (2017) Eq. (3) & (4):
      c * (T_max - T_opt) = ln(1 + c * (T_opt - T_min))
    求解与 Rosso 基数温度一致的衰减常数 c = R(T_opt; T_min, T_max).
    """
    dx_sub = T_opt - T_min
    dx_sup = T_max - T_opt
    if dx_sub <= dx_sup or dx_sup <= 1e-6:
        return 0.25
    lo, hi = 1e-4, 5.0
    for _ in range(48):
        mid = 0.5 * (lo + hi)
        lhs = mid * dx_sup
        rhs = math.log1p(mid * dx_sub)
        if lhs < rhs:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


# 从 Baranyi et al. (2017) Table 1 直接提取的关键发育型株代表参数 + Eq. (6)(8) B-line
_BC_STRAINS = [
    # Group VI (Psychrotrophic, KBA-B4): dominates T < 10C
    (0.10, 0.0416, 31.64, 41.43, _solve_ratkowsky_c(31.64, 0.10, 41.43)),
    # Group II (RIVM-BC120): bridges low-to-mid suboptimal
    (1.59, 0.0489, 37.79, 41.08, _solve_ratkowsky_c(37.79, 1.59, 41.08)),
    # Group IV (Mesophilic, F4430/73 & ATCC-14579): dominates 24C..37C
    (7.95, 0.0639, 39.09, 48.20, _solve_ratkowsky_c(39.09, 7.95, 48.20)),
    # Group VII (Thermotolerant, NVH-391/98): dominates > 37C
    (12.90, 0.0870, 43.59, 55.48, _solve_ratkowsky_c(43.59, 12.90, 55.48)),
]
_BLINE_BETA = 0.0038
_BLINE_T0 = -9.9


def baranyi2017_bcereus_mu_opt_temp(T: float) -> float:
    """
    基于 Baranyi et al. (2017) Front. Microbiol. Eq. (1), (5), (6), (8) & Table 1:
    计算混合菌群（未知具体血清型时保守包络曲线）在温度 T (°C) 下的最优培养基比生长速率 mu_max (1/h)。
    """
    if T <= 0.10 or T >= 56.14:
        return 0.0

    sqrt_candidates: List[float] = []
    # Table 1 代表性菌株包络 (Eq. 5)
    for t_min, b_val, _, t_max, c_val in _BC_STRAINS:
        if t_min < T < t_max:
            val = b_val * (T - t_min) * (1.0 - math.exp(c_val * (T - t_max)))
            sqrt_candidates.append(max(0.0, val))

    # Eq. (8) 混合菌次优区抛物线包络 f(T) = (beta / 4) * (T - T0)^2 (10C <= T <= 24C)
    if 10.0 <= T <= 24.0:
        parabola = (_BLINE_BETA / 4.0) * ((T - _BLINE_T0) ** 2)
        sqrt_candidates.append(parabola)

    best_sqrt = max(sqrt_candidates) if sqrt_candidates else 0.0
    return float(best_sqrt * best_sqrt)


def compute_secondary_mu_max(
    T: float,
    profile: PathogenKineticProfile,
    matrix_ph: float,
    matrix_aw: float,
) -> float:
    """
    多因子耦合二级生长速率 mu_max(T, pH, aw) [1/h]:
    结合 Baranyi 2017 / Rosso CTMI 温度响应与 nlsMicrobio Gamma pH/aw 约束及食品基质偏置因子。
    """
    gamma_ph = rosso_cpm_ph(matrix_ph, profile.pH_min, profile.pH_opt, profile.pH_max)
    gamma_aw = rosso_cpm_aw(matrix_aw, profile.aw_min, profile.aw_opt)
    if gamma_ph <= 0.0 or gamma_aw <= 0.0:
        return 0.0

    if profile.key == "bacillus_cereus_mixed":
        mu_T = baranyi2017_bcereus_mu_opt_temp(T)
    else:
        mu_T = profile.mu_opt * rosso_cpm_temperature(T, profile.T_min, profile.T_opt, profile.T_max)

    return float(max(0.0, mu_T * gamma_ph * gamma_aw * profile.food_bias_factor))


def baranyi_isothermal_growth(
    t_hours: float,
    mu_max: float,
    h0: float = 2.0,
    log_n0: float = 1.5,
    log_nmax: float = 7.5,
) -> float:
    """
    Baranyi & Roberts (1994) 等温闭合解 Eq. (4b), (5b), (8) (m = 1 logistic 稳态限制):
      y(t) = ln x(t) = y0 + mu_max * A(t) - ln(1 + (exp(mu_max * A(t)) - 1) / exp(ymax - y0))
    数值稳定实现（log-sum-exp 形式避免大 mu_max * t 上溢），返回增量 delta_log10(CFU/g).
    """
    if mu_max <= 1e-9 or t_hours <= 0.0:
        return 0.0
    h0_safe = max(0.05, h0)
    q0 = 1.0 / max(1e-9, math.expm1(h0_safe))
    # A(t) = t + (1/mu) * ln((exp(-mu*t) + q0) / (1 + q0))
    exponent = -mu_max * t_hours
    A_t = t_hours + (1.0 / mu_max) * (math.log(math.exp(exponent) + q0) - math.log1p(q0))
    if A_t <= 0.0:
        return 0.0

    ln10 = math.log(10.0)
    y0 = log_n0 * ln10
    ymax = max(y0 + 0.1, log_nmax * ln10)
    dy_max = ymax - y0
    z = mu_max * A_t

    # ln(1 + (exp(z) - 1) / exp(dy_max)) = np.logaddexp(0, z - dy_max + ln(1 - exp(-z)))
    if z > 40.0:
        denom_log = np.logaddexp(0.0, z - dy_max)
    else:
        ratio = max(0.0, math.expm1(z)) / math.exp(dy_max)
        denom_log = math.log1p(ratio)
    y_delta = max(0.0, z - float(denom_log))
    return float(min(log_nmax - log_n0, y_delta / ln10))


def baranyi_dynamic_ode_growth(
    temp_profile_fn: Callable[[float], float],
    duration_hours: float,
    profile: PathogenKineticProfile,
    matrix_ph: float = 6.5,
    matrix_aw: float = 0.985,
) -> float:
    """
    Baranyi & Roberts (1994) 非自治动态变温微分方程组 Eq. (7a)-(7c) (m = 1):
      dy/dt = (1 / (1 + exp(-Q(t)))) * mu_max(T(t)) * (1 - exp(y - y_max))
      dQ/dt = mu_max(T(t))
    适用于冷链断链或升温存放剖面数值积分。
    """
    if duration_hours <= 0.0:
        return 0.0
    ln10 = math.log(10.0)
    y0 = profile.log_n0 * ln10
    ymax = profile.log_nmax * ln10
    q0 = 1.0 / max(1e-9, math.expm1(max(0.05, profile.h0)))
    Q0 = math.log(q0)

    def rhs(t: float, state: List[float]) -> List[float]:
        y, Q = state
        T = float(temp_profile_fn(t))
        mu = compute_secondary_mu_max(T, profile, matrix_ph, matrix_aw)
        if mu <= 0.0:
            return [0.0, 0.0]
        alpha = 1.0 / (1.0 + math.exp(-max(-50.0, min(50.0, Q))))
        u = max(0.0, 1.0 - math.exp(min(0.0, y - ymax)))
        return [alpha * mu * u, mu]

    sol = solve_ivp(rhs, (0.0, float(duration_hours)), [y0, Q0], method="RK45", rtol=1e-5, atol=1e-7)
    if not sol.success or sol.y.shape[1] == 0:
        avg_t = float(temp_profile_fn(0.5 * duration_hours))
        mu_avg = compute_secondary_mu_max(avg_t, profile, matrix_ph, matrix_aw)
        return baranyi_isothermal_growth(duration_hours, mu_avg, profile.h0, profile.log_n0, profile.log_nmax)
    y_end = float(sol.y[0, -1])
    return float(max(0.0, (y_end - y0) / ln10))


def infer_food_matrix_factors(
    cat_group: str,
    contains_raw: bool,
    extra_text: str,
    ing_blob: str,
    sodium_100g: float = 0.3,
    sugars_100g: float = 3.0,
) -> Tuple[PathogenKineticProfile, float, float, str]:
    """
    根据品类、生鲜属性与成分线索推断主监控致病菌及食品基质 (pH, aw)。
    """
    text = f"{extra_text} {ing_blob}".lower()
    is_shelf_stable = (
        ("常温" in text or "dry" in text or "biscuit" in text or cat_group in ("snacks_sweets", "bakery_grains", "sauces_condiments"))
        and not contains_raw
        and not any(k in text for k in ("米饭", "炒饭", "米线", "河粉", "热炒", "粥", "汤", "面条", "noodle", "rice", "meal", "meat", "鸡", "猪", "牛", "虾", "鱼", "奶"))
        and cat_group not in ("dairy", "meat_poultry_seafood", "prepared_meals", "fruits_vegetables")
    )

    if contains_raw or (cat_group == "meat_poultry_seafood" and any(k in text for k in ("生", "刺身", "虾", "蟹", "蚝", "鱼", "seafood", "shrimp", "salmon", "sashimi", "oyster"))):
        profile = PATHOGEN_PROFILES["vibrio_parahaemolyticus"]
    elif cat_group in ("dairy", "fruits_vegetables", "meat_poultry_seafood") or "低温冷藏" in text:
        profile = PATHOGEN_PROFILES["listeria_monocytogenes"]
    elif is_shelf_stable:
        profile = PATHOGEN_PROFILES["low_aw_shelf_stable"]
    else:
        profile = PATHOGEN_PROFILES["bacillus_cereus_mixed"]

    # 估计基质 pH：区分强酸性发酵/纯果蔬汁(pH≈4.55~4.65)与“蛋白缓冲复合热菜”(如番茄炒鸡蛋/番茄牛腩/糖醋肉 pH≈5.6~5.9)
    acid_probe_text = re.sub(
        r"(?:苯甲酸钠|苯甲酸|山梨酸钾|山梨酸|脱氢乙酸钠|脱氢乙酸|三聚磷酸钠|焦磷酸钠|六偏磷酸钠|磷酸|亚硝酸钠|亚硝酸盐|硝酸钠|焦亚硫酸钠|谷氨酸钠|呈味核苷酸|抗坏血酸|脂肪酸|氨基酸|叶酸|草酸|尿酸|benzoate|benzoic|sorbate|sorbic|dehydroacetate|phosphate|nitrite|nitrate|sulfite|glutamate|ascorbic)",
        " ",
        text,
    )
    has_protein_buffer = any(k in text for k in (
        "鸡蛋", "蛋", "猪肉", "牛肉", "羊肉", "鸡肉", "鸭肉", "肉", "排骨", "里脊", "牛腩",
        "鱼", "虾", "蟹", "贝", "海鲜", "豆腐", "豆干", "内脏", "猪肝",
        "egg", "pork", "beef", "chicken", "meat", "fish", "shrimp", "tofu",
    ))
    has_strong_acid = any(k in acid_probe_text for k in (
        "食醋", "陈醋", "米醋", "白醋", "果醋", "老醋", "醋", "柠檬", "泡菜", "酸菜",
        "酸汤", "酸梅", "酸奶", "酸角", "山楂", "百香果", "乳酸",
        "vinegar", "lemon", "pickle", "kimchi", "sauerkraut", "yogurt", "citric", "lactic",
    ))
    has_tomato_acid = any(k in acid_probe_text for k in ("番茄", "西红柿", "tomato"))

    matrix_ph = 6.5
    if has_strong_acid:
        # 酸菜鱼、糖醋排骨等蛋白缓冲熟菜 pH 显著高于纯醋/纯泡菜，不能落到 4.65 假性灭活区
        matrix_ph = 5.45 if (has_protein_buffer and cat_group not in ("beverages", "sauces_condiments")) else 4.65
    elif has_tomato_acid:
        # 纯番茄酱/番茄汁呈弱酸性(pH≈4.65)，而番茄炒鸡蛋/番茄牛腩受鸡蛋(pH 7.4~8.2)与肉类蛋白缓冲后实测 pH≈5.85
        matrix_ph = 5.85 if (has_protein_buffer or cat_group == "prepared_meals") else 4.65
    elif cat_group == "beverages":
        matrix_ph = 4.9 if any(k in text for k in ("茶", "tea")) else 4.2
    elif cat_group == "dairy":
        matrix_ph = 6.6 if "酸奶" not in text and "yogurt" not in text else 4.55

    # 估计水分活度 aw（高盐/高糖/干燥饼干均显著下拉 aw）
    if profile.key == "low_aw_shelf_stable" and not any(k in text for k in ("蛋糕", "奶油", "酱")):
        matrix_aw = 0.72
    elif profile.key == "low_aw_shelf_stable":
        matrix_aw = 0.89
    elif any(k in text for k in ("腊", "咸鱼", "火腿", "咸菜", "cured", "bacon", "jerky")):
        matrix_aw = 0.935
    else:
        na_drop = min(0.035, max(0.0, (sodium_100g - 0.5) * 0.012))
        sugar_drop = min(0.03, max(0.0, (sugars_100g - 10.0) * 0.0012))
        matrix_aw = max(0.88, 0.992 - na_drop - sugar_drop)

    # 场景语义标签
    scenario = "常规熟食/常温暴露"
    if profile.key == "vibrio_parahaemolyticus":
        scenario = "生鲜/水产断链微生物增殖监测"
    elif profile.key == "listeria_monocytogenes":
        scenario = "冷链即食/乳品李斯特菌增殖监测"
    elif profile.key == "bacillus_cereus_mixed":
        scenario = "中餐熟食/米面蜡样芽孢杆菌包络监测"
    elif profile.key == "low_aw_shelf_stable":
        scenario = "低水分活度基质抑制与热氧化监测"

    return profile, round(matrix_ph, 2), round(matrix_aw, 3), scenario


def evaluate_microbial_risk(
    cat_group: str,
    contains_raw: bool,
    storage_hours: float,
    env_temp: float,
    extra_text: str = "",
    ing_blob: str = "",
    sodium_100g: float = 0.3,
    sugars_100g: float = 3.0,
) -> Dict[str, Any]:
    """
    综合预测微生物学风险评估核心入口：
    输出等温生长增殖量 Δlog10(CFU/g)、比生长速率、滞后期 λ、腐败风险概率分布及 0~12h 生长曲线数据。
    """
    hours = max(0.0, float(storage_hours))
    temp = float(env_temp)
    profile, matrix_ph, matrix_aw, scenario = infer_food_matrix_factors(
        cat_group=cat_group,
        contains_raw=contains_raw,
        extra_text=extra_text,
        ing_blob=ing_blob,
        sodium_100g=sodium_100g,
        sugars_100g=sugars_100g,
    )

    mu_max = compute_secondary_mu_max(temp, profile, matrix_ph, matrix_aw)
    lag_hours = (profile.h0 / mu_max) if mu_max > 1e-6 else None
    delta_log = baranyi_isothermal_growth(
        t_hours=hours,
        mu_max=mu_max,
        h0=profile.h0,
        log_n0=profile.log_n0,
        log_nmax=profile.log_nmax,
    )

    # 生成用于 ECharts 可视化的 0 ~ horizon 小时曲线
    horizon_end = max(12.0, math.ceil(hours + 2.0))
    step = 1.0 if horizon_end <= 16.0 else 2.0
    time_points = list(np.arange(0.0, horizon_end + 1e-6, step))
    if hours > 0.0 and all(abs(tp - hours) > 0.08 for tp in time_points):
        time_points.append(round(hours, 2))
        time_points.sort()

    growth_curve = []
    for t_pt in time_points:
        d_log = baranyi_isothermal_growth(
            t_hours=float(t_pt),
            mu_max=mu_max,
            h0=profile.h0,
            log_n0=profile.log_n0,
            log_nmax=profile.log_nmax,
        )
        growth_curve.append({
            "hour": round(float(t_pt), 2),
            "deltaLogCfu": round(float(d_log), 3),
            "logCfu": round(float(profile.log_n0 + d_log), 3),
        })

    # 将生物增殖指标平滑映射到 [0, 1] 风险强度 (微生物食安警戒通常关注 Δlog10 ≥ 1.0 起步，≥ 2.0 高危，≥ 3.5 极危)
    # 针对高温烘焙干品(>32C 长时)补充轻微非微生物热脂质氧化项（但显式注明非菌落增殖）
    thermal_oxidation_bonus = 0.0
    if profile.key == "low_aw_shelf_stable" and temp > 32.0 and hours > 4.0:
        thermal_oxidation_bonus = min(0.45, ((temp - 31.0) / 14.0) * ((hours - 3.5) / 6.0) * 0.45)

    bio_intensity = 1.0 / (1.0 + math.exp(-2.1 * (delta_log - 1.25))) if delta_log > 0.02 else 0.0
    # 若滞后期仍残余且增量微弱，保持温和提示
    if delta_log < 0.08 and thermal_oxidation_bonus <= 0.0:
        risk_intensity = 0.0
    else:
        risk_intensity = float(min(1.0, max(bio_intensity, thermal_oxidation_bonus)))

    if risk_intensity <= 0.01:
        spoilage_probs = np.array([0.85, 0.12, 0.02, 0.01], dtype=float)
    elif risk_intensity <= 0.35:
        w = risk_intensity / 0.35
        spoilage_probs = (1.0 - w) * np.array([0.70, 0.25, 0.04, 0.01]) + w * np.array([0.14, 0.68, 0.16, 0.02])
    elif risk_intensity <= 0.70:
        w = (risk_intensity - 0.35) / 0.35
        spoilage_probs = (1.0 - w) * np.array([0.14, 0.68, 0.16, 0.02]) + w * np.array([0.03, 0.16, 0.64, 0.17])
    else:
        w = (risk_intensity - 0.70) / 0.30
        spoilage_probs = (1.0 - w) * np.array([0.03, 0.16, 0.64, 0.17]) + w * np.array([0.01, 0.03, 0.16, 0.80])

    danger_zone = bool((5.0 <= temp <= 60.0) and (delta_log >= 0.8 or (contains_raw and temp >= 12.0 and hours >= 1.5)))
    exceeded_lag = bool(lag_hours is not None and hours > lag_hours)

    return {
        "targetPathogen": profile.pathogen_en,
        "targetPathogenZh": profile.pathogen_zh,
        "scenarioLabel": scenario,
        "kineticBasis": profile.citation,
        "envTempC": round(temp, 1),
        "storageHours": round(hours, 2),
        "matrixPh": matrix_ph,
        "matrixAw": matrix_aw,
        "muMaxPerHour": round(mu_max, 4),
        "lagHours": round(lag_hours, 2) if lag_hours is not None else None,
        "exceededLagPhase": exceeded_lag,
        "deltaLogCfu": round(delta_log, 3),
        "initialLogCfu": round(profile.log_n0, 2),
        "predictedLogCfu": round(profile.log_n0 + delta_log, 3),
        "alertThresholdDeltaLog": 2.0,
        "dangerZoneFlag": danger_zone,
        "riskIntensity": round(risk_intensity, 4),
        "spoilageProbabilities": spoilage_probs,
        "growthCurve": growth_curve,
    }
