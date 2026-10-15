package com.campus.foodsurveillance;

import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * 基于成分交叉检测的食品安全隐患识别与个性化预警系统 - 启动类
 */
@SpringBootApplication
@MapperScan("com.campus.foodsurveillance.mapper")
public class FoodSurveillanceApplication {

    public static void main(String[] args) {
        SpringApplication.run(FoodSurveillanceApplication.class, args);
        System.out.println("==================================================================");
        System.out.println("  食品安全隐患识别与个性化预警系统 (FoodSurveillance) 启动成功！");
        System.out.println("  接口服务地址: http://localhost:8088/api");
        System.out.println("  内置成分交叉检测引擎 & 机器学习预测模型已就绪");
        System.out.println("==================================================================");
    }
}
