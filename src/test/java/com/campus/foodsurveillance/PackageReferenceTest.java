package com.campus.foodsurveillance;

import com.campus.foodsurveillance.controller.PackageReferenceController;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.jupiter.api.Assertions.*;

class PackageReferenceTest {
    @Test
    void onlyVerifiedCatalogDataReachesTheClient() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var code = "036000291452";
        var calls = new AtomicInteger();
        var response = new AtomicReference<>("""
                {"status":1,"product":{"code":"0036000291452","product_name_zh":"中文名","product_name":"other",
                  "ingredients_text":[],"brands":"样品","quantity":"100g","extra":"not used"}}
                """);
        var status = new AtomicInteger(200);
        server.createContext("/product/" + code, exchange -> {
            calls.incrementAndGet();
            assertEquals("GET", exchange.getRequestMethod());
            assertNull(exchange.getRequestURI().getRawQuery());
            assertNull(exchange.getRequestHeaders().getFirst("Authorization"));
            assertNull(exchange.getRequestHeaders().getFirst("Cookie"));
            var data = response.get().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status.get(), data.length);
            try (var out = exchange.getResponseBody()) { out.write(data); }
        });
        server.start();
        try {
            var service = new PackageReferenceController("http://127.0.0.1:" + server.getAddress().getPort());
            for (var value : new String[]{"", "00000000", "036000291453", "036000291452?fields=all"}) {
                assertEquals(400, service.lookup(value).getCode());
            }
            assertEquals(0, calls.get());
            var product = service.lookup(code).getData();
            assertEquals("中文名", product.name());
            assertEquals(code, product.code());
            assertEquals("", product.ingredients());
            assertEquals("100g", product.quantity());
            response.set("{\"status\":1,\"product\":{\"code\":\"3017620422003\"}}");
            assertEquals(503, service.lookup(code).getCode());
            response.set("{\"status\":0}");
            status.set(404);
            var missing = service.lookup(code);
            assertEquals(200, missing.getCode());
            assertNull(missing.getData());
            response.set("<html>Gateway failure</html>");
            assertEquals(503, service.lookup(code).getCode());
            status.set(429);
            assertEquals(429, service.lookup(code).getCode());
            status.set(502);
            assertEquals(503, service.lookup(code).getCode());
            assertEquals(503, new PackageReferenceController("").lookup(code).getCode());
            assertEquals(6, calls.get());
        } finally {
            server.stop(0);
        }
    }
}
