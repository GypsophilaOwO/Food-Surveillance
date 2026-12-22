package com.campus.foodsurveillance.config;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.trace.IncidentRehearsal;
import com.campus.foodsurveillance.trace.TraceCommand.Ledger;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import com.campus.foodsurveillance.service.SiteAccounts;
import org.springframework.stereotype.Component;


/** Only the dedicated public schema may be initialized. The development DB is never migrated here. */
@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "food.public-site", havingValue = "true")
public class PublicSiteCatalog {
    private final JdbcTemplate database;
    private final IncidentRehearsal examples;
    private final SiteAccounts accounts;

    @PostConstruct
    void initialize() {
        Integer valid = database.queryForObject("""
                SELECT IF(SUBSTRING_INDEX(CURRENT_USER(),'@',1) = 'fs_public'
                  AND (SELECT COUNT(*) FROM sys_user WHERE role='ADMIN')=1
                  AND EXISTS(SELECT 1 FROM sys_user WHERE id=1 AND username='admin' AND role='ADMIN')
                  AND EXISTS(SELECT 1 FROM sys_user WHERE id=2 AND username='student_zhang'),1,0)
                """, Integer.class);
        if (!Integer.valueOf(1).equals(valid)) throw new IllegalStateException("需要独立的公开站点数据库");
        accounts.configureOwner();
        // Disable initial example logins without changing any account registered on the site.
        database.update("""
                UPDATE sys_user SET password='!' WHERE id BETWEEN 2 AND 6 AND password <> '!'
                  AND username IN ('student_zhang','teacher_li','stall_wang','stall_chen','stall_lin')
                """);
        try {
            UserContext.setCurrentUserId(1L);
            UserContext.setCurrentUserRole("ADMIN");
            examples.install(Ledger.DEMO);
        } finally {
            UserContext.clear();
        }
    }
}
