package com.campus.foodsurveillance.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.HealthMemberDTO;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.mapper.UserHealthMemberMapper;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.model.UserHealthMember;
import com.campus.foodsurveillance.model.UserHealthProfile;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

/**
 * 消费者个性化健康档案与多成员家庭档案接口
 */
@Slf4j
@Tag(name = "2. 消费者个性化健康档案", description = "就餐者致敏原清单、慢病代谢指标、常用药及同账号多成员家庭档案管理")
@RestController
@RequestMapping("/health-profile")
public class HealthProfileController {

    private static final long MAX_MEMBERS_PER_NON_ADMIN = 10L;

    private final UserHealthProfileService healthProfileService;
    private final UserHealthMemberMapper memberMapper;
    private final UserMapper userMapper;
    private final ObjectMapper objectMapper = new ObjectMapper();

    private volatile Map<String, Object> cachedDiseaseCatalog;

    public HealthProfileController(UserHealthProfileService healthProfileService) {
        this(healthProfileService, null, null);
    }

    @Autowired
    public HealthProfileController(
            UserHealthProfileService healthProfileService,
            UserHealthMemberMapper memberMapper,
            UserMapper userMapper) {
        this.healthProfileService = healthProfileService;
        this.memberMapper = memberMapper;
        this.userMapper = userMapper;
    }

    @Operation(summary = "查询消费者健康档案", description = "仅本人或 ADMIN 可查看，防止跨用户隐私越权")
    @GetMapping("/{userId}")
    public Result<UserHealthProfile> getProfile(@Parameter(description = "关联用户主键ID", required = true) @PathVariable Long userId) {
        if (!UserContext.isSelfOrAdmin(userId)) {
            return Result.error(403, "无权访问其他用户的个人健康档案");
        }
        UserHealthProfile profile = healthProfileService.getByUserId(userId);
        return Result.success(profile);
    }

    @Operation(summary = "保存或更新健康档案", description = "仅本人或 ADMIN 可更新致敏原、慢病、常用药与紧急联系人（防止保存全空白无效档案）")
    @PostMapping("/save")
    public Result<UserHealthProfile> saveOrUpdate(@Valid @RequestBody HealthProfileDTO dto) {
        if (dto.getUserId() == null) {
            return Result.error(400, "用户ID不能为空");
        }
        if (!UserContext.isSelfOrAdmin(dto.getUserId())) {
            return Result.error(403, "无权修改其他用户的个人健康档案");
        }
        if (isAllBlank(dto.getAllergens(), dto.getChronicConditions(), dto.getMetabolicTraits(),
                dto.getCurrentMedications(), dto.getDietaryPreference(),
                dto.getEmergencyContact(), dto.getEmergencyPhone())) {
            return Result.error(400, "请至少勾选或填写一项健康档案信息后再保存");
        }
        UserHealthProfile profile = healthProfileService.saveOrUpdateProfile(dto);
        return Result.success("健康档案更新成功", profile);
    }

    @Operation(summary = "清空/删除个人主健康档案", description = "仅本人或 ADMIN 可清空对应用户的主健康档案")
    @DeleteMapping("/{userId}")
    public Result<Void> deleteProfile(@PathVariable Long userId) {
        if (!UserContext.isSelfOrAdmin(userId)) {
            return Result.error(403, "无权清空其他用户的个人健康档案");
        }
        healthProfileService.deleteByUserId(userId);
        return Result.success("健康档案已清空", null);
    }

    @Operation(summary = "查询同账号多成员/家庭关怀健康档案列表", description = "支持本人或 ADMIN 查看名下全部家庭成员健康档案")
    @GetMapping("/members")
    public Result<List<UserHealthMember>> listMembers(@RequestParam(required = false) Long userId) {
        Long targetUserId = userId != null ? userId : UserContext.getCurrentUserId();
        if (targetUserId == null) {
            return Result.error(401, "请先登录后查看家庭成员档案");
        }
        if (!UserContext.isSelfOrAdmin(targetUserId)) {
            return Result.error(403, "无权查看其他用户的家庭成员档案");
        }
        if (memberMapper == null) {
            return Result.success(Collections.emptyList());
        }
        List<UserHealthMember> members = memberMapper.selectList(
                new LambdaQueryWrapper<UserHealthMember>()
                        .eq(UserHealthMember::getOwnerUserId, targetUserId)
                        .orderByAsc(UserHealthMember::getId));
        return Result.success(members);
    }

    @Operation(summary = "新增或更新家庭成员/关怀对象健康档案", description = "支持在同一账号下为家人/父母/子女创建多份独立健康档案")
    @PostMapping("/member/save")
    public Result<UserHealthMember> saveMember(@Valid @RequestBody HealthMemberDTO dto) {
        if (memberMapper == null) {
            return Result.error(500, "多成员档案模块尚未初始化");
        }
        Long ownerId = dto.getOwnerUserId() != null ? dto.getOwnerUserId() : UserContext.getCurrentUserId();
        if (ownerId == null) {
            return Result.error(401, "请先登录后再创建成员档案");
        }
        if (!UserContext.isSelfOrAdmin(ownerId)) {
            return Result.error(403, "无权操作其他账号下的家庭成员档案");
        }
        if (isAllBlank(dto.getAllergens(), dto.getChronicConditions(), dto.getMetabolicTraits(),
                dto.getCurrentMedications(), dto.getDietaryPreference(),
                dto.getEmergencyContact(), dto.getEmergencyPhone())) {
            return Result.error(400, "请至少为该成员勾选或填写一项过敏原、慢病、用药或偏好信息");
        }

        if (dto.getId() != null) {
            UserHealthMember existing = memberMapper.selectById(dto.getId());
            if (existing == null) {
                return Result.error(404, "成员档案不存在: " + dto.getId());
            }
            if (!UserContext.isSelfOrAdmin(existing.getOwnerUserId())) {
                return Result.error(403, "无权修改该成员档案");
            }
            existing.setMemberName(dto.getMemberName().trim());
            existing.setRelation(dto.getRelation() != null && !dto.getRelation().isBlank() ? dto.getRelation().trim() : "家庭成员");
            existing.setAllergens(dto.getAllergens());
            existing.setChronicConditions(dto.getChronicConditions());
            existing.setMetabolicTraits(dto.getMetabolicTraits());
            existing.setCurrentMedications(dto.getCurrentMedications());
            existing.setDietaryPreference(dto.getDietaryPreference());
            existing.setEmergencyContact(dto.getEmergencyContact());
            existing.setEmergencyPhone(dto.getEmergencyPhone());
            existing.setUpdateTime(LocalDateTime.now());
            memberMapper.updateById(existing);
            return Result.success("成员健康档案已更新", existing);
        } else {
            if (!UserContext.isAdmin()) {
                long existingCount = memberMapper.selectCount(
                        new LambdaQueryWrapper<UserHealthMember>()
                                .eq(UserHealthMember::getOwnerUserId, ownerId));
                if (existingCount >= MAX_MEMBERS_PER_NON_ADMIN) {
                    return Result.error(400,
                            "普通账号最多可创建 " + MAX_MEMBERS_PER_NON_ADMIN + " 份家庭成员健康档案，如需新增请先删除不再使用的档案");
                }
            }
            UserHealthMember created = UserHealthMember.builder()
                    .ownerUserId(ownerId)
                    .memberName(dto.getMemberName().trim())
                    .relation(dto.getRelation() != null && !dto.getRelation().isBlank() ? dto.getRelation().trim() : "家庭成员")
                    .allergens(dto.getAllergens())
                    .chronicConditions(dto.getChronicConditions())
                    .metabolicTraits(dto.getMetabolicTraits())
                    .currentMedications(dto.getCurrentMedications())
                    .dietaryPreference(dto.getDietaryPreference())
                    .emergencyContact(dto.getEmergencyContact())
                    .emergencyPhone(dto.getEmergencyPhone())
                    .updateTime(LocalDateTime.now())
                    .build();
            memberMapper.insert(created);
            return Result.success("成员健康档案已创建", created);
        }
    }

    @Operation(summary = "删除家庭成员健康档案", description = "仅档案归属用户本人或 ADMIN 可删除")
    @DeleteMapping("/member/{memberId}")
    public Result<Void> deleteMember(@PathVariable Long memberId) {
        if (memberMapper == null) {
            return Result.error(500, "多成员档案模块尚未初始化");
        }
        UserHealthMember existing = memberMapper.selectById(memberId);
        if (existing == null) {
            return Result.error(404, "成员档案不存在");
        }
        if (!UserContext.isSelfOrAdmin(existing.getOwnerUserId())) {
            return Result.error(403, "无权删除其他账号下的成员档案");
        }
        memberMapper.deleteById(memberId);
        return Result.success("成员健康档案已删除", null);
    }

    @Operation(summary = "管理员动态获取全站注册用户与健康档案摘要", description = "仅 ADMIN 可调用，取代硬编码测试用户列表，实时联动新注册用户")
    @RequireRole({"ADMIN"})
    @GetMapping("/admin/users")
    public Result<List<Map<String, Object>>> listAllUsersWithProfileSummary() {
        if (userMapper == null) {
            return Result.success(Collections.emptyList());
        }
        List<User> users = userMapper.selectList(
                new LambdaQueryWrapper<User>().orderByAsc(User::getId));
        List<UserHealthProfile> profiles = healthProfileService.list();
        Map<Long, UserHealthProfile> profileMap = profiles.stream()
                .filter(p -> p.getUserId() != null)
                .collect(Collectors.toMap(UserHealthProfile::getUserId, p -> p, (a, b) -> a));

        Map<Long, Long> memberCounts = new HashMap<>();
        if (memberMapper != null) {
            for (UserHealthMember m : memberMapper.selectList(null)) {
                memberCounts.merge(m.getOwnerUserId(), 1L, Long::sum);
            }
        }

        List<Map<String, Object>> result = new ArrayList<>();
        for (User u : users) {
            UserHealthProfile p = profileMap.get(u.getId());
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", u.getId());
            item.put("username", u.getUsername());
            item.put("realName", u.getRealName());
            item.put("role", u.getRole());
            item.put("hasProfile", p != null);
            item.put("allergens", p != null ? p.getAllergens() : null);
            item.put("chronicConditions", p != null ? p.getChronicConditions() : null);
            item.put("currentMedications", p != null ? p.getCurrentMedications() : null);
            item.put("memberCount", memberCounts.getOrDefault(u.getId(), 0L));
            result.add(item);
        }
        return Result.success(result);
    }

    @Operation(summary = "获取标准慢性病与特殊人群标签目录 (ICD-10)", description = "基于国家慢病防治指南与 ICD-10 目录提供前端一键勾选慢病标签")
    @GetMapping("/disease-catalog")
    public Result<Map<String, Object>> getDiseaseCatalog() {
        if (cachedDiseaseCatalog == null) {
            cachedDiseaseCatalog = loadDiseaseCatalog();
        }
        return Result.success(cachedDiseaseCatalog);
    }

    private Map<String, Object> loadDiseaseCatalog() {
        Map<String, Object> out = new LinkedHashMap<>();
        List<String> quickPresets = List.of(
                "高血压", "2型糖尿病", "痛风/高尿酸", "高脂血症", "冠心病",
                "慢性肾病", "肾结石", "脂肪肝", "胃溃疡/慢性胃炎", "甲亢", "哮喘", "孕妇/哺乳"
        );
        List<String> traitPresets = List.of("乳糖不耐受", "蚕豆病(G6PD缺乏症)", "苯丙酮尿症(PKU)", "麸质不耐受(乳糜泻)");
        out.put("quickPresets", quickPresets);
        out.put("traitPresets", traitPresets);

        try {
            Path p = Path.of("dl_service/data/external/gb2760_ref/common_diseases.json");
            if (Files.exists(p)) {
                Map<String, Object> raw = objectMapper.readValue(
                        Files.readString(p), new TypeReference<Map<String, Object>>() {});
                out.put("meta", raw.get("_meta"));
                out.put("categories", raw.get("categories"));
                return out;
            }
        } catch (Exception e) {
            log.warn("读取 common_diseases.json 失败，使用内置标准慢病目录: {}", e.getMessage());
        }

        // 内置兜底目录
        out.put("categories", List.of(
                Map.of("code", "CIRC", "name", "心血管系统", "diseases", List.of(
                        Map.of("name", "高血压", "icd10", "I10", "note", "需控钠减盐"),
                        Map.of("name", "冠心病", "icd10", "I25", "note", "需低饱和脂肪"),
                        Map.of("name", "高脂血症", "icd10", "E78", "note", "需低脂控胆固醇")
                )),
                Map.of("code", "ENDO", "name", "内分泌代谢", "diseases", List.of(
                        Map.of("name", "2型糖尿病", "icd10", "E11", "note", "需控糖低GI"),
                        Map.of("name", "痛风", "icd10", "M10", "note", "需低嘌呤禁啤酒海鲜"),
                        Map.of("name", "甲亢", "icd10", "E05", "note", "需低碘饮食")
                )),
                Map.of("code", "DIGEST", "name", "消化与泌尿", "diseases", List.of(
                        Map.of("name", "胃溃疡", "icd10", "K25", "note", "避免辛辣酒精刺激"),
                        Map.of("name", "脂肪肝", "icd10", "K76", "note", "需低脂戒酒"),
                        Map.of("name", "慢性肾病", "icd10", "N18", "note", "需控钠控钾控磷"),
                        Map.of("name", "肾结石", "icd10", "N20", "note", "需控高草酸食材")
                ))
        ));
        return out;
    }

    private boolean isAllBlank(String... values) {
        if (values == null) return true;
        for (String v : values) {
            if (v != null && !v.trim().isEmpty() && !"无".equals(v.trim())) {
                return false;
            }
        }
        return true;
    }
}
