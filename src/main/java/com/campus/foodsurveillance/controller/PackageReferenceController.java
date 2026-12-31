package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.Semaphore;

/** Only validated digits reach the catalog gateway. The normal account interceptors apply. */
@RestController
public class PackageReferenceController {
    private final String base;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER).build();
    private final Semaphore slots = new Semaphore(6);
    private final ObjectMapper json = new ObjectMapper();

    public PackageReferenceController(@Value("${food.catalog-base:}") String base) {
        this.base = base;
    }

    public record Reference(String code, String name, String brand, String quantity, String ingredients) {}

    @GetMapping("/cross-hazard/package/{code}")
    public Result<Reference> lookup(@PathVariable String code) {
        if (!retailCode(code)) return Result.error(400, "请检查商品条码");
        if (base.isBlank() || !slots.tryAcquire()) return unavailable();
        try {
            var request = HttpRequest.newBuilder(URI.create(base + "/product/" + code))
                    .timeout(Duration.ofSeconds(13)).GET().build();
            var response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            int status = response.statusCode();
            if (status == 429) return Result.error(429, "条码查询繁忙，请稍后再试");
            if ((status != 200 && status != 404) || response.body().length > 65536) return unavailable();
            JsonNode data = json.readTree(response.body());
            if (data == null || !data.path("status").isIntegralNumber()) return unavailable();
            if (data.path("status").asInt() == 0) return Result.success();
            JsonNode item = data.path("product");
            String found = field(item, "code", 13);
            if (status != 200 || data.path("status").asInt() != 1 || !retailCode(found)
                    || !gtin(found).equals(gtin(code))) return unavailable();
            String name = field(item, "product_name_zh", 120);
            String ingredients = field(item, "ingredients_text_zh", 2000);
            return Result.success(new Reference(code, name.isBlank() ? field(item, "product_name", 120) : name,
                    field(item, "brands", 120), field(item, "quantity", 120),
                    ingredients.isBlank() ? field(item, "ingredients_text", 2000) : ingredients));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return unavailable();
        } catch (IOException | tools.jackson.core.JacksonException ex) {
            return unavailable();
        } finally {
            slots.release();
        }
    }

    private static Result<Reference> unavailable() {
        return Result.error(503, "暂时无法核实条码资料，请核对实物配料表");
    }

    private static String field(JsonNode item, String key, int limit) {
        JsonNode value = item.path(key);
        if (!value.isString()) return "";
        String text = value.asString().strip();
        return text.length() <= limit ? text : "";
    }

    private static String gtin(String code) {
        return "0".repeat(14 - code.length()) + code;
    }

    private static boolean retailCode(String code) {
        if (!code.matches("[0-9]{8}|[0-9]{12,13}")) return false;
        int sum = 0;
        for (int i = 0; i < code.length(); i++) {
            sum += (code.charAt(code.length() - i - 1) - '0') * (i % 2 == 0 ? 1 : 3);
        }
        return sum > 0 && sum % 10 == 0;
    }
}
