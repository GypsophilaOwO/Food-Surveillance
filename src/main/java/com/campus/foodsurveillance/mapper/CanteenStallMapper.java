package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.campus.foodsurveillance.model.CanteenStall;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface CanteenStallMapper extends BaseMapper<CanteenStall> {
    @Select("SELECT * FROM canteen_stall WHERE id = #{id} FOR UPDATE")
    CanteenStall lockForInspection(@Param("id") Long id);
}
