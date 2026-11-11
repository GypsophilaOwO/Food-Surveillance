package com.campus.foodsurveillance.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.nio.file.Path;

/** Maps uploaded files to public read-only URLs. */
@Configuration
public class FileUploadConfig implements WebMvcConfigurer {

    private final Path uploadDirectory;

    public FileUploadConfig(@Value("${file.upload-path}") String uploadPath) {
        this.uploadDirectory = Path.of(uploadPath).toAbsolutePath().normalize();
    }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        String resourceLocation = uploadDirectory.toUri().toString();
        if (!resourceLocation.endsWith("/")) {
            resourceLocation += "/";
        }
        registry.addResourceHandler("/uploads/**")
                .addResourceLocations(resourceLocation);
    }
}
