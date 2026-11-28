package com.campus.foodsurveillance.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * 统一监管图片安全校验与落盘存储服务（供通用文件上传与配料表 OCR 识图共同复用）
 */
@Service
public class FileStorageService {

    public static final long MAX_FILE_SIZE = 5L * 1024 * 1024;
    private static final Set<String> ALLOWED_EXTENSIONS = Set.of("jpg", "jpeg", "png", "gif");

    private final Path uploadDirectory;

    public FileStorageService(@Value("${file.upload-path}") String uploadPath) {
        this.uploadDirectory = Path.of(uploadPath).toAbsolutePath().normalize();
    }

    public record StoredImage(String url, String filename, String storagePath, byte[] bytes) {}

    public StoredImage validateAndStoreImage(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("请选择要上传的图片文件");
        }
        if (file.getSize() > MAX_FILE_SIZE) {
            throw new IllegalStateException("文件大小不能超过5MB");
        }
        String originalFilename = file.getOriginalFilename();
        if (!StringUtils.hasText(originalFilename)) {
            throw new IllegalArgumentException("文件名不能为空");
        }
        String safeName = originalFilename.replace('\\', '/');
        safeName = safeName.substring(safeName.lastIndexOf('/') + 1);
        int extensionStart = safeName.lastIndexOf('.');
        if (extensionStart <= 0 || extensionStart == safeName.length() - 1) {
            throw new IllegalArgumentException("文件必须带有图片扩展名");
        }
        String extension = safeName.substring(extensionStart + 1).toLowerCase(Locale.ROOT);
        if (!ALLOWED_EXTENSIONS.contains(extension)) {
            throw new IllegalArgumentException("仅支持jpg、jpeg、png、gif格式的图片");
        }

        String filename = UUID.randomUUID().toString().replace("-", "") + "." + extension;
        Path destination = uploadDirectory.resolve(filename).normalize();
        if (!destination.startsWith(uploadDirectory)) {
            throw new IllegalArgumentException("文件路径无效");
        }

        try {
            byte[] bytes = file.getBytes();
            Files.createDirectories(uploadDirectory);
            Files.write(destination, bytes);
            return new StoredImage("/api/uploads/" + filename, filename, destination.toString(), bytes);
        } catch (IOException | RuntimeException e) {
            throw new RuntimeException("文件保存失败，请检查存储目录权限", e);
        }
    }
}
