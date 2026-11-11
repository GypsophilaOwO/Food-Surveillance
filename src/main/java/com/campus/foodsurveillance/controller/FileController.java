package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Slf4j
@Tag(name = "文件管理", description = "图片上传与本地文件访问")
@RestController
@RequestMapping("/files")
public class FileController {

    private static final long MAX_FILE_SIZE = 5L * 1024 * 1024;
    private static final Set<String> ALLOWED_EXTENSIONS = Set.of("jpg", "jpeg", "png", "gif");

    private final Path uploadDirectory;

    public FileController(@Value("${file.upload-path}") String uploadPath) {
        this.uploadDirectory = Path.of(uploadPath).toAbsolutePath().normalize();
    }

    @Operation(summary = "上传图片", description = "仅支持 JPG/JPEG/PNG/GIF，单文件最大 5MB。文件名使用 UUID，保存到配置的 file.upload-path。")
    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<Map<String, String>> upload(
            @Parameter(description = "待上传图片（JPG/JPEG/PNG/GIF，最大 5MB）",
                    schema = @Schema(type = "string", format = "binary"))
            @RequestPart("file") MultipartFile file) {
        if (file == null || file.isEmpty()) {
            return Result.error(400, "请选择要上传的文件");
        }
        if (file.getSize() > MAX_FILE_SIZE) {
            return Result.error(413, "文件大小不能超过5MB");
        }

        String originalFilename = file.getOriginalFilename();
        if (!StringUtils.hasText(originalFilename)) {
            return Result.error(400, "文件名不能为空");
        }

        String safeName = originalFilename.replace('\\', '/');
        safeName = safeName.substring(safeName.lastIndexOf('/') + 1);
        int extensionStart = safeName.lastIndexOf('.');
        if (extensionStart <= 0 || extensionStart == safeName.length() - 1) {
            return Result.error(400, "文件必须带有图片扩展名");
        }
        String extension = safeName.substring(extensionStart + 1).toLowerCase(Locale.ROOT);
        if (!ALLOWED_EXTENSIONS.contains(extension)) {
            return Result.error(400, "仅支持jpg、jpeg、png、gif格式的图片");
        }

        String filename = UUID.randomUUID().toString().replace("-", "") + "." + extension;
        Path destination = uploadDirectory.resolve(filename).normalize();
        if (!destination.startsWith(uploadDirectory)) {
            return Result.error(400, "文件路径无效");
        }

        try {
            Files.createDirectories(uploadDirectory);
            file.transferTo(destination);
        } catch (IOException | RuntimeException e) {
            log.error("保存上传文件失败: {}", filename, e);
            return Result.error(500, "文件上传失败，请检查存储目录权限后重试");
        }

        String url = "/api/uploads/" + filename;
        Map<String, String> data = Map.of(
                "url", url,
                "filename", filename,
                "storagePath", destination.toString()
        );
        return Result.success("上传成功", data);
    }
}
