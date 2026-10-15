# 食品安全隐患识别与个性化预警系统 (FoodSurveillance)
> **选题名称**：基于成分交叉检测的食品安全隐患识别与个性化预警系统  
> **项目定位**：参考课上项目 `RecruitWeb` 并以企业级架构规范打造的食品安全与智慧健康饮食综合管理平台

---

## 一、 系统技术栈与开发环境

- **开发工具**：IntelliJ IDEA 2026.1.3
- **JDK 版本**：Java 17 (LTS)
- **后端框架**：Spring Boot 3.2.2 + MyBatis-Plus 3.5.5
- **数据库系统**：MySQL 9.4（支持 MySQL 8.x/9.x，字符集 `utf8mb4`）
- **数据库客户端**：DBeaver
- **API 调试与测试**：Postman（提供完整一键导入 Collection JSON）
- **机器学习技术栈**：
  - **Python 训练端**：Python 3.11/3.13 + Scikit-Learn + Pandas + NumPy
  - **Java 原生推理端**：内置 Random Forest 决策森林软投票集成推理引擎（微秒级响应，零外部进程依赖）

---

## 二、 核心创新业务与系统特色

### 1. 基于成分交叉检测 (Cross-Component Hazard Detection)
- **相克配伍与毒理学交叉反应**：
  - 高草酸与高钙结合结石前体沉淀（如菠菜与豆腐未焯水混炒）；
  - 富含仲胺海鲜与过量亚硝酸盐反应生成强致癌物亚硝胺（NDMA）；
  - 未熟化四季豆皂苷/植物血凝素与防腐剂叠加代谢中毒风险；
  - 生鲜冷食温控超时微生物繁殖与生物胺交叉激增。
- **跨菜品同餐组合检测**：就餐者同时购买多个菜品时，系统自动对所有菜品原料进行笛卡尔积交叉碰撞扫描，发现由于“混吃”引发的潜在风险。

### 2. 消费者个性化预警系统 (Personalized Early Warning)
- **个体健康档案绑定**：维护消费者过敏原清单（海鲜、花生、大豆、芒果等）、慢性病指标（高尿酸/痛风、糖尿病、高血压）、遗传代谢特质（乳糖不耐受、蚕豆病 G6PD 缺乏症）。
- **四级安全预警响应机制**：
  - 🟢 **GREEN_SAFE（绿色安全）**：成分优良，营养适宜；
  - 🟡 **YELLOW_CARE（黄色注意）**：存在轻微吸收拮抗或低敏成分；
  - 🟠 **ORANGE_WARN（橙色预警）**：不利于慢性疾病代谢，建议更换备选菜品；
  - 🔴 **RED_DANGER（红色高危）**：命中致敏原、蚕豆病诱发物或剧毒交叉，严禁摄入！

### 3. 机器学习智能隐患预测 (Machine Learning Engine)
- **13 维特征工程矩阵**：成分数量、交叉规则命中数、最高交叉严重度、添加剂叠加指数、生鲜未熟标识、温控储存风险分、档口卫生分、档口违规历史、过敏原匹配数、慢性冲突等级、嘌呤负荷、升糖负荷。
- **性能指标**：
  - 训练样本量：12,000 条
  - 模型算法：Random Forest Classifier（30 棵决策树集成）
  - 测试集准确率：**87.54%**
  - 宏平均 F1 值：**82.17%**
  - 高危类别（HIGH_HAZARD）查准率：**97%**，召回率：**97%**
- **双模态支持**：既有完整的 Python 训练与评估套件，又能在 Java Spring Boot 中零依赖原生加载执行，在 IntelliJ IDEA 中启动即可直接进行智能推理！

---

## 三、 项目工程目录结构

```text
FoodSurveillance/
├── pom.xml                                   # Maven 项目依赖管理
├── README.md                                 # 本项目详细使用说明文档
├── .gitignore
├── ml_training/                              # 机器学习训练与科研套件 (Python)
│   ├── generate_food_dataset.py              # 食品交叉毒理数据集生成器
│   ├── train_food_hazard_model.py            # 模型训练、特征重要性分析与权重导出
│   ├── evaluate_model.py                     # 模型指标评估与推理演示
│   ├── campus_food_hazard_dataset.csv        # 12,000 条训练数据
│   ├── food_hazard_rf_model.pkl              # Python joblib 模型文件
│   └── evaluation_summary.json               # 评估报告与混淆矩阵
├── postman/                                  # Postman 接口测试工程
│   └── FoodSurveillance_API_Postman_Collection.json # 涵盖全部接口的完整测试集
└── src/
    ├── main/
    │   ├── java/com/campus/foodsurveillance/
    │   │   ├── FoodSurveillanceApplication.java  # 启动入口类 (端口 8088, 上下文 /api)
    │   │   ├── common/                           # Result 统一返回结果
    │   │   ├── config/                           # MyBatis-Plus分页、CORS跨域、安全配置
    │   │   ├── model/                            # 10 张核心业务实体类
    │   │   ├── mapper/                           # MyBatis-Plus 数据访问接口
    │   │   ├── dto/                              # 请求入参 DTO
    │   │   ├── vo/                               # 响应展示 VO
    │   │   ├── ml/                               # Java 原生决策森林推理引擎
    │   │   ├── service/ & service/impl/          # 业务逻辑与成分交叉检测算法
    │   │   └── controller/                       # 9 个 RESTful API 控制器
    │   └── resources/
    │       ├── application.yml                   # 系统配置 (MySQL连接、端口、模型路径)
    │       ├── db/
    │       │   └── init.sql                      # MySQL 9.4 数据库建库建表与初始数据脚本
    │       └── models/
    │           └── food_hazard_model_weights.json # 导出的机器学习模型决策树结构
    └── test/
        └── java/com/campus/foodsurveillance/
            └── MlInferenceEngineTest.java        # 机器学习内嵌推理引擎单元测试
```

---

## 四、 快速上手与运行指导

### 步骤 1：导入数据库 (DBeaver / MySQL 9.4)
1. 打开 **DBeaver**，连接本地 MySQL 9.4 服务。
2. 打开并执行本项目中的 SQL 脚本：
   `src/main/resources/db/init.sql`
3. 脚本会自动创建 `food_surveillance_db` 数据库及 10 张数据表，并预先注入餐饮商户与档口、食材成分库、毒理学交叉规则库、演示用户档案及食品配方数据。

### 步骤 2：在 IntelliJ IDEA 2026.1.3 中打开项目
1. 打开 IntelliJ IDEA，选择 **File -> Open**，定位到项目根目录：
   `D:\VM_BigData\IdeaProject\FoodSurveillance`
2. 等待 IDEA 自动解析 `pom.xml`。
3. 若您的本地 MySQL root 密码不是 `root`，请在 `src/main/resources/application.yml` 中修改 `spring.datasource.password`。
4. 运行主启动类：
   `com.campus.foodsurveillance.FoodSurveillanceApplication`
5. 控制台输出启动成功信息：
   `服务地址: http://localhost:8088/api`

---

## 五、 使用 Postman 进行接口测试

项目已为您整理并打包了 **全功能 Postman 集合文件**：
📁 `postman/FoodSurveillance_API_Postman_Collection.json`

### 导入与测试流程：
1. 打开 **Postman**，点击左上角的 **Import** 按钮。
2. 将 `postman/FoodSurveillance_API_Postman_Collection.json` 文件拖入即可完成导入。
3. 集合内已配置环境变量 `baseUrl = http://localhost:8088/api`。
4. 目录中包含 8 大分类、20+ 典型接口用例，推荐按序测试：
   - **1. 用户认证**：测试管理员登录、消费者登录、新用户注册；
   - **2. 健康档案**：查看/修改消费者过敏原（海鲜、花生）、痛风/高尿酸、乳糖不耐受档案；
   - **3. 餐饮商户与成分库**：查看全部餐饮商户/档口、成分添加剂毒理库、新增添加剂；
   - **4. 食品与配方**：查看食品详情、发布带配方成分的新食品；
   - **5. 成分交叉检测**：
     - 单食品检测：测试 `菠菜烧豆干`，查看草酸与钙反应生化机理及整改建议；
     - 跨食品碰撞：测试 `海鲜粥 + 四季豆腌肉`，检测海鲜仲胺与亚硝酸盐反应生成强致癌物亚硝胺；
   - **6. 消费者个性化预警**：
     - 触发红色高危：张先生（海鲜过敏）点了海鲜粥，系统拦截并发出绝对禁食警报；
     - 触发痛风橙色预警：李先生（高尿酸）点了爆炒猪肝，系统发出嘌呤过载警报；
     - 绿色安全通过：正常选购番茄炒鸡蛋套餐；
   - **7. 机器学习巡检与模型监控**：
     - 查看模型当前准确率（87.54%）与 13 维特征重要性排行；
     - 智能巡检温控超时的生鲜三文鱼，查看模型自动分级（HIGH_HAZARD）与排查建档；
     - 商户提交整改处理反馈；
   - **8. 食品安全风险通报**：查看当前预警通告、发布紧急食品安全公告。

---