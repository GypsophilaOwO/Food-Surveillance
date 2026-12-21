package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.vo.HealthProfileSummaryVO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface UserMapper extends BaseMapper<User> {
    record SiteAccess(String role, Long stallId, boolean suspended, long version, boolean touchDue) {}

    // Only used by the public interceptor. One indexed lookup per authenticated request.
    @Select("""
            SELECT u.role, u.stall_id AS stallId, IFNULL(a.suspended,0) AS suspended,
                   IFNULL(a.access_version,0) AS version,
                   (a.last_active_at IS NULL OR a.last_active_at <= NOW(3) - INTERVAL 30 SECOND) AS touchDue
              FROM sys_user u LEFT JOIN site_account_state a ON a.user_id=u.id
             WHERE u.id=#{id}
            """)
    SiteAccess siteAccess(long id);

    @Insert("""
            INSERT INTO site_account_state(user_id,last_active_at) VALUES(#{id},NOW(3))
            ON DUPLICATE KEY UPDATE last_active_at=IF(
              suspended=0 AND access_version=#{version}
              AND (last_active_at IS NULL OR last_active_at <= NOW(3) - INTERVAL 30 SECOND),
              NOW(3), last_active_at)
            """)
    void touchActivity(@Param("id") long id, @Param("version") long version);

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
