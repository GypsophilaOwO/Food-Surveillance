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
- **安全认证技术栈**：Spring Security Crypto (BCrypt 加密) + **JJWT (io.jsonwebtoken 0.12.3 无状态令牌认证)** + Spring AOP 角色权限校验
- **API 调试与测试**：Postman（提供完整一键导入 Collection JSON） + **Swagger (SpringDoc OpenAPI 2.3.0 在线交互文档)**
- **多表关联技术**：MyBatis XML 动态 SQL 多表 JOIN + 驼峰别名映射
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

### 3. 多表关联查询与溯源检索 (Multi-Table Join Queries)
- **4 表联查 - 食品全息档案与配方溯源 (`GET /api/dish/detail-list`)**：
  - 联合 `food_dish` + `canteen_stall` + `dish_ingredient_relation` + `food_ingredient` 四张表；
  - 穿透查询食品基本信息、所属商户信誉评级、所有配料成分、投料比例、生鲜标记及致敏属性；
  - 支持 `stallId`、`category`、`isRaw`、`keyword` 动态条件组合筛选。
- **3 表联查 - 智能巡检排查与商户责任追溯 (`GET /api/ml-inspection/detail-list`)**：
  - 联合 `hazard_inspection_log` + `food_dish` + `canteen_stall` 三张表；
  - 穿透查询巡检扣分详情、AI 定级结果、涉事食品烹饪/储存参数、责任商户负责人及联络电话；
  - 支持 `stallId`、`status` (整改状态)、`level` (风险等级)、`keyword` 动态过滤。
- **技术亮点**：采用标准 MyBatis XML 动态 SQL (`<where>`, `<if>`)，使用 `resultType="map"` 灵活接收结果集，并通过 SQL 中 `AS` 别名严格转换为小驼峰命名，无需创建冗余类，查询性能优异。

### 4. 机器学习智能隐患预测 (Machine Learning Engine)
- **13 维特征工程矩阵**：成分数量、交叉规则命中数、最高交叉严重度、添加剂叠加指数、生鲜未熟标识、温控储存风险分、档口卫生分、档口违规历史、过敏原匹配数、慢性冲突等级、嘌呤负荷、升糖负荷。
- **性能指标**：
  - 训练样本量：12,000 条
  - 模型算法：Random Forest Classifier（30 棵决策树集成）
  - 测试集准确率：**87.54%**
  - 宏平均 F1 值：**82.17%**
  - 高危类别（HIGH_HAZARD）查准率：**97%**，召回率：**97%**
- **双模态支持**：既有完整的 Python 训练与评估套件，又能在 Java Spring Boot 中零依赖原生加载执行，在 IntelliJ IDEA 中启动即可直接进行智能推理！

### 5. JWT 无状态身份认证体系 (JSON Web Token Security)
- **标准规范实现**：基于最新 `JJWT 0.12.3`（`io.jsonwebtoken`）规范构建；
- **无状态跨域友好**：服务器无需维护 Session，通过 HTTP Header 承载 Token，7 天有效期自动验签；
- **多维安全载荷**：Token 内嵌 `userId`、`username`、`role`，提供防篡改签名机制（HMAC-SHA256 算法，安全密钥长度超过 256 位）；
- **AOP 角色权限**：`@RequireRole` 标记受限接口，由切面依据 JWT 中的角色判断是否允许访问；岗位新增和删除仅 `ADMIN` 可执行，普通用户自行注册始终获得 `STUDENT` 角色；
- **参数校验与统一异常**：请求 DTO 使用 Jakarta Bean Validation 注解，Controller 通过 `@Valid` 启用校验；全局异常处理器统一返回 `Result` 格式，校验失败使用业务码 `400` 并指出字段和原因；
- **全方位自动化测试**：配置专门的 `JwtUtilTest` 单元测试，覆盖 Token 生成、签名验证、过期校验、Base64 解码、载荷反解析及伪造防篡改 6 大测试用例。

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
    │   │   ├── config/                           # MyBatis-Plus分页、CORS跨域、安全配置、SwaggerConfig
    │   │   ├── model/                            # 10 张核心业务实体类 (含 @Schema 注解)
    │   │   ├── mapper/                           # MyBatis-Plus 数据访问接口 (含多表查询方法)
    │   │   ├── dto/                              # 请求入参 DTO (含 @Schema 注解)
    │   │   ├── vo/                               # 响应展示 VO (含 @Schema 注解)
    │   │   ├── ml/                               # Java 原生决策森林推理引擎
    │   │   ├── util/                             # 工具类库 (JwtUtil 安全令牌工具)
    │   │   ├── service/ & service/impl/          # 业务逻辑与多表联查算法实现
    │   │   └── controller/                       # 9 个 RESTful API 控制器 (含 @Tag/@Operation)
    │   └── resources/
    │       ├── application.yml                   # 系统配置 (MySQL连接、端口、模型路径、JWT密钥)
    │       ├── mapper/                           # MyBatis XML 多表关联动态 SQL 映射目录
    │       │   ├── FoodDishMapper.xml            # 食品-商户-原料配方 4 表联查 XML
    │       │   └── HazardInspectionLogMapper.xml # 巡检记录-食品-商户 3 表联查 XML
    │       ├── db/
    │       │   └── init.sql                      # MySQL 9.4 数据库建库建表与初始数据脚本
    │       └── models/
    │           └── food_hazard_model_weights.json # 导出的机器学习模型决策树结构
    └── test/
        └── java/com/campus/foodsurveillance/
            ├── MlInferenceEngineTest.java        # 机器学习内嵌推理引擎单元测试
            └── JwtUtilTest.java                  # JWT 身份认证与验签单元测试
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
   `D:\IntelJavaIDEA\IdeaProject\FoodSurveillance`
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

## 六、 访问 Swagger OpenAPI 在线接口文档

系统集成了最新的 **SpringDoc OpenAPI 2.3.0 (Swagger 3.0)**，在项目启动后，直接在浏览器中打开：

👉 **Swagger UI 交互式控制台**：
```text
http://localhost:8088/api/swagger-ui/index.html
```
或者快捷地址：
```text
http://localhost:8088/api/swagger-ui.html
```

👉 **OpenAPI 3.0 规范 JSON 数据**：
```text
http://localhost:8088/api/v3/api-docs
```

### Swagger UI 核心亮点：
1. **9 大模块清晰分组**：从用户认证、健康档案、商户成分、菜品配方、交叉相克、个性化预警到机器学习监控与风险通告全部结构化呈现；
2. **入参出参数据模型 (@Schema)**：直观展示每个字段的含义、类型与示例值；
3. **在线实时调试 (Try it out)**：无需打开外部客户端，直接在浏览器页面中一键填参并查看实时返回的 JSON 响应！

## 七、文件上传接口

Swagger UI：`http://localhost:8088/api/swagger-ui/index.html`。展开“文件管理”中的 `POST /files/upload`，点击 **Try it out**，在 `file` 字段选择 JPG/JPEG/PNG/GIF 图片后点击 **Execute**。单文件最大 5MB，服务会以 UUID 文件名保存。

文件存储目录由 `file.upload-path` 配置，当前为 `D:/IntelJavaIDEA/IdeaProject/FoodSurveillance/uploads/`；目录会在首次上传时自动创建。响应包含 `storagePath`（本地磁盘路径）以及 `url`，可用 `http://localhost:8088` 加上返回的 `url` 查看图片。

## 八、工作岗位接口

执行 `src/main/resources/db/init.sql` 会创建工作岗位表。岗位新增和删除要求请求头携带管理员登录返回的 JWT：

| 方法 | 接口 | 说明 | 权限 |
|---|---|---|---|
| GET | `/api/job-position/list` | 查询岗位列表 | 已登录 |
| POST | `/api/job-position` | 新增岗位 | ADMIN |
| DELETE | `/api/job-position/{id}` | 删除岗位 | ADMIN |

新增请求示例：

```json
{
  "title": "食品安全巡检员",
  "department": "食品安全监管部",
  "description": "负责食堂食品安全巡查与风险记录",
  "requirements": "具备食品安全相关知识",
  "salaryRange": "面议",
  "location": "第一学生食堂"
}
```

Postman 集合的“9. 工作岗位管理与 AOP 角色权限”目录按顺序展示普通用户被拒绝（响应业务码 403）、管理员新增、列表查询和删除流程。

请求参数校验错误会返回 HTTP 状态码和业务码 `400`，`message` 中列出字段及原因，例如 `dishName: 食品名称不能为空; stallId: 商户档口ID不能为空`。无效 JSON 类型也会以统一 `Result` 格式提示请求体错误；上传超出大小限制时返回业务码 `413`。

## 九、Redis 缓存

项目默认连接本机 Redis：`localhost:6379`、数据库 `0`，连接池最多 8 个连接；有密码时在 `application.yml` 的 `spring.data.redis.password` 中配置。缓存读写工具为 `RedisUtil`，键使用字符串、值使用带 Java 时间类型支持的 JSON 序列化。岗位列表、菜品列表/详情、用户详情、健康档案、档口列表、成分列表和生效通告使用 5 分钟缓存；对应新增或修改操作会清除相关缓存。

在 RedisInsight 可查看 `job-position:list`、`dish:list:*`、`dish:detail:*`、`user:info:*`、`health-profile:user:*`、`stall:list`、`ingredient:list:*`、`bulletin:active` 等键。应用启动后即可通过现有 Swagger 接口重复查询观察缓存写入；更新数据后再查询会重新从数据库加载。

---

## 十、 日志系统 (Logback)

项目已集成 **Logback** 分级日志框架与全量 HTTP 请求日志拦截：

- **配置文件**：`src/main/resources/logback-spring.xml`，设置项目包 `com.campus.foodsurveillance` 日志级别为 `DEBUG`，按天滚动并保留 30 天历史。
- **分级日志文件**（运行后生成于 `logs/` 目录）：
  - `logs/food-surveillance.log`：全部日志汇总
  - `logs/food-surveillance-info.log`：仅 `INFO` 级别日志
  - `logs/food-surveillance-warn.log`：仅 `WARN` 级别日志（如参数校验失败、业务校验告警）
  - `logs/food-surveillance-error.log`：仅 `ERROR` 级别日志（如角色权限校验失败、运行时/系统异常）
  - `logs/food-surveillance-debug.log`：仅 `DEBUG` 级别日志（如缓存命中、权限通过明细）
  - `logs/food-surveillance-trace.log`：仅 `TRACE` 级别日志
- **请求日志拦截器**：`LoggingInterceptor` 在 `WebMvcConfig` 中注册于 `JwtInterceptor` 之前，记录所有 HTTP 请求的方法、路径、客户端 IP、响应状态码和耗时（包括被 JWT 拦截的请求）。

---

## 十一、 机器学习模型独立训练与重新评估 (可选)

若需要重新训练模型或生成新的数据集：
```bash
cd ml_training
# 生成数据集
python generate_food_dataset.py

# 训练随机森林模型并自动同步权重到 Spring Boot
python train_food_hazard_model.py

# 查看评估报告与样例预测
python evaluate_model.py
```
训练脚本会自动更新 `src/main/resources/models/food_hazard_model_weights.json`，Java 后端无需修改任何代码即可自动热同步最新训练权重！
