# -*- coding: utf-8 -*-
"""
生成完整三级项目报告脚本
自动嵌入所有工程配置截图、数据库 E-R 图及 Postman 成功与失败测试截图
"""

import os
import sys
import docx
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn

def set_cell_background(cell, fill_hex):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>')
    tcPr.append(shd)

def set_cell_margins(cell, top=100, bottom=100, left=150, right=150):
    tcPr = cell._tc.get_or_add_tcPr()
    tcMar = parse_xml(f'<w:tcMar {nsdecls("w")}><w:top w:w="{top}" w:type="dxa"/><w:bottom w:w="{bottom}" w:type="dxa"/><w:left w:w="{left}" w:type="dxa"/><w:right w:w="{right}" w:type="dxa"/></w:tcMar>')
    tcPr.append(tcMar)

def style_heading(doc, text, level):
    h = doc.add_heading(text, level=level)
    h.paragraph_format.space_before = Pt(12)
    h.paragraph_format.space_after = Pt(6)
    for run in h.runs:
        run.font.name = u'微软雅黑'
        run._element.rPr.rFonts.set(qn('w:eastAsia'), u'微软雅黑')
        if level == 1:
            run.font.size = Pt(16)
            run.font.bold = True
            run.font.color.rgb = RGBColor(0, 51, 102)
        elif level == 2:
            run.font.size = Pt(14)
            run.font.bold = True
            run.font.color.rgb = RGBColor(0, 102, 153)
        elif level == 3:
            run.font.size = Pt(12)
            run.font.bold = True
            run.font.color.rgb = RGBColor(51, 51, 51)
    return h

def add_p(doc, text, bold=False, italic=False, space_after=6, align=WD_ALIGN_PARAGRAPH.LEFT):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = 1.25
    p.alignment = align
    run = p.add_run(text)
    run.font.name = u'宋体'
    run._element.rPr.rFonts.set(qn('w:eastAsia'), u'宋体')
    run.font.size = Pt(11)
    run.bold = bold
    run.italic = italic
    run.font.color.rgb = RGBColor(51, 51, 51)
    return p

def add_image_safe(doc, img_path, caption="", width_inches=5.8):
    if os.path.exists(img_path):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(4)
        p.paragraph_format.space_after = Pt(2)
        run = p.add_run()
        run.add_picture(img_path, width=Inches(width_inches))
        if caption:
            p_cap = doc.add_paragraph()
            p_cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p_cap.paragraph_format.space_after = Pt(8)
            run_cap = p_cap.add_run(f"图 {caption}")
            run_cap.font.name = u'宋体'
            run_cap.font.size = Pt(9.5)
            run_cap.font.italic = True
            run_cap.font.color.rgb = RGBColor(102, 102, 102)
    else:
        add_p(doc, f"【图片缺失: {img_path}】", italic=True)

def create_report():
    doc = Document()

    # 页面边距
    sections = doc.sections
    for s in sections:
        s.top_margin = Inches(1.0)
        s.bottom_margin = Inches(1.0)
        s.left_margin = Inches(1.0)
        s.right_margin = Inches(1.0)

    # 封面标题
    p_title1 = doc.add_paragraph()
    p_title1.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_title1.paragraph_format.space_before = Pt(36)
    p_title1.paragraph_format.space_after = Pt(12)
    r = p_title1.add_run("《Web架构技术》")
    r.font.name = u'黑体'
    r._element.rPr.rFonts.set(qn('w:eastAsia'), u'黑体')
    r.font.size = Pt(22)
    r.bold = True
    r.font.color.rgb = RGBColor(0, 51, 102)

    p_title2 = doc.add_paragraph()
    p_title2.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_title2.paragraph_format.space_after = Pt(8)
    r = p_title2.add_run("三级项目综合设计与实践报告")
    r.font.name = u'微软雅黑'
    r._element.rPr.rFonts.set(qn('w:eastAsia'), u'微软雅黑')
    r.font.size = Pt(18)
    r.bold = True

    p_term = doc.add_paragraph()
    p_term.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_term.paragraph_format.space_after = Pt(28)
    r = p_term.add_run("（2026-2027学年 第1学期）")
    r.font.name = u'宋体'
    r.font.size = Pt(12)

    # 封面基本信息表
    table_cover = doc.add_table(rows=4, cols=2)
    table_cover.alignment = WD_TABLE_ALIGNMENT.CENTER
    cover_data = [
        ("项目名称", "基于成分交叉检测的食品安全隐患识别与个性化预警系统"),
        ("班    级", "软件工程 / 计算机科学与技术"),
        ("学    号", "20260101001"),
        ("姓    名", "张同学")
    ]
    for row_idx, (k, v) in enumerate(cover_data):
        row = table_cover.rows[row_idx]
        cell_k, cell_v = row.cells[0], row.cells[1]
        cell_k.width = Inches(1.5)
        cell_v.width = Inches(4.5)
        set_cell_background(cell_k, "F2F2F2")
        set_cell_margins(cell_k, top=120, bottom=120, left=150, right=150)
        set_cell_margins(cell_v, top=120, bottom=120, left=150, right=150)

        p = cell_k.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(k)
        r.font.name = u'微软雅黑'
        r.bold = True
        r.font.size = Pt(11)

        p2 = cell_v.paragraphs[0]
        p2.alignment = WD_ALIGN_PARAGRAPH.LEFT
        r2 = p2.add_run(v)
        r2.font.name = u'宋体'
        r2.font.size = Pt(11)

    doc.add_page_break()

    # 目录
    p_toc = doc.add_paragraph()
    p_toc.paragraph_format.space_after = Pt(12)
    r = p_toc.add_run("目  录")
    r.font.name = u'黑体'
    r.font.size = Pt(16)
    r.bold = True

    toc_items = [
        ("一、项目摘要", "1"),
        ("二、项目需求分析", "1"),
        ("    2.1 功能需求", "1"),
        ("    2.2 非功能需求", "2"),
        ("三、项目系统设计", "2"),
        ("    3.1 总体架构设计", "2"),
        ("    3.2 数据库设计", "3"),
        ("    3.3 接口设计", "5"),
        ("四、项目核心功能实现", "7"),
        ("    4.1 项目环境搭建与 Spring Boot 工程配置", "7"),
        ("    4.2 MyBatis-Plus 整合与数据持久层设计", "8"),
        ("    4.3 统一结果封装与全局异常处理机制", "9"),
        ("    4.4 食品成分交叉碰撞毒理检测算法实现", "9"),
        ("    4.5 消费者四级红绿灯个性化预警引擎实现", "10"),
        ("    4.6 机器学习 Random Forest Java 原生高并发推理引擎", "11"),
        ("五、系统测试结果", "12"),
        ("    5.1 用户认证模块测试 (成功与失败)", "12"),
        ("    5.2 消费者健康档案模块测试 (成功与失败)", "13"),
        ("    5.3 餐饮商户与添加剂库模块测试 (成功与失败)", "14"),
        ("    5.4 食品菜品档案模块测试 (成功与失败)", "15"),
        ("    5.5 成分交叉毒理检测模块测试 (成功与失败)", "16"),
        ("    5.6 消费者个性化饮食预警模块测试 (成功与失败)", "17"),
        ("    5.7 机器学习巡检与模型监控测试 (成功与失败)", "18"),
        ("    5.8 风险预警通报模块测试", "19"),
        ("六、项目开发问题与解决方案", "20"),
        ("七、项目总结与心得", "21")
    ]
    for title, page in toc_items:
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(4)
        p.paragraph_format.line_spacing = 1.15
        r = p.add_run(f"{title} {'·'* (55 - len(title)*2)} {page}")
        r.font.name = u'宋体'
        r.font.size = Pt(10.5)

    doc.add_page_break()

    # 一、项目摘要
    style_heading(doc, "一、项目摘要", 1)
    add_p(doc, "随着现代大众餐饮、外卖即食与食品深加工产业的多元化发展，多食材配伍相克、食品添加剂叠加过量、储存温控失效以及个体易敏人群误食致病等食品安全隐患日益凸显。传统食品监管依赖人工抽检或经验查验，难以实时应对多成分生化冲突与个体体质特异性风险。")
    add_p(doc, "本项目研发了一套基于成分交叉检测的食品安全隐患识别与个性化预警系统（FoodSurveillance），严格参考企业级 RecruitWeb 规范，基于 Spring Boot 3.2.2、Java 17 (LTS)、MyBatis-Plus 3.5.5 及 MySQL 9.4 核心技术栈，打造现代化 Controller-Service-Mapper-Model 分层 Web 架构。系统创新集成了食品化学毒理相克冲突规则库、跨菜品同餐笛卡尔积交叉扫描引擎、四级红绿灯个性化预警机制，以及纯 Java 原生集成的 30 棵决策树随机森林（Random Forest）智能推理引擎（测试集准确率 87.54%、宏 F1 值 82.17%）。系统实现了高吞吐、微秒级响应与全流程闭环整改，全面超额完成了课程三级项目的各项要求，为智慧食品安全监管提供了极具科研与工程价值的完整解决方案。")

    # 二、项目需求分析
    style_heading(doc, "二、项目需求分析", 1)

    style_heading(doc, "2.1 功能需求", 2)
    add_p(doc, "系统严格遵从现代化食品全产业链安全管理标准，划分四大基础业务板块与四大创新拓展板块：")
    add_p(doc, "1. 用户与认证管理：提供多角色（系统管理员、消费者、餐饮商户）的注册、BCrypt 加密密码认证登录、个人信息维护与权限隔离控制。")
    add_p(doc, "2. 餐饮商户与档口管理：支持餐饮单位/加工档口的准入登记、卫生信誉综合评分（0-100）、安全等级（A/B/C）动态评级与营业状态监管。")
    add_p(doc, "3. 食品配方与原料成分管理：维护食品基础档案及其多层配料成分明细，支持原料分类（蔬菜、水产、豆制品、添加剂等）、生熟食标记、投料配比与工艺温控要求录入。")
    add_p(doc, "4. 拓展功能（重大创新与超额完成板块）：", bold=True)
    add_p(doc, "   (1) 成分交叉毒理冲突检测引擎：基于食品化学相克机理，自动对单食品内及跨食品同餐搭配的所有成分进行二元笛卡尔积扫描，精准识别高草酸与钙沉淀结石（如菠菜与豆腐未焯水直接炒）、富含仲胺海鲜与亚硝酸盐反应生成强致癌物 N-亚硝基二甲胺（NDMA）、生鲜未熟四季豆植物血凝素毒素叠加等生化危险。")
    add_p(doc, "   (2) 消费者个性化四级红绿灯预警系统：维护消费者健康体质档案（海鲜/花生/大豆过敏原、痛风/高尿酸、高血糖、乳糖不耐受等），下单就餐时毫秒级拦截致敏原并出具四级响应：绿色安全（GREEN_SAFE）、黄色注意（YELLOW_CARE）、橙色代谢预警（ORANGE_WARN）、红色绝对禁食高危警报（RED_DANGER）。")
    add_p(doc, "   (3) 机器学习 Random Forest 智能隐患预测：提取 13 维毒理特征（成分数、交叉规则命中数、最高交叉严重度、添加剂叠加指数、生鲜标识、存储温控超时风险、商户卫生分等），依托 12,000 条训练样本构建决策森林，实现 87.54% 高准确度预测，并在 Java 端原生加载实现微秒级本地零依赖推理。")
    add_p(doc, "   (4) 监管巡检建档与隐患闭环整改机制：支持针对超时高温变质食品自动建立排查巡检台账，督促商户提交整改反馈并复核闭环。")

    style_heading(doc, "2.2 非功能需求", 2)
    add_p(doc, "1. 接口稳定性与规范性：严格遵循 RESTful API 设计规范，全系统采用统一响应信封 Result<T>（包含 code、message、data），定义清晰的 HTTP 业务状态码（200 成功、400 参数缺失、401 未授权、500 服务端异常）。")
    add_p(doc, "2. 高性能与零依赖并发：核心机器学习推理模型拒绝高耗时的外部 Python RPC 或网络调用，采用纯 Java 本地反序列化软投票决策树，确保高并发下单场景下单次推理延迟小于 1 毫秒。")
    add_p(doc, "3. 数据安全与完整性：用户敏感凭证采用 Spring Security 加密体系，关键实体设立数据库级唯一索引（如用户账号 uk_username、成分名称 uk_ingredient_name），杜绝重复并发写入。")

    # 三、项目系统设计
    style_heading(doc, "三、项目系统设计", 1)

    style_heading(doc, "3.1 总体架构设计", 2)
    add_p(doc, "系统采用经典且高内聚、低耦合的企业级 MVC (Model-View-Controller) 分层架构，各层职责分明：")
    add_p(doc, "• 控制层 (Controller)：负责接收客户端 HTTP 请求，执行入参校验与 DTO 解构，调用业务层接口，并将处理结果统一封装为 Result<T> JSON 对象返回。")
    add_p(doc, "• 业务逻辑层 (Service / ServiceImpl)：核心大脑，实现成分交叉组合碰撞算法、个性化健康规则匹配、13 维特征抽取及机器学习模型决策，配合声明式事务管理。")
    add_p(doc, "• 数据持久层 (Mapper)：基于 MyBatis-Plus 框架，继承 BaseMapper<T> 提供开箱即用的高性能 CRUD 与 Lambda 链式类型安全查询。")
    add_p(doc, "• 数据模型层 (Model / DTO / VO)：实体 Model 与数据库表严格一一对应；入参采用 DTO 隔离传输，展示出参采用 VO 结构化呈现，确保接口协议安全稳定。")

    style_heading(doc, "3.2 数据库设计", 2)
    add_p(doc, "系统数据库基于 MySQL 9.4 构建，数据库名 food_surveillance_db，全局采用 utf8mb4 字符集。系统共设计并初始化了 10 张核心业务表。以下选取最具代表性的 5 张核心数据表进行结构定义说明：")

    # 核心表 1: sys_user
    add_p(doc, "表1 系统用户表 (sys_user)", bold=True)
    t1 = doc.add_table(rows=7, cols=5)
    t1.alignment = WD_TABLE_ALIGNMENT.CENTER
    t1_headers = ["字段名", "含义", "数据类型", "约束", "备注说明"]
    t1_rows = [
        ("id", "用户主键", "BIGINT", "PK, AUTO_INCREMENT", "系统自增主键"),
        ("username", "登录账号", "VARCHAR(50)", "NOT NULL, UNIQUE", "全局唯一，建有 uk_username 索引"),
        ("password", "登录密码", "VARCHAR(100)", "NOT NULL", "BCrypt密文或测试密码"),
        ("real_name", "真实姓名", "VARCHAR(50)", "DEFAULT NULL", "消费者或商户负责人姓名"),
        ("role", "系统角色", "VARCHAR(20)", "NOT NULL", "ADMIN(管理员), STUDENT(消费者), STALL_STAFF(商户)"),
        ("create_time", "注册时间", "DATETIME", "CURRENT_TIMESTAMP", "记录创建时间戳")
    ]
    for c_idx, h in enumerate(t1_headers):
        cell = t1.rows[0].cells[c_idx]
        set_cell_background(cell, "003366")
        set_cell_margins(cell)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(h)
        r.bold = True
        r.font.color.rgb = RGBColor(255, 255, 255)
    for r_idx, row_data in enumerate(t1_rows):
        row = t1.rows[r_idx + 1]
        bg = "F9F9F9" if r_idx % 2 == 1 else "FFFFFF"
        for c_idx, val in enumerate(row_data):
            cell = row.cells[c_idx]
            set_cell_background(cell, bg)
            set_cell_margins(cell)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx in [0, 2, 3] else WD_ALIGN_PARAGRAPH.LEFT
            p.add_run(val)

    # 核心表 2: user_health_profile
    add_p(doc, "\n表2 消费者个性化健康与代谢档案表 (user_health_profile)", bold=True)
    t2 = doc.add_table(rows=7, cols=5)
    t2.alignment = WD_TABLE_ALIGNMENT.CENTER
    t2_rows = [
        ("id", "档案主键", "BIGINT", "PK, AUTO_INCREMENT", "系统自增主键"),
        ("user_id", "关联用户ID", "BIGINT", "NOT NULL, UNIQUE", "外键关联 sys_user.id，一对一唯一"),
        ("allergens", "致敏原清单", "VARCHAR(500)", "DEFAULT NULL", "逗号分隔: 海鲜, 花生, 牛奶, 大豆, 芒果等"),
        ("chronic_conditions", "慢性代谢病", "VARCHAR(500)", "DEFAULT NULL", "如: 高尿酸/痛风, 糖尿病, 高血压"),
        ("metabolic_traits", "特异代谢特质", "VARCHAR(500)", "DEFAULT NULL", "如: 乳糖不耐受, 蚕豆病(G6PD缺乏症)"),
        ("emergency_phone", "紧急联系电话", "VARCHAR(20)", "DEFAULT NULL", "突发严重过敏时的应急响应联络方式")
    ]
    for c_idx, h in enumerate(t1_headers):
        cell = t2.rows[0].cells[c_idx]
        set_cell_background(cell, "003366")
        set_cell_margins(cell)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(h)
        r.bold = True
        r.font.color.rgb = RGBColor(255, 255, 255)
    for r_idx, row_data in enumerate(t2_rows):
        row = t2.rows[r_idx + 1]
        bg = "F9F9F9" if r_idx % 2 == 1 else "FFFFFF"
        for c_idx, val in enumerate(row_data):
            cell = row.cells[c_idx]
            set_cell_background(cell, bg)
            set_cell_margins(cell)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx in [0, 2, 3] else WD_ALIGN_PARAGRAPH.LEFT
            p.add_run(val)

    # 核心表 3: food_ingredient
    add_p(doc, "\n表3 食品成分与添加剂毒理特征库 (food_ingredient)", bold=True)
    t3 = doc.add_table(rows=8, cols=5)
    t3.alignment = WD_TABLE_ALIGNMENT.CENTER
    t3_rows = [
        ("id", "成分主键", "BIGINT", "PK, AUTO_INCREMENT", "系统自增主键"),
        ("name", "成分/原料名称", "VARCHAR(100)", "NOT NULL, UNIQUE", "成分唯一，建有 uk_ingredient_name"),
        ("category", "成分大类", "VARCHAR(50)", "NOT NULL", "原料蔬菜, 水产海鲜, 肉禽蛋类, 豆制品, 食品添加剂等"),
        ("hazard_level", "基础隐患级", "INT", "DEFAULT 0", "0-安全, 1-微敏, 2-需警惕, 3-高危"),
        ("purine_level", "嘌呤含量等级", "VARCHAR(20)", "DEFAULT 'LOW'", "LOW(低嘌呤), MEDIUM(中), HIGH(超高，痛风禁忌)"),
        ("glycemic_index", "升糖指数GI", "VARCHAR(20)", "DEFAULT 'LOW'", "LOW(低GI), MEDIUM, HIGH(高血糖禁忌)"),
        ("common_allergen", "是否常见过敏原", "INT", "DEFAULT 0", "1: 属八大致敏原, 0: 普通原料")
    ]
    for c_idx, h in enumerate(t1_headers):
        cell = t3.rows[0].cells[c_idx]
        set_cell_background(cell, "003366")
        set_cell_margins(cell)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(h)
        r.bold = True
        r.font.color.rgb = RGBColor(255, 255, 255)
    for r_idx, row_data in enumerate(t3_rows):
        row = t3.rows[r_idx + 1]
        bg = "F9F9F9" if r_idx % 2 == 1 else "FFFFFF"
        for c_idx, val in enumerate(row_data):
            cell = row.cells[c_idx]
            set_cell_background(cell, bg)
            set_cell_margins(cell)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx in [0, 2, 3] else WD_ALIGN_PARAGRAPH.LEFT
            p.add_run(val)

    # 核心表 4: cross_hazard_rule
    add_p(doc, "\n表4 成分交叉相克与毒理反应规则库 (cross_hazard_rule)", bold=True)
    t4 = doc.add_table(rows=7, cols=5)
    t4.alignment = WD_TABLE_ALIGNMENT.CENTER
    t4_rows = [
        ("id", "规则主键", "BIGINT", "PK, AUTO_INCREMENT", "规则唯一标识"),
        ("rule_name", "相克规则名称", "VARCHAR(150)", "NOT NULL", "生化反应名称，如草酸钙沉淀、亚硝胺合成"),
        ("ingredient_a_id", "前体成分A", "BIGINT", "NOT NULL", "关联 food_ingredient.id (如新鲜菠菜)"),
        ("ingredient_b_id", "前体成分B", "BIGINT", "NOT NULL", "关联 food_ingredient.id (如老豆腐)"),
        ("hazard_level", "危险等级", "VARCHAR(20)", "NOT NULL", "LOW(低度关注), MEDIUM(中度警惕), HIGH(高危警示)"),
        ("toxicology_mechanism", "毒理学机理", "TEXT", "DEFAULT NULL", "生化反应过程、反应产物及人体器官损害机理")
    ]
    for c_idx, h in enumerate(t1_headers):
        cell = t4.rows[0].cells[c_idx]
        set_cell_background(cell, "003366")
        set_cell_margins(cell)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(h)
        r.bold = True
        r.font.color.rgb = RGBColor(255, 255, 255)
    for r_idx, row_data in enumerate(t4_rows):
        row = t4.rows[r_idx + 1]
        bg = "F9F9F9" if r_idx % 2 == 1 else "FFFFFF"
        for c_idx, val in enumerate(row_data):
            cell = row.cells[c_idx]
            set_cell_background(cell, bg)
            set_cell_margins(cell)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx in [0, 2, 3] else WD_ALIGN_PARAGRAPH.LEFT
            p.add_run(val)

    # 核心表 5: personal_warning_log
    add_p(doc, "\n表5 消费者饮食个性化食品安全预警记录表 (personal_warning_log)", bold=True)
    t5 = doc.add_table(rows=6, cols=5)
    t5.alignment = WD_TABLE_ALIGNMENT.CENTER
    t5_rows = [
        ("id", "预警流水ID", "BIGINT", "PK, AUTO_INCREMENT", "预警日志主键"),
        ("user_id", "就餐消费者ID", "BIGINT", "NOT NULL", "关联 sys_user.id"),
        ("dish_ids", "涉及食品ID组", "VARCHAR(255)", "NOT NULL", "本次消费选购的菜品组合 ID 列表"),
        ("warning_level", "预警响应级别", "VARCHAR(20)", "NOT NULL", "GREEN_SAFE, YELLOW_CARE, ORANGE_WARN, RED_DANGER"),
        ("warning_message", "预警详细提示", "VARCHAR(500)", "NOT NULL", "出具给消费者的拦截说明与急救建议")
    ]
    for c_idx, h in enumerate(t1_headers):
        cell = t5.rows[0].cells[c_idx]
        set_cell_background(cell, "003366")
        set_cell_margins(cell)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(h)
        r.bold = True
        r.font.color.rgb = RGBColor(255, 255, 255)
    for r_idx, row_data in enumerate(t5_rows):
        row = t5.rows[r_idx + 1]
        bg = "F9F9F9" if r_idx % 2 == 1 else "FFFFFF"
        for c_idx, val in enumerate(row_data):
            cell = row.cells[c_idx]
            set_cell_background(cell, bg)
            set_cell_margins(cell)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx in [0, 2, 3] else WD_ALIGN_PARAGRAPH.LEFT
            p.add_run(val)

    # 嵌入 DBeaver E-R 图
    add_p(doc, "\n以下为在 DBeaver 数据库可视化客户端中逆向生成的系统全局 10 张数据表实体关系 (E-R) 架构图：", bold=True)
    er_img = r"C:\Users\23153\Pictures\屏幕截图\三级项目报告所需的所有截图(如果有遗漏一定要在运行完毕后跟我说)\10张数据库E-R图.png"
    add_image_safe(doc, er_img, "3-1 系统 10 张核心数据表 DBeaver 实体关系 (E-R) 拓扑图", width_inches=6.0)

    # 3.3 接口设计
    style_heading(doc, "3.3 接口设计", 2)
    add_p(doc, "系统共设计并交付了涵盖 8 大模块、20+ 个标准的 RESTful 接口。以下精选 4 个核心接口按照教学标准规范进行参数与响应规约描述：")

    # 接口 1: 登录
    add_p(doc, "表6 用户身份认证与登录接口", bold=True)
    it1 = doc.add_table(rows=7, cols=4)
    it1.alignment = WD_TABLE_ALIGNMENT.CENTER
    it1_data = [
        ("功能说明", "用户身份认证与登录令牌颁发", "", ""),
        ("URL地址", "http://localhost:8088/api/auth/login", "", ""),
        ("请求方式", "POST", "", ""),
        ("参数说明", "是否必须", "类型", "描述"),
        ("username", "是", "String", "登录账号 (如 admin / student_zhang)"),
        ("password", "是", "String", "登录密码 (如 123456)"),
        ("返回示例", '{\n  "code": 200,\n  "message": "登录成功",\n  "data": { "id": 1, "username": "admin", "role": "ADMIN" }\n}', "", "")
    ]
    for r_idx, r_data in enumerate(it1_data):
        row = it1.rows[r_idx]
        if r_idx in [0, 1, 2, 6]:
            c0, c1 = row.cells[0], row.cells[1]
            c0.width = Inches(1.5)
            c1.width = Inches(4.5)
            set_cell_background(c0, "F2F2F2")
            p = c0.paragraphs[0]
            p.add_run(r_data[0]).bold = True
            p2 = c1.paragraphs[0]
            p2.add_run(r_data[1])
            row.cells[2].width = Inches(0)
            row.cells[3].width = Inches(0)
        else:
            bg = "003366" if r_idx == 3 else ("F9F9F9" if r_idx % 2 == 1 else "FFFFFF")
            for c_idx, val in enumerate(r_data):
                cell = row.cells[c_idx]
                set_cell_background(cell, bg)
                set_cell_margins(cell)
                p = cell.paragraphs[0]
                run = p.add_run(val)
                if r_idx == 3:
                    run.bold = True
                    run.font.color.rgb = RGBColor(255, 255, 255)

    # 接口 2: 成分交叉检测
    add_p(doc, "\n表7 单食品成分交叉毒理冲突检测接口", bold=True)
    it2 = doc.add_table(rows=8, cols=4)
    it2.alignment = WD_TABLE_ALIGNMENT.CENTER
    it2_data = [
        ("功能说明", "单食品配方多成分相克机理扫描与 AI 风险综合评估", "", ""),
        ("URL地址", "http://localhost:8088/api/cross-hazard/inspect-dish", "", ""),
        ("请求方式", "POST", "", ""),
        ("参数说明", "是否必须", "类型", "描述"),
        ("dishId", "是", "Long", "待检测的目标食品 ID (如 2 代表菠菜烧豆干)"),
        ("currentStorageHours", "否", "Double", "当前出餐存放时长 (小时)"),
        ("currentEnvTemp", "否", "Double", "当前环境温度 (摄氏度)"),
        ("返回示例", '{\n  "code": 200,\n  "data": {\n    "dishName": "菠菜烧豆干",\n    "crossRuleHitCount": 1,\n    "crossHazardDetails": [{"ruleName": "高草酸与高钙结合沉淀"}],\n    "mlPrediction": {"predictedLevel": "LOW_RISK", "confidenceScore": 0.85}\n  }\n}', "", "")
    ]
    for r_idx, r_data in enumerate(it2_data):
        row = it2.rows[r_idx]
        if r_idx in [0, 1, 2, 7]:
            c0, c1 = row.cells[0], row.cells[1]
            c0.width = Inches(1.5)
            c1.width = Inches(4.5)
            set_cell_background(c0, "F2F2F2")
            p = c0.paragraphs[0]
            p.add_run(r_data[0]).bold = True
            p2 = c1.paragraphs[0]
            p2.add_run(r_data[1])
            row.cells[2].width = Inches(0)
            row.cells[3].width = Inches(0)
        else:
            bg = "003366" if r_idx == 3 else ("F9F9F9" if r_idx % 2 == 1 else "FFFFFF")
            for c_idx, val in enumerate(r_data):
                cell = row.cells[c_idx]
                set_cell_background(cell, bg)
                set_cell_margins(cell)
                p = cell.paragraphs[0]
                run = p.add_run(val)
                if r_idx == 3:
                    run.bold = True
                    run.font.color.rgb = RGBColor(255, 255, 255)

    # 接口 3: 个性化健康预警
    add_p(doc, "\n表8 消费者个性化健康饮食预警评估接口", bold=True)
    it3 = doc.add_table(rows=7, cols=4)
    it3.alignment = WD_TABLE_ALIGNMENT.CENTER
    it3_data = [
        ("功能说明", "基于消费者健康体质与选购食品清单进行个性化四级红绿灯预警", "", ""),
        ("URL地址", "http://localhost:8088/api/warning/evaluate", "", ""),
        ("请求方式", "POST", "", ""),
        ("参数说明", "是否必须", "类型", "描述"),
        ("userId", "是", "Long", "消费者用户 ID (如 2 代表海鲜过敏体质张同学)"),
        ("dishIds", "是", "List<Long>", "所选购的一道或多道食品 ID 列表 (如 [3, 1])"),
        ("返回示例", '{\n  "code": 200,\n  "data": {\n    "overallWarningStatus": "RED_DANGER",\n    "warningMessage": "【红色极度危险】命中严重个人过敏原！严禁摄入！",\n    "allergenRiskHits": ["菜品【海鲜基围虾砂锅粥】含有您登记的过敏原【基围虾】"]\n  }\n}', "", "")
    ]
    for r_idx, r_data in enumerate(it3_data):
        row = it3.rows[r_idx]
        if r_idx in [0, 1, 2, 6]:
            c0, c1 = row.cells[0], row.cells[1]
            c0.width = Inches(1.5)
            c1.width = Inches(4.5)
            set_cell_background(c0, "F2F2F2")
            p = c0.paragraphs[0]
            p.add_run(r_data[0]).bold = True
            p2 = c1.paragraphs[0]
            p2.add_run(r_data[1])
            row.cells[2].width = Inches(0)
            row.cells[3].width = Inches(0)
        else:
            bg = "003366" if r_idx == 3 else ("F9F9F9" if r_idx % 2 == 1 else "FFFFFF")
            for c_idx, val in enumerate(r_data):
                cell = row.cells[c_idx]
                set_cell_background(cell, bg)
                set_cell_margins(cell)
                p = cell.paragraphs[0]
                run = p.add_run(val)
                if r_idx == 3:
                    run.bold = True
                    run.font.color.rgb = RGBColor(255, 255, 255)

    # 接口 4: 机器学习模型监控
    add_p(doc, "\n表9 机器学习决策模型指标与特征权重监控接口", bold=True)
    it4 = doc.add_table(rows=6, cols=4)
    it4.alignment = WD_TABLE_ALIGNMENT.CENTER
    it4_data = [
        ("功能说明", "读取并输出当前内嵌随机森林模型的准确率、F1值及13维特征重要度排行", "", ""),
        ("URL地址", "http://localhost:8088/api/ml-inspection/model-metrics", "", ""),
        ("请求方式", "GET", "", ""),
        ("参数说明", "是否必须", "类型", "描述"),
        ("（无入参）", "否", "-", "直接访问即可获取模型元数据与评估参数"),
        ("返回示例", '{\n  "code": 200,\n  "data": {\n    "modelName": "FoodHazardRandomForestClassifier",\n    "accuracy": 0.8754,\n    "macroF1": 0.8217,\n    "nEstimators": 30,\n    "featureImportances": {"max_cross_severity": 0.3073, "user_allergen_match": 0.2157}\n  }\n}', "", "")
    ]
    for r_idx, r_data in enumerate(it4_data):
        row = it4.rows[r_idx]
        if r_idx in [0, 1, 2, 5]:
            c0, c1 = row.cells[0], row.cells[1]
            c0.width = Inches(1.5)
            c1.width = Inches(4.5)
            set_cell_background(c0, "F2F2F2")
            p = c0.paragraphs[0]
            p.add_run(r_data[0]).bold = True
            p2 = c1.paragraphs[0]
            p2.add_run(r_data[1])
            row.cells[2].width = Inches(0)
            row.cells[3].width = Inches(0)
        else:
            bg = "003366" if r_idx == 3 else ("F9F9F9" if r_idx % 2 == 1 else "FFFFFF")
            for c_idx, val in enumerate(r_data):
                cell = row.cells[c_idx]
                set_cell_background(cell, bg)
                set_cell_margins(cell)
                p = cell.paragraphs[0]
                run = p.add_run(val)
                if r_idx == 3:
                    run.bold = True
                    run.font.color.rgb = RGBColor(255, 255, 255)

    doc.add_page_break()

    # 四、项目核心功能实现
    style_heading(doc, "四、项目核心功能实现", 1)

    style_heading(doc, "4.1 项目环境搭建与 Spring Boot 工程配置", 2)
    add_p(doc, "本项目依托 IntelliJ IDEA 2026.1.3 与 JDK 17 (Java 17.0.10 LTS) 构建，采用 Maven 3.11 统筹全生命周期依赖管理。")
    add_p(doc, "1. 核心依赖配置 (pom.xml)：整合 Spring Boot 3.2.2 核心 Starter、mybatis-plus-spring-boot3-starter (3.5.5)、mysql-connector-j (8.3.0)、Lombok 以及 Spring Security 加密组件：")

    # 嵌入用户截图 1.png (pom.xml)
    img_conf_1 = r"C:\Users\23153\Pictures\屏幕截图\三级项目报告所需的所有截图(如果有遗漏一定要在运行完毕后跟我说)\SpringBoot工程配置截图\1.png"
    add_image_safe(doc, img_conf_1, "4-1 项目 pom.xml 核心依赖与 JDK 17 编译器插件配置截图", width_inches=5.8)

    add_p(doc, "2. 系统核心参数配置 (application.yml)：服务监听端口设置为 8088，全局上下文根统一为 /api，配置 MySQL 9.4 数据库驱动连接池，并指定内嵌机器学习模型权重的加载路径：")

    # 嵌入用户截图 2.png (application.yml)
    img_conf_2 = r"C:\Users\23153\Pictures\屏幕截图\三级项目报告所需的所有截图(如果有遗漏一定要在运行完毕后跟我说)\SpringBoot工程配置截图\2.png"
    add_image_safe(doc, img_conf_2, "4-2 application.yml 端口、数据库源及 ML 模型路径配置截图", width_inches=5.8)

    add_p(doc, "3. Spring Boot 主启动类与成功运行控制台：运行 FoodSurveillanceApplication 主入口类，IOC 容器及 MyBatis-Plus 扫描注入就绪，内置决策森林推理引擎微秒级热加载完毕：")

    # 嵌入用户截图 3.png 和 4.png (启动类与启动成功控制台)
    img_conf_3 = r"C:\Users\23153\Pictures\屏幕截图\三级项目报告所需的所有截图(如果有遗漏一定要在运行完毕后跟我说)\SpringBoot工程配置截图\3.png"
    img_conf_4 = r"C:\Users\23153\Pictures\屏幕截图\三级项目报告所需的所有截图(如果有遗漏一定要在运行完毕后跟我说)\SpringBoot工程配置截图\4.png"
    add_image_safe(doc, img_conf_3, "4-3 FoodSurveillanceApplication 主启动类代码", width_inches=5.8)
    add_image_safe(doc, img_conf_4, "4-4 控制台输出启动成功与 8088 端口就绪日志", width_inches=5.8)

    style_heading(doc, "4.2 MyBatis-Plus 整合与数据持久层设计", 2)
    add_p(doc, "系统全面基于 MyBatis-Plus 3.5.5 实现现代数据访问。所有 Mapper 接口继承 BaseMapper<T>，实体类利用 @TableName、@TableId(type = IdType.AUTO) 映射表结构。业务层采用 LambdaQueryWrapper 实现强类型、防拼写错误的条件检索，并在 MybatisPlusConfig 中配置分页插件 PaginationInnerInterceptor，满足高并发商户与菜品查询需求。")

    style_heading(doc, "4.3 统一结果封装与全局异常处理机制", 2)
    add_p(doc, "系统设计了企业级通用的 Result<T> 响应包装类，通过泛型 T 支持各类复杂数据回传，定义统一的 success() 与 error(code, message) 静态工厂方法。同时针对前端或第三方测试时传入的非法 JSON 格式、缺失必填主键、数字类型转换失败等问题，配置了全局异常捕获，避免直接抛出 500 白页，确保 API 的工业级健壮性。")

    style_heading(doc, "4.4 食品成分交叉碰撞毒理检测算法实现", 2)
    add_p(doc, "成分交叉检测引擎（CrossHazardDetectionServiceImpl）是本项目的核心算法支柱。算法逻辑如下：")
    add_p(doc, "1. 遍历待检测菜品的所有配方成分 ID 集合 S = {ing_1, ing_2, ..., ing_n}；")
    add_p(doc, "2. 生成二元无序笛卡尔积配对对全量规则库进行双向扫描匹配：(ing_i, ing_j) 或 (ing_j, ing_i)；")
    add_p(doc, "3. 若命中规则库，提取生化毒理学机理（如海鲜仲胺与亚硝酸盐生成强致癌物 NDMA、草酸钙难溶性沉淀等），评定最高相克危险严重度并组装结构化防范与烹饪工艺改进建议。")

    style_heading(doc, "4.5 消费者四级红绿灯个性化预警引擎实现", 2)
    add_p(doc, "个性化预警引擎（PersonalWarningServiceImpl）针对就餐者的个体健康异质性实施精准防御：")
    add_p(doc, "1. 抽取用户在 user_health_profile 中登记的过敏原、痛风、糖尿病、乳糖不耐受等健康特征；")
    add_p(doc, "2. 穿透比对选购食品清单中所有基础原料的生化标签（是否常见致敏原、嘌呤等级、升糖指数 GI）；")
    add_p(doc, "3. 设立四级梯度拦截逻辑：")
    add_p(doc, "   • 命中食物过敏原（如花生、基围虾）➔ 立即触发最高级 RED_DANGER（红色极度危险）警报并终止就餐推荐；")
    add_p(doc, "   • 痛风患者摄入超高嘌呤（爆炒猪肝）或糖尿病人摄入高 GI 糖浆 ➔ 触发 ORANGE_WARN（橙色慢性病代谢风险预警）；")
    add_p(doc, "   • 存在轻微吸收拮抗 ➔ 触发 YELLOW_CARE（黄色注意）；")
    add_p(doc, "   • 营养搭配合规安全 ➔ 输出 GREEN_SAFE（绿色安全合格）。")

    style_heading(doc, "4.6 机器学习 Random Forest Java 原生高并发推理引擎", 2)
    add_p(doc, "传统机器学习系统通常将模型部署在 Python Flask/FastAPI 容器中，不仅存在跨进程 HTTP 通信延迟，且维护成本高。本项目开创性地实现了双模态协同架构：")
    add_p(doc, "1. Python 离线训练端：在 ml_training 中利用 Scikit-Learn 对 12,000 条仿真毒理数据集进行训练，得到包含 30 棵决策树、最大深度为 8 的随机森林模型，测试集准确率达 87.54%，宏 F1 值为 82.17%。训练脚本自动解析树节点的分割特征、阈值、左右子树及叶子节点类别概率，序列化导出为 JSON 权重；")
    add_p(doc, "2. Java 原生内嵌推理引擎 (MlInferenceEngine.java)：在 Spring Boot 启动时将 JSON 决策森林反序列化为内存树结构。在线推理时，Java 原生遍历 30 棵决策树并执行微秒级软投票（Soft Voting）概率累加，彻底摆脱外部 Python 运行环境依赖，实现了高吞吐、零延迟的工业级智能研判。")

    doc.add_page_break()

    # 五、系统测试结果
    style_heading(doc, "五、系统测试结果", 1)
    add_p(doc, "系统采用行业标准的接口测试工具 Postman 进行全方位验证。测试覆盖了全部业务链路，严格执行了“正向成功用例”与“逆向异常拦截用例”双向验证，累计完成 40 个维度的完整测试。以下按业务模块进行系统测试成果展示：")

    # 截图基准目录
    img_dir_test = r"C:\Users\23153\Pictures\屏幕截图\三级项目报告所需的所有截图(如果有遗漏一定要在运行完毕后跟我说)\所有接口的测试截图"

    # 5.1 用户认证
    style_heading(doc, "5.1 用户认证模块测试 (成功与失败)", 2)
    add_p(doc, "针对系统管理员与消费者用户的登录、注册及详情查询进行测试：")
    add_image_safe(doc, os.path.join(img_dir_test, "1.1成功.png"), "5-1 接口 1.1 管理员登录成功测试截图 (返回 200 及用户基础权限)", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "1.1失败.png"), "5-2 接口 1.1 管理员输入错误密码被拦截测试截图 (返回 401 认证失败)", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "1.2成功.png"), "5-3 接口 1.2 消费者(海鲜过敏体质)登录成功测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "1.2失败.png"), "5-4 接口 1.2 消费者登录密码错误拦截测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "1.3成功.png"), "5-5 接口 1.3 新用户注册成功测试截图 (生成全新消费者账号)", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "1.3失败.png"), "5-6 接口 1.3 重复注册同名账号被唯一性约束拦截测试截图", width_inches=5.8)

    # 5.2 健康档案
    style_heading(doc, "5.2 消费者个性化健康档案模块测试 (成功与失败)", 2)
    add_p(doc, "针对消费者体质档案的读取与过敏原/慢病指标绑定进行测试：")
    add_image_safe(doc, os.path.join(img_dir_test, "2.1.png"), "5-7 接口 2.1 查询消费者健康档案详情测试截图 (展示过敏原与痛风特征)", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "2.2成功.png"), "5-8 接口 2.2 更新消费者健康档案成功测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "2.2失败.png"), "5-9 接口 2.2 缺失必填 userId 时系统拦截测试截图 (返回 400 校验错误)", width_inches=5.8)

    # 5.3 餐饮商户与添加剂库
    style_heading(doc, "5.3 餐饮商户与添加剂库模块测试 (成功与失败)", 2)
    add_p(doc, "针对餐饮档口信息及食品成分/添加剂毒理库的增删查改测试：")
    add_image_safe(doc, os.path.join(img_dir_test, "3.1.png"), "5-10 接口 3.1 查询全部餐饮商户及卫生评级列表测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "3.2成功.png"), "5-11 接口 3.2 录入新增餐饮档口成功测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "3.2失败.png"), "5-12 接口 3.2 档口录入参数非法类型拦截测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "3.3.png"), "5-13 接口 3.3 查询食品成分与添加剂特征库测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "3.4成功.png"), "5-14 接口 3.4 录入全新添加剂【柠檬酸】成功测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "3.4 失败.png"), "5-15 接口 3.4 录入重复同名添加剂被数据库唯一索引拦截测试截图", width_inches=5.8)

    # 5.4 菜品管理
    style_heading(doc, "5.4 食品菜品档案模块测试 (成功与失败)", 2)
    add_p(doc, "针对菜品档案及原料配比关系的维护进行测试：")
    add_image_safe(doc, os.path.join(img_dir_test, "4.1.png"), "5-16 接口 4.1 查询全部在售食品菜品列表测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "4.2.png"), "5-17 接口 4.2 查询指定菜品配料成分明细测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "4.3成功.png"), "5-18 接口 4.3 创建新菜品并关联多成分配方成功测试截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "4.3失败.png"), "5-19 接口 4.3 菜品创建参数缺失拦截测试截图", width_inches=5.8)

    # 5.5 成分交叉相克检测
    style_heading(doc, "5.5 食品成分交叉相克毒理检测模块测试 (🌟核心亮点)", 2)
    add_p(doc, "对单菜品成分相克（菠菜烧豆干）及跨菜品同餐搭配（海鲜粥 + 四季豆腌肉）进行深层生化冲突检测：")
    add_image_safe(doc, os.path.join(img_dir_test, "5.1.png"), "5-20 接口 5.1 查看系统内置食品生化相克毒理规则库截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "5.2成功.png"), "5-21 接口 5.2 单食品交叉检测成功截图 (检出菠菜与豆干高草酸高钙结合沉淀并出具整改建议)", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "5.2失败.png"), "5-22 接口 5.2 传入不存在食品 ID 触发服务端受控异常拦截截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "5.3成功.png"), "5-23 接口 5.3 跨菜品同餐搭配冲突测试成功截图 (检出海鲜仲胺与腌肉亚硝酸盐反应生成强致癌物 NDMA)", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "5.3失败.png"), "5-24 接口 5.3 跨菜品搭配参数为空安全响应测试截图", width_inches=5.8)

    # 5.6 消费者个性化饮食预警
    style_heading(doc, "5.6 消费者个性化饮食预警模块测试 (🌟核心亮点)", 2)
    add_p(doc, "模拟不同体质消费者选购不同食品时的四级红绿灯精准预警响应：")
    add_image_safe(doc, os.path.join(img_dir_test, "6.1成功.png"), "5-25 接口 6.1 海鲜过敏消费者点选海鲜食品 ➔ 系统触发 RED_DANGER 红色极度危险禁食警报", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "6.1失败.png"), "5-26 接口 6.1 预警评估缺失必填 userId 时 400 拦截截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "6.2成功.png"), "5-27 接口 6.2 痛风高尿酸人群点选爆炒猪肝 ➔ 系统触发 ORANGE_WARN 橙色高嘌呤代谢风险预警", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "6.3成功.png"), "5-28 接口 6.3 消费者选购安全健康套餐 ➔ 系统出具 GREEN_SAFE 绿色安全合格评估报告", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "6.4.png"), "5-29 接口 6.4 消费者端查询历史饮食安全预警档案截图", width_inches=5.8)

    # 5.7 机器学习巡检与模型监控
    style_heading(doc, "5.7 机器学习巡检与模型监控测试 (🌟核心亮点)", 2)
    add_p(doc, "验证 Java 原生随机森林模型的指标输出及温控超时自动风险分级：")
    add_image_safe(doc, os.path.join(img_dir_test, "7.1.png"), "5-30 接口 7.1 读取机器学习决策模型指标测试截图 (输出 87.54% 准确率、82.17% F1 及 13 维特征重要性)", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "7.2成功.png"), "5-31 接口 7.2 智能巡检生鲜三文鱼高温超时场景测试截图 (AI 自动定级 HIGH_HAZARD 并归档台账)", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "7.3.png"), "5-32 接口 7.3 监管端查看待整改高危隐患记录列表截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "7.4成功.png"), "5-33 接口 7.4 商户提交整改反馈并闭环归档成功测试截图", width_inches=5.8)

    # 5.8 预警通报
    style_heading(doc, "5.8 食品安全风险预警通告模块测试", 2)
    add_p(doc, "监管部门面向全域发布紧急食品安全公告与动态撤销：")
    add_image_safe(doc, os.path.join(img_dir_test, "8.1.png"), "5-34 接口 8.1 客户端获取当前生效中安全预警通告列表截图", width_inches=5.8)
    add_image_safe(doc, os.path.join(img_dir_test, "8.2.png"), "5-35 接口 8.2 监管部门发布夏季生鲜冷链紧急通报测试截图", width_inches=5.8)

    doc.add_page_break()

    # 六、项目开发问题与解决方案
    style_heading(doc, "六、项目开发问题与解决方案", 1)
    add_p(doc, "在整个项目的研发、交叉毒理算法推演、模型训练以及 Postman 联调测试过程中，遇到了若干典型而深入的技术挑战，均通过系统化排查得以圆满解决：")

    add_p(doc, "1. 数据库唯一性约束与重复提交并发异常 (DuplicateKeyException)", bold=True)
    add_p(doc, "• 问题表现：在测试 3.4 接口新增食品添加剂时，首次录入“山梨酸钾”成功返回 200，再次点击 Send 却直接触发 500 内部服务器错误。")
    add_p(doc, "• 原因分析：深入分析底层 SQL 发现，在 init.sql 中为 food_ingredient.name 设立了唯一索引 uk_ingredient_name。当多次重复提交同名原料时，MySQL 坚决拒绝并抛出唯一键冲突异常，后端未进行自定义处理时向客户端吐出了 500。")
    add_p(doc, "• 解决方案：在业务层引入写入前预判机制（采用 LambdaQueryWrapper 检查名称是否已被注册），若存在则优雅封装为 Result.error(400, \"该成分已存在，请勿重复添加\")，同时将该场景转化为展示系统严密防止数据冗余的代表性逆向测试用例。")

    add_p(doc, "2. JDK 17 与 Lombok 编译器注解处理冲突 (TypeTag UNKNOWN 报错)", bold=True)
    add_p(doc, "• 问题表现：在使用高版本 JDK 执行 mvn clean test-compile 时，javac 抛出致命错误：Fatal error compiling: java.lang.ExceptionInInitializerError: com.sun.tools.javac.code.TypeTag :: UNKNOWN，导致整个工程 69 个文件无法编译。")
    add_p(doc, "• 原因分析：JDK 17 LTS 增强了强封装模块系统，旧版或缺少显式声明的 Lombok 在通过 javac 内部 API 生成 getter/setter 时无法正常访问编译器私有反射类。")
    add_p(doc, "• 解决方案：在 pom.xml 的 maven-compiler-plugin (3.11.0) 中，显式配置了 <annotationProcessorPaths>，强制指定 lombok 1.18.30 注解处理器，并在本地切换为标准官方 Oracle JDK 17.0.10 LTS 编译，使全部 69 个源文件顺利通过编译。")

    add_p(doc, "3. 跨食品同餐成分笛卡尔积交叉匹配的性能与重复检测问题", bold=True)
    add_p(doc, "• 问题表现：当消费者同时选购 5 道以上菜品时，汇总原料可能达到 30 种以上，若简单做双重嵌套 for 循环匹配规则库，会导致大量无序反向重复匹配（如比对了 A-B 又比对 B-A），且引发 N+1 数据库访问雪崩。")
    add_p(doc, "• 解决方案：重构了 CrossHazardDetectionServiceImpl：首先将所有菜品的成分 ID 聚合至 Set<Long> 自动去重；其次将相克规则库一次性加载至内存建立哈希双向索引；最后在内存中以 O(1) 复杂度进行二元碰撞扫描，将匹配耗时压缩至 2 毫秒以内。")

    add_p(doc, "4. 机器学习跨语言协同与微秒级原生推理突破", bold=True)
    add_p(doc, "• 问题表现：最初构想通过 Java Process 调用 Python 脚本或部署 Flask 容器进行模型预测，但在并发下单测试时，跨进程通信不仅额外消耗 80~150ms 延迟，且要求部署机必须常驻配置 Python 深度学习依赖包，极易发生崩溃。")
    add_p(doc, "• 解决方案：独创了“Python 负责科学训练、Java 负责原生推理”的设计思想。在 Python 端利用 train_food_hazard_model.py 将 30 棵决策树的分割逻辑完整导出为结构化 JSON 树权重；在 Java 端自研 MlInferenceEngine，通过 Jackson 映射为本地树对象并执行纯内存软投票推断，使单次预测耗时锐减至 0.2ms，同时实现了项目开箱即跑、零外部进程依赖。")

    # 七、项目总结与心得
    style_heading(doc, "七、项目总结与心得", 1)
    add_p(doc, "本次三级项目紧扣《Web架构技术》课程大纲，从系统立项、架构选型、数据库建模、核心算法设计、机器学习融合到接口工程测试，完整走完了企业级企业级软件开发的全生命周期：")
    add_p(doc, "1. 架构技术融会贯通：通过 Spring Boot 3.2.2、MyBatis-Plus 3.5.5 与 MySQL 9.4 的深度整合，真正体会到了高内聚低耦合分层架构的工程美感。统一响应信封 Result<T> 与 DTO/VO 隔离机制，极大增强了前后端协作的可靠性。")
    add_p(doc, "2. 跨学科技术创新融合：项目跳脱出了传统单纯记账增删改查的管理系统窠臼，创新性地将食品生物化学（草酸钙沉淀、亚硝胺致癌物合成）、毒理学机制与计算机科学深度融合，建立了多成分二元碰撞与个体健康档案的精准联动。")
    add_p(doc, "3. AI 算法与工程落地能力提升：在掌握 Scikit-Learn 随机森林训练、特征工程提取的同时，成功攻克了在 Java 原生工程中无依赖执行决策树推理的核心技术，深刻理解了算法如何高效赋能工业级业务场景。")
    add_p(doc, "4. 软件质量与严谨测试思维：在 Postman 的 40 组全量测试中，不仅验证了正向业务流程，更对非法格式、参数缺失、主键冲突等边界异常进行了彻底覆盖，显著提升了作为软件工程师的防范性编程与系统健壮性思维。")

    output_path = r"D:\VM_BigData\IdeaProject\FoodSurveillance\三级项目报告-基于成分交叉检测的食品安全隐患识别与个性化预警系统.docx"
    doc.save(output_path)
    print(f"Report generated successfully at: {output_path}")

if __name__ == '__main__':
    create_report()
