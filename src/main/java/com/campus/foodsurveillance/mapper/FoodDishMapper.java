package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.campus.foodsurveillance.model.FoodDish;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;
import java.util.Map;

/**
 * 食品菜品数据访问层
 * 继承 BaseMapper 获得单表 CRUD，自定义多表联查 SQL 在 XML 中实现
 */
@Mapper
public interface FoodDishMapper extends BaseMapper<FoodDish> {

    /**
     * 多表联查：联合 food_dish（食品菜品）、canteen_stall（商户档口）、dish_ingredient_relation（原料关联）、food_ingredient（成分库）四张表
     * 动态条件查询食品全息档案及原料配比溯源信息
     *
     * @param dishId   食品ID (可选)
     * @param stallId  商户档口ID (可选)
     * @param category 食品分类 (可选)
     * @param isRaw    是否含生鲜原料 (1:是, 0:否) (可选)
     * @param keyword  关键字（食品名/原料名/商户名模糊检索）(可选)
     * @return 多表查询结果列表，列名以 AS 别名转为驼峰命名
     */
    List<Map<String, Object>> listDishDetails(
            @Param("dishId") Long dishId,
            @Param("stallId") Long stallId,
            @Param("category") String category,
            @Param("isRaw") Integer isRaw,
            @Param("keyword") String keyword
    );
}
