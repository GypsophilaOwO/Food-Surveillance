package com.campus.foodsurveillance.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * 统一监管图片安全校验与落盘存储服务（文件大小 + 扩展名 + 文件头魔数 + 图像解码与防像素炸弹校验）
 */
@Service
public class FileStorageService {

    public static final long MAX_FILE_SIZE = 5L * 1024 * 1024;
    public static final int MAX_IMAGE_DIMENSION = 8192;
    public static final long MAX_IMAGE_PIXELS = 25_000_000L;
    private static final Set<String> ALLOWED_EXTENSIONS = Set.of("jpg", "jpeg", "png", "gif");

    private final Path uploadDirectory;

    public FileStorageService(@Value("${file.upload-path}") String uploadPath) {
        this.uploadDirectory = Path.of(uploadPath).toAbsolutePath().normalize();
    }

    public record StoredImage(String url, String filename, String storagePath, byte[] bytes) {}

    /** 仅清理此次上传在配置目录中创建的文件。 */
    public void discard(StoredImage saved) {
        if (saved == null || saved.storagePath() == null || saved.filename() == null) return;
        Path file = Path.of(saved.storagePath()).toAbsolutePath().normalize();
        if (!uploadDirectory.equals(file.getParent()) || !file.getFileName().toString().equals(saved.filename())) {
            return;
        }
        try {
            Files.deleteIfExists(file);
        } catch (IOException e) {
            throw new IllegalStateException("无法清理未完成识别的图片", e);
        }
    }

    public StoredImage validateAndStoreImage(MultipartFile file) {
        return validateImage(file, true);
    }

    public StoredImage validateForAnalysis(MultipartFile file) {
        return validateImage(file, false);
    }

    private StoredImage validateImage(MultipartFile file, boolean store) {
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

        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw new RuntimeException("读取上传文件内容失败", e);
        }
        if (bytes.length == 0 || bytes.length > MAX_FILE_SIZE) {
            throw new IllegalStateException("文件大小异常或超过5MB限制");
        }

        String detectedType = detectImageMagicType(bytes);
        if (detectedType == null) {
            throw new IllegalArgumentException("文件内容魔数校验未通过，仅允许真实 JPG/PNG/GIF 图像");
        }
        if (!isExtensionConsistentWithMagic(extension, detectedType)) {
            throw new IllegalArgumentException("文件扩展名与真实图像内容类型不匹配");
        }
        validateImageDimensions(bytes);

        String canonicalExt = "jpeg".equals(detectedType) ? "jpg" : detectedType;
        String filename = UUID.randomUUID().toString().replace("-", "") + "." + canonicalExt;
        if (!store) return new StoredImage(null, filename, null, bytes);
        Path destination = uploadDirectory.resolve(filename).normalize();
        if (!destination.startsWith(uploadDirectory)) {
            throw new IllegalArgumentException("文件路径无效");
        }

        try {
            Files.createDirectories(uploadDirectory);
            Files.write(destination, bytes);
            return new StoredImage("/api/uploads/" + filename, filename, destination.toString(), bytes);
        } catch (IOException | RuntimeException e) {
            throw new RuntimeException("文件保存失败，请检查存储目录权限", e);
        }
    }

    /**
     * 校验图像二进制文件头魔数 (JPEG: FF D8 FF, PNG: 89 50 4E 47 0D 0A 1A 0A, GIF: GIF87a/GIF89a)
     */
    static String detectImageMagicType(byte[] bytes) {
        if (bytes == null || bytes.length < 8) {
            return null;
        }
        if ((bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8 && (bytes[2] & 0xFF) == 0xFF) {
            return "jpeg";
        }
        if ((bytes[0] & 0xFF) == 0x89
                && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47
                && bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A) {
            return "png";
        }
        if (bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F'
                && bytes[3] == '8' && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a') {
            return "gif";
        }
        return null;
    }

    private boolean isExtensionConsistentWithMagic(String ext, String magicType) {
        if ("jpeg".equals(magicType)) {
            return "jpg".equals(ext) || "jpeg".equals(ext);
        }
        return magicType.equals(ext);
    }

    private void validateImageDimensions(byte[] bytes) {
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) {
                throw new IllegalArgumentException("图片内容已损坏或无法解码为合法图像");
            }
            var reader = readers.next();
            try {
                // Check the header before allocating the decoded raster. Still decode accepted images.
                reader.setInput(input, true, true);
                int width = reader.getWidth(0), height = reader.getHeight(0);
                if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION || (long) width * height > MAX_IMAGE_PIXELS) {
                    throw new IllegalArgumentException("图片分辨率超过安全上限，请压缩后重新上传");
                }
                if (width <= 0 || height <= 0 || reader.read(0) == null) {
                    throw new IllegalArgumentException("图片内容已损坏或无法解码为合法图像");
                }
            } finally {
                reader.dispose();
            }
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("图片解码失败，请上传标准 JPG/PNG/GIF 图像");
        }
    }
}
