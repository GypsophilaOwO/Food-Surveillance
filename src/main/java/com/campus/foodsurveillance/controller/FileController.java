package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.service.FileStorageService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.Map;

@Slf4j
@Tag(name = "12. 文件管理", description = "图片上传、文件头魔数/分辨率安全校验与本地文件访问")
@RestController
@RequestMapping("/files")
@RequiredArgsConstructor
public class FileController {

    private final FileStorageService fileStorageService;

    @Operation(summary = "上传图片", description = "仅 ADMIN 或 STALL_STAFF 可上传；仅支持 JPG/JPEG/PNG/GIF，单文件最大 5MB。")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<Map<String, String>> upload(
            @Parameter(description = "待上传图片（JPG/JPEG/PNG/GIF，最大 5MB）",
                    schema = @Schema(type = "string", format = "binary"))
            @RequestPart("file") MultipartFile file) {
        try {
            FileStorageService.StoredImage saved = fileStorageService.validateAndStoreImage(file);
            return Result.success("上传成功", Map.of(
                    "url", saved.url(),
                    "filename", saved.filename()
            ));
        } catch (IllegalStateException e) {
            return Result.error(413, e.getMessage());
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        } catch (RuntimeException e) {
            log.error("保存上传文件失败", e);
            return Result.error(500, e.getMessage());
        }
    }
}
