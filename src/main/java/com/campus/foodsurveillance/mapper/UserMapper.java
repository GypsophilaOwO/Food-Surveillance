package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.vo.HealthProfileSummaryVO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface UserMapper extends BaseMapper<User> {
    // Serialize profile writes on a row that exists even before the first profile is created.
    @Select("SELECT id FROM sys_user WHERE id=#{id} FOR UPDATE")
    Long lockAccount(Long id);

    @Select("""
            SELECT u.id, u.username, u.real_name AS realName, u.role, p.id IS NOT NULL AS hasProfile,
                   (SELECT COUNT(*) FROM user_health_member m WHERE m.owner_user_id=u.id) AS memberCount
              FROM sys_user u LEFT JOIN user_health_profile p ON p.user_id=u.id
             ORDER BY u.id
            """)
    List<HealthProfileSummaryVO> profileDirectory();
}
