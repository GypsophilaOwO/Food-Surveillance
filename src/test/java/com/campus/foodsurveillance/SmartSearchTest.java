package com.campus.foodsurveillance;

import com.campus.foodsurveillance.search.PinyinSupport;
import com.campus.foodsurveillance.search.SmartSearchMatcher;
import com.campus.foodsurveillance.search.SmartSearchMatcher.IndexedDoc;
import com.campus.foodsurveillance.search.SmartSearchMatcher.MatchHit;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;

@DisplayName("通用零硬编码智能检索引擎测试（拼音 / 跳字 / 方言俗称 / 中英跨语种）")
class SmartSearchTest {

    private static SmartSearchMatcher matcher;
    private static List<IndexedDoc> dishDocs;
    private static List<IndexedDoc> ingredientDocs;

    @BeforeAll
    static void setUp() {
        matcher = new SmartSearchMatcher();
        dishDocs = List.of(
                IndexedDoc.of(1L, "DISH", "番茄炒鸡蛋", "热炒 川湘家常热炒档 西红柿 鸡蛋", "川湘家常热炒档", "中餐", "CN"),
                IndexedDoc.of(3L, "DISH", "海鲜基围虾砂锅粥", "汤煲 潮汕海鲜砂锅粥档 海虾 大米", "潮汕海鲜砂锅粥档", "中餐", "CN"),
                IndexedDoc.of(5L, "DISH", "泰式生鲜三文鱼轻食沙拉", "凉拌菜 轻食沙拉与风味工坊 三文鱼刺身 生菜", "轻食沙拉与风味工坊", "中餐", "CN"),
                IndexedDoc.of(7L, "DISH", "香浓花生碎鲜奶茶", "饮品 轻食沙拉与风味工坊 花生碎 鲜牛奶 精制高果糖浆", "轻食沙拉与风味工坊", "中餐", "CN"),
                IndexedDoc.of(801L, "DISH", "Organic ricotta & spinach ravioli", "面点主食 进口烘焙谷物与麦片专柜 菠菜 奶酪", "进口烘焙谷物与麦片专柜", "进口", "US"),
                // 模拟未来全新新增的菜品（未在任何词典中硬编码菜名）
                IndexedDoc.of(9001L, "DISH", "川味宫保鸡丁", "热炒 新开川菜档 鸡胸肉 花生 辣椒", "新开川菜档", "中餐", "CN"),
                IndexedDoc.of(9002L, "DISH", "老家酸辣土豆丝", "热炒 农家小炒档 土豆 醋 辣椒", "农家小炒档", "中餐", "CN"),
                IndexedDoc.of(9003L, "DISH", "兰州手工牛肉拉面", "面点主食 兰州拉面档 牛肉 小麦面粉", "兰州拉面档", "中餐", "CN")
        );

        ingredientDocs = List.of(
                IndexedDoc.of(4L, "INGREDIENT", "亚硝酸钠", "食品添加剂 E250 护色剂 高钠 亚硝胺前体", "成分 · 食品添加剂", "E250", ""),
                IndexedDoc.of(101L, "INGREDIENT", "谷氨酸钠", "食品添加剂 E621 增味剂 鲜味剂", "成分 · 食品添加剂", "E621", ""),
                IndexedDoc.of(102L, "INGREDIENT", "苯甲酸钠", "食品添加剂 E211 防腐剂", "成分 · 食品添加剂", "E211", ""),
                IndexedDoc.of(103L, "INGREDIENT", "阿斯巴甜", "食品添加剂 E951 人工甜味剂 代糖", "成分 · 食品添加剂", "E951", ""),
                // 模拟未来新录入的生僻/新添加剂
                IndexedDoc.of(9010L, "INGREDIENT", "赤藓糖醇", "食品添加剂 天然甜味剂 零卡糖醇", "成分 · 食品添加剂", "", "")
        );
    }

    private static Set<Long> ids(List<MatchHit> hits) {
        return hits.stream().map(h -> h.doc().id()).collect(Collectors.toSet());
    }

    @Test
    @DisplayName("1. 动态全汉字拼音引擎应对任意全新中文词实时生成全拼与首字母")
    void testUniversalDynamicPinyin() {
        PinyinSupport.PinyinProfile p1 = PinyinSupport.analyze("亚硝酸钠");
        assertEquals("yaxiaosuanna", p1.primaryFull());
        assertEquals("yxsn", p1.primaryInitials());

        PinyinSupport.PinyinProfile p2 = PinyinSupport.analyze("川味宫保鸡丁");
        assertEquals("chuanweigongbaojiding", p2.primaryFull());
        assertEquals("cwgbjd", p2.primaryInitials());

        PinyinSupport.PinyinProfile p3 = PinyinSupport.analyze("赤藓糖醇");
        assertTrue(p3.primaryInitials().startsWith("c"));
        assertTrue(p3.primaryFull().contains("tangchun"));
    }

    @Test
    @DisplayName("2. 正式长菜名的部分字与跳字简称应通用命中")
    void testOrderedSubsequenceSkipChars() {
        assertTrue(ids(matcher.search("海鲜粥", dishDocs, null)).contains(3L));
        assertTrue(ids(matcher.search("三文鱼沙拉", dishDocs, null)).contains(5L));
        assertTrue(ids(matcher.search("花生奶茶", dishDocs, null)).contains(7L));
        assertTrue(ids(matcher.search("番茄蛋", dishDocs, null)).contains(1L));
        // 未来新菜品跳字检索
        assertTrue(ids(matcher.search("川味鸡丁", dishDocs, null)).contains(9001L));
        assertTrue(ids(matcher.search("兰州牛肉面", dishDocs, null)).contains(9003L));
    }

    @Test
    @DisplayName("3. 方言俗称与复合词根自动替换应自动适配现有及未来新菜品")
    void testDialectAndSynonymRootExpansion() {
        // 复合菜名方言词根替换：西红柿炒蛋 -> 番茄炒蛋 -> 番茄炒鸡蛋
        assertTrue(ids(matcher.search("西红柿炒蛋", dishDocs, null)).contains(1L));
        // 未来新菜品“老家酸辣土豆丝”自动支持方言“洋芋丝”“马铃薯丝”及方言拼音“yangyu”
        assertTrue(ids(matcher.search("洋芋丝", dishDocs, null)).contains(9002L));
        assertTrue(ids(matcher.search("马铃薯丝", dishDocs, null)).contains(9002L));
        assertTrue(ids(matcher.search("yangyu", dishDocs, null)).contains(9002L));

        // 专业添加剂学名支持俗称、功能类别与标点容错 E 编码
        assertTrue(ids(matcher.search("味精", ingredientDocs, null)).contains(101L));
        assertTrue(ids(matcher.search("weijing", ingredientDocs, null)).contains(101L));
        assertTrue(ids(matcher.search("防腐剂", ingredientDocs, null)).contains(102L));
        assertTrue(ids(matcher.search("代糖", ingredientDocs, null)).containsAll(Set.of(103L, 9010L)));
        assertTrue(ids(matcher.search("E-250", ingredientDocs, null)).contains(4L));
        assertTrue(ids(matcher.search("护色剂", ingredientDocs, null)).contains(4L));
    }

    @Test
    @DisplayName("4. 全拼与拼音首字母应自动命中菜品、档口及全新添加剂")
    void testPinyinFullAndInitials() {
        assertTrue(ids(matcher.search("yxs", ingredientDocs, null)).contains(4L));
        assertTrue(ids(matcher.search("yaxiaosuan", ingredientDocs, null)).contains(4L));
        assertTrue(ids(matcher.search("cxtc", ingredientDocs, null)).contains(9010L));
        assertTrue(ids(matcher.search("fqjd", dishDocs, null)).contains(1L));
        assertTrue(ids(matcher.search("swy", dishDocs, null)).contains(5L));
        assertTrue(ids(matcher.search("chaoshan", dishDocs, null)).contains(3L));
        assertTrue(ids(matcher.search("gbjd", dishDocs, null)).contains(9001L));
        assertTrue(ids(matcher.search("lanzhou", dishDocs, null)).contains(9003L));
    }

    @Test
    @DisplayName("5. 中英跨语种检索应支持搜中文找美方进口商品、搜英文找中餐")
    void testCrossLingualSearch() {
        assertTrue(ids(matcher.search("芝士", dishDocs, null)).contains(801L));
        assertTrue(ids(matcher.search("菠菜", dishDocs, "US")).contains(801L));
        assertTrue(ids(matcher.search("salmon", dishDocs, "CN")).contains(5L));
        assertTrue(ids(matcher.search("beef", dishDocs, "CN")).contains(9003L));
    }
}
