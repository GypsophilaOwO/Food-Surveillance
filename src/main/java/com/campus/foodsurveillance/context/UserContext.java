package com.campus.foodsurveillance.context;

/**
 * 用户上下文工具类
 * 基于 ThreadLocal 存储当前登录用户的 ID 与认证上下文信息，
 * 避免在业务方法和层级调用间层层透传参数，并在请求处理完毕后自动清理，防止内存泄漏。
 */
public class UserContext {

    private static final ThreadLocal<Long> userIdHolder = new ThreadLocal<>();
    private static final ThreadLocal<String> roleHolder = new ThreadLocal<>();
    private static final ThreadLocal<Long> stallIdHolder = new ThreadLocal<>();

    /**
     * 设置当前线程绑定的用户ID
     *
     * @param userId 登录用户ID
     */
    public static void setCurrentUserId(Long userId) {
        userIdHolder.set(userId);
    }

    /**
     * 获取当前线程绑定的用户ID
     *
     * @return 当前登录用户ID，若未登录或未认证则返回 null
     */
    public static Long getCurrentUserId() {
        return userIdHolder.get();
    }

    public static void setCurrentUserRole(String role) {
        roleHolder.set(role);
    }

    public static String getCurrentUserRole() {
        return roleHolder.get();
    }

    public static void setCurrentStallId(Long stallId) {
        stallIdHolder.set(stallId);
    }

    public static Long getCurrentStallId() {
        return stallIdHolder.get();
    }

    public static boolean isAdmin() {
        return "ADMIN".equalsIgnoreCase(getCurrentUserRole());
    }

    public static boolean isDemoReader() {
        return "DEMO_READER".equals(getCurrentUserRole());
    }

    /**
     * 判断当前登录上下文是否为目标用户本人或管理员（用于防 IDOR 横向越权校验）
     */
    public static boolean isSelf(Long targetUserId) {
        return targetUserId != null && targetUserId.equals(getCurrentUserId());
    }

    public static boolean isSelfOrAdmin(Long targetUserId) {
        Long currentUserId = getCurrentUserId();
        String currentRole = getCurrentUserRole();
        return currentUserId != null
                && (currentUserId.equals(targetUserId) || "ADMIN".equalsIgnoreCase(currentRole));
    }

    /**
     * 判断当前登录上下文是否有权管理目标档口（ADMIN 全局放行，STALL_STAFF 仅限本人绑定档口）
     */
    public static boolean canManageStall(Long targetStallId) {
        if (isAdmin()) {
            return true;
        }
        if (!"STALL_STAFF".equalsIgnoreCase(getCurrentUserRole())) {
            return false;
        }
        Long boundStallId = getCurrentStallId();
        return boundStallId != null && targetStallId != null && boundStallId.equals(targetStallId);
    }

    /**
     * 清理当前线程绑定的用户上下文数据，防止线程池复用造成污染
     */
    public static void clear() {
        userIdHolder.remove();
        roleHolder.remove();
        stallIdHolder.remove();
    }
}
