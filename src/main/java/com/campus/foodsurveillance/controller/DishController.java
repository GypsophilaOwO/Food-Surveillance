package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.OwnerChange;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.dto.OcrIngredientMatchDTO;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.service.DishImportService;
import com.campus.foodsurveillance.vo.DishValidationResultVO;
import com.campus.foodsurveillance.vo.PageResultVO;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.service.FoodDishService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.lang.Nullable;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.*;

/**
 * 食品菜品及配方原料管理接口
 */
@Tag(name = "5. 食品菜品及配方原料管理", description = "食品档案、多原料配方关联、制作工艺维护及多表全息档案查询")
@RestController
@RequestMapping("/dish")
public class DishController {

    private final FoodDishService dishService;
    private final DishImportService dishImportService;

    public DishController(FoodDishService dishService) {
        this(dishService, null);
    }

    @Autowired
    public DishController(FoodDishService dishService, @Nullable DishImportService dishImportService) {
        this.dishService = dishService;
        this.dishImportService = dishImportService;
    }

    @Operation(summary = "查询食品菜品基础列表", description = "支持按所属商户档口ID及CN/US数据域筛选在售食品")
    @GetMapping("/list")
    public Result<List<FoodDish>> list(
            @Parameter(description = "所属商户/档口ID(可选)") @RequestParam(required = false) Long stallId,
            @Parameter(description = "数据域分区 (CN/US)(可选)") @RequestParam(required = false) String dataDomain) {
        return Result.success(dishService.listCached(stallId, dataDomain));
    }

    @Operation(summary = "查询食品详情及其配方明细", description = "获取单菜品基本信息、关联配方比例及对应成分特征库列表")
    @GetMapping("/{id}")
    public Result<Map<String, Object>> getDishDetail(@Parameter(description = "食品菜品ID", required = true) @PathVariable Long id) {
        Map<String, Object> detail = dishService.getDishDetailCached(id);
        if (detail == null) {
            return Result.error("菜品不存在");
        }
        return Result.success(detail);
    }

    @Operation(summary = "多表联查：食品全息档案及原料溯源查询", description = "【多表JOIN】联合食品、商户、配方关联、成分特征库四张表，支持按商户、分类、生鲜、数据域及关键字动态组合查询")
    @GetMapping("/detail-list")
    public Result<List<Map<String, Object>>> listDishDetails(
            @Parameter(description = "指定食品ID(可选)") @RequestParam(required = false) Long dishId,
            @Parameter(description = "指定商户档口ID(可选)") @RequestParam(required = false) Long stallId,
            @Parameter(description = "食品分类(热炒/凉拌菜/汤煲/饮品等)(可选)") @RequestParam(required = false) String category,
            @Parameter(description = "是否含生鲜原料(1:是, 0:否)(可选)") @RequestParam(required = false) Integer isRaw,
            @Parameter(description = "搜索关键字(菜品名/原料名/商户名)(可选)") @RequestParam(required = false) String keyword,
            @Parameter(description = "数据域分区 (CN/US)(可选)") @RequestParam(required = false) String dataDomain) {
        return dishService.listDishDetails(dishId, stallId, category, isRaw, keyword, dataDomain);
    }

    @Operation(summary = "真分页多表联查：食品全息档案与原料溯源", description = "MyBatis-Plus 物理分页联查，支持按成分ID、临床风控标签(HIGH_SODIUM/HIGH_PURINE/ALCOHOL/HIGH_POTASSIUM/HIGH_SUGAR/VITAMIN_K/CCP_HAZARD/GB_ALLERGEN)精准下钻")
    @GetMapping("/detail-page")
    public Result<PageResultVO<Map<String, Object>>> pageDishDetails(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "6") long size,
            @RequestParam(required = false) Long dishId,
            @RequestParam(required = false) Long stallId,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) Integer isRaw,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String dataDomain,
            @RequestParam(required = false) Long ingredientId,
            @RequestParam(required = false) String clinicalTag,
            @RequestParam(required = false) Integer status) {
        return Result.success(dishService.listDishDetailsPage(
                page, size, dishId, stallId, category, isRaw, keyword, dataDomain, ingredientId, clinicalTag, status));
    }

    @Operation(summary = "真分页查询菜品目录", description = "兼容大数据量点餐勾选与下拉检索（支持按档口、分类、CN/US域、关键字分页）")
    @GetMapping("/page")
    public Result<PageResultVO<FoodDish>> pageDishes(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "12") long size,
            @RequestParam(required = false) Long stallId,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) Integer status,
            @RequestParam(required = false) String dataDomain,
            @RequestParam(defaultValue = "false") boolean latest) {
        return Result.success(dishService.listDishesPage(page, size, stallId, category, keyword, status, dataDomain, latest));
    }

    @Operation(summary = "实时体检校验菜品草稿与自动估算营养", description = "提交前预览防瞎填红线错误、菜名与配方语义提醒、信息完整度打分、5项营养自动估算与后厨 CCP 红线")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/validate")
    public Result<DishValidationResultVO> validateDishDraft(
            @RequestBody DishCreateDTO dto,
            @RequestParam(required = false) Long editingDishId) {
        if (dto.getStallId() != null && !UserContext.canManageStall(dto.getStallId())) {
            return Result.error(403, "商户账号仅可校验本人所属档口的菜品");
        }
        return Result.success(dishService.validateDishDraft(dto, editingDishId));
    }

    @Operation(summary = "创建新食品并关联成分配方", description = "仅 ADMIN 或本人所属档口的 STALL_STAFF 可创建菜品；ADMIN 直接上架(status=1)，STALL_STAFF 提交进入待监管审核(status=2)")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/create")
    @OwnerChange(OwnerChange.Kind.DISH_CREATE)
    public Result<FoodDish> createDish(@Valid @RequestBody DishCreateDTO dto) {
        if (!UserContext.canManageStall(dto.getStallId())) {
            return Result.error(403, "商户账号仅可为本人所属档口新增菜品");
        }
        try {
            FoodDish dish = dishService.createDishWithIngredients(dto);
            String msg = Integer.valueOf(2).equals(dish.getStatus())
                    ? "菜品已提交，等待监管管理员审核通过后正式上架"
                    : "菜品创建及成分关联成功";
            return Result.success(msg, dish);
        } catch (AccessDeniedException e) {
            return Result.error(403, e.getMessage());
        } catch (ResourceNotFoundException e) {
            return Result.error(404, e.getMessage());
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        } catch (Exception e) {
            return Result.error("创建菜品失败: " + e.getMessage());
        }
    }

    @Operation(summary = "在线编辑菜品档案、营养值与配方成分", description = "仅 ADMIN 或本人所属档口的 STALL_STAFF 可编辑补录")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PutMapping("/{id}")
    @OwnerChange(OwnerChange.Kind.DISH_EDIT)
    public Result<FoodDish> updateDish(@PathVariable Long id, @Valid @RequestBody DishCreateDTO dto) {
        FoodDish existing = dishService.getById(id);
        if (existing == null) {
            return Result.error(404, "菜品不存在");
        }
        if (!UserContext.canManageStall(existing.getStallId())) {
            return Result.error(403, "无权编辑其他档口的菜品与配方");
        }
        if (dto.getStallId() != null && !UserContext.canManageStall(dto.getStallId())) {
            return Result.error(403, "无权将菜品划转至其他档口");
        }
        try {
            FoodDish updated = dishService.updateDishWithIngredients(id, dto);
            String msg = "STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())
                    && Integer.valueOf(2).equals(updated.getStatus())
                    ? "菜品与配方已更新并提交监管重新审核"
                    : "菜品与配方信息已更新";
            return Result.success(msg, updated);
        } catch (AccessDeniedException e) {
            return Result.error(403, e.getMessage());
        } catch (ResourceNotFoundException e) {
            return Result.error(404, e.getMessage());
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        } catch (Exception e) {
            return Result.error("更新菜品失败: " + e.getMessage());
        }
    }

    @Operation(summary = "切换菜品状态或执行监管审核上架", description = "状态值: 1=在售, 0=下架整顿, 2=待监管审核；待审核菜品仅 ADMIN 可批准上架(2->1)")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/{id}/status")
    @OwnerChange(OwnerChange.Kind.DISH_STATUS)
    public Result<Boolean> updateStatus(@PathVariable Long id, @RequestParam Integer status) {
        if (status == null || (status != 0 && status != 1 && status != 2)) {
            return Result.error(400, "状态值只能为 0(下架)、1(在售) 或 2(待监管审核)");
        }
        FoodDish existing = dishService.getById(id);
        if (existing == null) {
            return Result.error(404, "菜品不存在");
        }
        if (!UserContext.canManageStall(existing.getStallId())) {
            return Result.error(403, "无权操作其他档口的菜品状态");
        }
        boolean isStaff = "STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole());
        if (isStaff && status == 1 && Integer.valueOf(2).equals(existing.getStatus())) {
            return Result.error(403, "待监管审核的菜品仅允许监管管理员(ADMIN)批准上架");
        }
        if (isStaff && status == 1 && Integer.valueOf(0).equals(existing.getStatus())) {
            return Result.error(403, "已下架整顿的菜品恢复上架需提交监管审核(status=2)并由管理员批准");
        }
        boolean ok = dishService.updateStatusAndEvict(id, status);
        if (!ok) {
            return Result.error(404, "菜品不存在");
        }
        String msg = status == 1 ? "菜品已批准上架在售" : (status == 2 ? "已提交监管审核，待管理员核准上架" : "菜品已下架整顿");
        return Result.success(msg, true);
    }

    @Operation(summary = "OCR识图配料智能对齐成分特征库", description = "将包装配料表 OCR 识别出的配料名称与营养成分表自动映射为成分库ID与建菜草稿")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/match-ingredients")
    public Result<Map<String, Object>> matchIngredientsFromOcr(@RequestBody OcrIngredientMatchDTO dto) {
        if (dishImportService == null) {
            return Result.error(503, "菜品智能导入服务暂不可用");
        }
        return Result.success(dishImportService.matchIngredientsFromOcr(dto));
    }

    @Operation(summary = "下载标准 CSV 批量导菜模板 (UTF-8 BOM)", description = "兼容 Excel 直接打开无中文乱码，内置示例行与填写规范")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @GetMapping("/import-template")
    public ResponseEntity<byte[]> downloadCsvTemplate() {
        byte[] content = dishImportService != null
                ? dishImportService.generateCsvTemplate()
                : new byte[0];
        String encoded = URLEncoder.encode("FoodSurveillance_菜品批量导入模板.csv", StandardCharsets.UTF_8)
                .replace("+", "%20");
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename*=UTF-8''" + encoded)
                .contentType(MediaType.parseMediaType("text/csv; charset=UTF-8"))
                .body(content);
    }

    @Operation(summary = "CSV 批量导菜预检与防瞎填质检", description = "自动兼容 UTF-8 / GBK 编码，逐行对齐档口与原料并执行防瞎填校验与营养估算，不写库")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping(value = "/import-csv/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<Map<String, Object>> previewCsvImport(@RequestParam("file") MultipartFile file) {
        if (dishImportService == null) {
            return Result.error(503, "菜品批量导入服务暂不可用");
        }
        try {
            return Result.success(dishImportService.previewCsvImport(file));
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        }
    }

    @Operation(summary = "确认提交预检通过的 CSV 菜品批次", description = "ADMIN 直接上架(status=1)，STALL_STAFF 自动落入待监管审核(status=2)")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/import-csv/commit")
    @OwnerChange(OwnerChange.Kind.DISH_IMPORT)
    public Result<Map<String, Object>> commitCsvImport(@RequestBody List<DishCreateDTO> items) {
        if (dishImportService == null) {
            return Result.error(503, "菜品批量导入服务暂不可用");
        }
        try {
            return Result.success("批量导菜提交完成", dishImportService.commitCsvImport(items));
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        }
    }
}
