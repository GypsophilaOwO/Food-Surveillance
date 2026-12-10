package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.search.SmartSearchService;
import com.campus.foodsurveillance.vo.SearchSuggestionVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 通用智能检索联想接口（支持拼音、首字母、跳字模糊、俗称方言及中英跨语种）
 */
@Tag(name = "13. 通用智能检索联想", description = "数据驱动的全站实时搜索联想，自动覆盖所有既有及新增菜品、成分、档口与知识库")
@RestController
@RequestMapping("/search")
@RequiredArgsConstructor
public class SearchController {

    private final SmartSearchService smartSearchService;

    @Operation(summary = "获取智能检索联想建议", description = "支持 scope=dish|ingredient|inspection|knowledge|additive|drug|guide|rule，自动匹配拼音/首字母/跳字/俗称方言/E编码")
    @GetMapping("/suggest")
    public Result<List<SearchSuggestionVO>> suggest(
            @Parameter(description = "检索域") @RequestParam(defaultValue = "dish") String scope,
            @Parameter(description = "用户输入关键字(中文/俗称/跳字/全拼/首字母/E编码)") @RequestParam(required = false) String q,
            @Parameter(description = "数据域分区 (CN/US/ALL)") @RequestParam(required = false) String dataDomain,
            @Parameter(description = "最多返回条数") @RequestParam(defaultValue = "8") int limit) {
        return Result.success(smartSearchService.suggest(scope, q, dataDomain, limit));
    }
}
