package com.campus.foodsurveillance;

import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * FoodSurveillance —— 食安智能溯源与 AI 预警平台
 */
@SpringBootApplication
@MapperScan("com.campus.foodsurveillance.mapper")
public class FoodSurveillanceApplication {

    public static void main(String[] args) {
        SpringApplication.run(FoodSurveillanceApplication.class, args);
        System.out.println("==================================================================");
        System.out.println("  FoodSurveillance v2.5.0-rc.1 · 食安智能溯源与 AI 预警平台");
        System.out.println("  主服务就绪检查 /api/ready    推理状态 /api/ml-inspection/dl-health");
        System.out.println("==================================================================");
    }
}
