package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.model.FoodDish;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

@Mapper
public interface FoodDishMapper extends BaseMapper<FoodDish> {

    @Select("SELECT data_domain FROM canteen_stall WHERE id = #{stallId} LIMIT 1")
    String selectStallDomain(@Param("stallId") Long stallId);

    List<Map<String, Object>> listDishDetails(
            @Param("dishId") Long dishId,
            @Param("stallId") Long stallId,
            @Param("category") String category,
            @Param("isRaw") Integer isRaw,
            @Param("keyword") String keyword,
            @Param("dataDomain") String dataDomain
    );

    /**
     * 真分页主查询：按条件分页筛选去重后的 food_dish.id，避免多原料 JOIN 拆页问题
     */
    IPage<Long> selectMatchedDishIdsPage(
            Page<Long> page,
            @Param("dishId") Long dishId,
            @Param("stallId") Long stallId,
            @Param("category") String category,
            @Param("isRaw") Integer isRaw,
            @Param("keyword") String keyword,
            @Param("dataDomain") String dataDomain,
            @Param("ingredientId") Long ingredientId,
            @Param("clinicalTag") String clinicalTag,
            @Param("status") Integer status,
            @Param("matchedDishIds") List<Long> matchedDishIds
    );

    /**
     * 根据分页选中的菜品ID集合加载完整四表联查明细
     */
    List<Map<String, Object>> listDishDetailsByIds(@Param("dishIds") List<Long> dishIds);
}
