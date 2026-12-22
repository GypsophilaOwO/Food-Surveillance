package com.campus.foodsurveillance.search;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 通用多模态语义模糊匹配器（零单品硬编码）：
 * 1. 标准化精准/子串匹配（忽略空格、括号、横杠、斜杠、大小写，如 E-250 == E250）
 * 2. 多词拆词交集匹配（如 "潮汕 粥"、"三文鱼 沙拉"）
 * 3. 通用词根同义词 / 方言 / 俗称 / 中英跨语种自动扩展（如 "味精"->"谷氨酸钠"、"西红柿炒蛋"->"番茄炒鸡蛋"、"洋芋"->"土豆"、"芝士"->"cheese"）
 * 4. 有序跳字子序列匹配（纯算法，对任意新菜名/档口名天然生效，如 "海鲜粥"->"海鲜基围虾砂锅粥"、"花生奶茶"->"香浓花生碎鲜奶茶"）
 * 5. 动态全拼与首字母匹配（基于 pinyin4j 全汉字库 + 同义词拼音，如 "yxs"->"亚硝酸钠"、"swy"->"三文鱼"、"weijing"->"谷氨酸钠"）
 */
@Slf4j
public class SmartSearchMatcher {

    private static final Pattern NON_ALNUM_CJK = Pattern.compile("[\\s\\p{Punct}（）()【】\\[\\]、，,。·/\\\\\\-—_：:;；'\"“”]+");
    private static final Pattern SPLIT_TOKENS = Pattern.compile("[\\s/\\\\、，,;|+\\-（）()【】\\[\\]]+");
    private static final Pattern PURE_ASCII_LETTERS = Pattern.compile("^[a-z]{2,32}$");
    private static final Pattern ASCII_ALNUM = Pattern.compile("^[a-z0-9]{2,32}$");

    private final Map<String, Set<String>> synonymGraph = new HashMap<>();
    private final List<String> sortedSynonymKeys = new ArrayList<>();
    private final Map<String, Set<String>> synonymPinyinIndex = new HashMap<>();

    public SmartSearchMatcher() {
        loadDefaultSynonyms();
        loadExternalBilingualDict();
        finalizeSynonymIndexes();
    }

    public record IndexedDoc(
            Long id,
            String entityType,
            String primaryName,
            String secondaryText,
            String subLabel,
            String extraBadge,
            String dataDomain,
            String normPrimary,
            String normSecondary,
            PinyinSupport.PinyinProfile primaryPinyin,
            String secondaryFullPinyin,
            String secondaryInitials
    ) {
        public static IndexedDoc of(
                Long id,
                String entityType,
                String primaryName,
                String secondaryText,
                String subLabel,
                String extraBadge,
                String dataDomain
        ) {
            String safePrimary = primaryName == null ? "" : primaryName.trim();
            String safeSecondary = secondaryText == null ? "" : secondaryText.trim();
            PinyinSupport.PinyinProfile pPy = PinyinSupport.analyze(safePrimary);
            PinyinSupport.PinyinProfile sPy = safeSecondary.isEmpty()
                    ? PinyinSupport.PinyinProfile.EMPTY
                    : PinyinSupport.analyze(safeSecondary.length() > 160 ? safeSecondary.substring(0, 160) : safeSecondary);
            return new IndexedDoc(
                    id,
                    entityType,
                    safePrimary,
                    safeSecondary,
                    subLabel == null ? "" : subLabel,
                    extraBadge == null ? "" : extraBadge,
                    dataDomain == null ? "" : dataDomain.trim().toUpperCase(Locale.ROOT),
                    normalize(safePrimary),
                    normalize(safeSecondary),
                    pPy,
                    sPy.primaryFull(),
                    sPy.primaryInitials()
            );
        }
    }

    public record MatchHit(IndexedDoc doc, int score, String matchTag) {
    }

    public static String normalize(String text) {
        if (text == null || text.isBlank()) {
            return "";
        }
        return NON_ALNUM_CJK.matcher(text.toLowerCase(Locale.ROOT)).replaceAll("");
    }

    /**
     * 对一组索引文档执行通用智能检索并按相关性降序返回命中项。
     */
    public List<MatchHit> search(String rawQuery, List<IndexedDoc> docs, String dataDomain) {
        if (rawQuery == null || rawQuery.isBlank() || docs == null || docs.isEmpty()) {
            return List.of();
        }
        String trimmed = rawQuery.trim();
        String normQ = normalize(trimmed);
        if (normQ.isEmpty()) {
            return List.of();
        }
        String domainFilter = (dataDomain == null || dataDomain.isBlank() || "ALL".equalsIgnoreCase(dataDomain))
                ? null : dataDomain.trim().toUpperCase(Locale.ROOT);

        List<String> rawTokens = splitTokens(trimmed);
        Set<String> expandedQueries = expandQuerySynonyms(normQ);
        boolean isAsciiLetters = PURE_ASCII_LETTERS.matcher(normQ).matches();
        boolean isAsciiAlnum = ASCII_ALNUM.matcher(normQ).matches();
        Set<String> pinyinSynTerms = isAsciiLetters ? lookupSynonymPinyin(normQ) : Set.of();

        List<MatchHit> hits = new ArrayList<>();
        for (IndexedDoc doc : docs) {
            if (domainFilter != null && !doc.dataDomain().isEmpty() && !domainFilter.equals(doc.dataDomain())) {
                continue;
            }
            MatchHit hit = scoreDoc(doc, normQ, rawTokens, expandedQueries, isAsciiLetters, isAsciiAlnum, pinyinSynTerms);
            if (hit != null) {
                hits.add(hit);
            }
        }

        hits.sort(Comparator.comparingInt(MatchHit::score).reversed()
                .thenComparing(h -> h.doc().normPrimary().length())
                .thenComparing(h -> h.doc().id() == null ? 0L : h.doc().id()));
        return hits;
    }

    private MatchHit scoreDoc(
            IndexedDoc doc,
            String normQ,
            List<String> rawTokens,
            Set<String> expandedQueries,
            boolean isAsciiLetters,
            boolean isAsciiAlnum,
            Set<String> pinyinSynTerms
    ) {
        String p = doc.normPrimary();
        String s = doc.normSecondary();

        // 1. 主名称精准 / 连续子串命中
        if (p.equals(normQ)) {
            return new MatchHit(doc, 110, "精准匹配");
        }
        if (p.startsWith(normQ)) {
            return new MatchHit(doc, 105, "精准匹配");
        }
        if (p.contains(normQ)) {
            return new MatchHit(doc, 100, "精准匹配");
        }

        // 2. 属性 / 关联配方 / 档口 / E编码连续子串命中
        if (!s.isEmpty() && s.contains(normQ)) {
            String tag = (isAsciiAlnum && normQ.startsWith("e") && normQ.length() >= 3 && Character.isDigit(normQ.charAt(1)))
                    ? "E编码"
                    : "配方/关联";
            return new MatchHit(doc, 92, tag);
        }

        // 3. 多词空格/分隔交集匹配（如 "海鲜 粥"、"潮汕 砂锅"、"西红柿 蛋"）
        if (rawTokens.size() >= 2 && matchAllTokens(doc, rawTokens)) {
            return new MatchHit(doc, 88, "多词匹配");
        }

        // 4. 通用同义词 / 方言 / 俗称 / 中英互查扩展命中（支持复合菜名词根替换如 "西红柿炒蛋" -> "番茄炒蛋"）
        int synBest = 0;
        for (String alt : expandedQueries) {
            if (alt.equals(normQ) || alt.isEmpty()) {
                continue;
            }
            if (p.contains(alt)) {
                synBest = Math.max(synBest, 86);
                break;
            }
            if (!s.isEmpty() && s.contains(alt)) {
                synBest = Math.max(synBest, 82);
            }
            if (containsCjk(alt) && alt.length() >= 2) {
                int span = orderedSubsequenceSpan(p, alt);
                if (isAcceptableSpan(alt.length(), span)) {
                    synBest = Math.max(synBest, Math.max(76, 84 - Math.max(0, span - alt.length())));
                }
            }
        }
        if (synBest > 0) {
            return new MatchHit(doc, synBest, "俗称/方言");
        }

        // 5. 通用有序跳字子序列匹配（无需任何硬编码，天然适配任意正式长菜名与未来新菜名）
        if (containsCjk(normQ) && normQ.length() >= 2) {
            int span = orderedSubsequenceSpan(p, normQ);
            if (isAcceptableSpan(normQ.length(), span)) {
                int bonus = Math.max(0, 8 - Math.max(0, span - normQ.length()));
                return new MatchHit(doc, 74 + bonus, "跳字模糊");
            }
            // 对 ≥3 字查询也允许跨主名称+关联配方（如 "潮汕海鲜粥" 跨档口+菜名）
            if (normQ.length() >= 3 && !s.isEmpty()) {
                int spanCombined = orderedSubsequenceSpan(p + s, normQ);
                if (spanCombined >= 0 && spanCombined <= normQ.length() * 2 + 4) {
                    return new MatchHit(doc, 73, "跳字模糊");
                }
            }
        }

        // 6. 通用全拼与拼音首字母匹配（pinyin4j 动态支持全量汉字与多音字）
        if (isAsciiLetters) {
            int pyScore = scorePinyin(doc, normQ, pinyinSynTerms);
            if (pyScore > 0) {
                return new MatchHit(doc, pyScore, "拼音匹配");
            }
        }

        return null;
    }

    private int scorePinyin(IndexedDoc doc, String normQ, Set<String> pinyinSynTerms) {
        PinyinSupport.PinyinProfile py = doc.primaryPinyin();
        if (py != null) {
            for (String init : py.initialVariants()) {
                if (init.equals(normQ)) {
                    return 75;
                }
                if (init.startsWith(normQ)) {
                    return 74;
                }
                if (init.contains(normQ)) {
                    return 72;
                }
                // 首字母允许跳字 1~2 位（如 "fqjd" 匹配 "fqcjd" 番茄炒鸡蛋）
                if (normQ.length() >= 3) {
                    int span = orderedSubsequenceSpan(init, normQ);
                    if (span >= 0 && span <= normQ.length() + 2) {
                        return 70;
                    }
                }
            }
            if (normQ.length() >= 3) {
                for (String full : py.fullVariants()) {
                    if (full.startsWith(normQ)) {
                        return 74;
                    }
                    if (full.contains(normQ)) {
                        return 72;
                    }
                }
            }
        }

        // 关联档口 / 配方成分拼音（如搜 "chaoshan" 或 "yxs" 找菜品）
        if (normQ.length() >= 3) {
            if (!doc.secondaryInitials().isEmpty() && doc.secondaryInitials().contains(normQ)) {
                return 68;
            }
            if (!doc.secondaryFullPinyin().isEmpty() && doc.secondaryFullPinyin().contains(normQ)) {
                return 68;
            }
        }

        // 同义词拼音兜底（如输入 "weijing" -> 味精 -> 谷氨酸钠；"xihongshi" -> 西红柿 -> 番茄）
        for (String syn : pinyinSynTerms) {
            if (doc.normPrimary().contains(syn) || doc.normSecondary().contains(syn)) {
                return 69;
            }
        }
        return 0;
    }

    private boolean matchAllTokens(IndexedDoc doc, List<String> tokens) {
        String combined = doc.normPrimary() + " " + doc.normSecondary();
        String combinedPyFull = (doc.primaryPinyin() != null ? doc.primaryPinyin().primaryFull() : "")
                + " " + doc.secondaryFullPinyin();
        String combinedPyInit = (doc.primaryPinyin() != null ? doc.primaryPinyin().primaryInitials() : "")
                + " " + doc.secondaryInitials();
        for (String token : tokens) {
            String nt = normalize(token);
            if (nt.isEmpty()) {
                continue;
            }
            boolean ok = combined.contains(nt);
            if (!ok) {
                for (String syn : expandQuerySynonyms(nt)) {
                    if (!syn.isEmpty() && combined.contains(syn)) {
                        ok = true;
                        break;
                    }
                }
            }
            if (!ok && PURE_ASCII_LETTERS.matcher(nt).matches()) {
                ok = combinedPyInit.contains(nt) || (nt.length() >= 3 && combinedPyFull.contains(nt));
            }
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    /**
     * 扩展同义词：支持整词同义词 + 复合词内词根替换（例如 "西红柿炒蛋" -> "番茄炒蛋"、"番茄炒鸡蛋"；"洋芋丝" -> "土豆丝"）。
     */
    public Set<String> expandQuerySynonyms(String normQ) {
        Set<String> result = new LinkedHashSet<>();
        result.add(normQ);

        Set<String> direct = synonymGraph.get(normQ);
        if (direct != null) {
            result.addAll(direct);
        }

        // 复合词词根替换（仅对包含中文且长度 >= 3 的查询做最长匹配词根替换，防止过度膨胀）
        if (containsCjk(normQ) && normQ.length() >= 3) {
            int replacements = 0;
            for (String key : sortedSynonymKeys) {
                if (key.length() < 2 || key.length() >= normQ.length() || !containsCjk(key)) {
                    continue;
                }
                if (normQ.contains(key)) {
                    Set<String> targets = synonymGraph.get(key);
                    if (targets != null) {
                        for (String t : targets) {
                            if (t.equals(key) || !containsCjk(t)) {
                                continue;
                            }
                            result.add(normQ.replace(key, t));
                            if (result.size() >= 18) {
                                return result;
                            }
                        }
                    }
                    replacements++;
                    if (replacements >= 2) {
                        break;
                    }
                }
            }
        }
        return result;
    }

    private Set<String> lookupSynonymPinyin(String asciiQuery) {
        if (asciiQuery.length() < 3) {
            return Set.of();
        }
        Set<String> out = new LinkedHashSet<>();
        Set<String> exact = synonymPinyinIndex.get(asciiQuery);
        if (exact != null) {
            out.addAll(exact);
        }
        if (out.isEmpty() && asciiQuery.length() >= 4) {
            for (Map.Entry<String, Set<String>> e : synonymPinyinIndex.entrySet()) {
                if (e.getKey().startsWith(asciiQuery)) {
                    out.addAll(e.getValue());
                    if (out.size() >= 12) {
                        break;
                    }
                }
            }
        }
        return out;
    }

    /**
     * 有序子序列匹配，返回最小覆盖跨度（未命中返回 -1）。
     */
    static int orderedSubsequenceSpan(String target, String query) {
        if (target == null || query == null || query.isEmpty() || query.length() > target.length()) {
            return -1;
        }
        int bestSpan = Integer.MAX_VALUE;
        char first = query.charAt(0);
        int startFrom = 0;
        while (startFrom < target.length()) {
            int firstIdx = target.indexOf(first, startFrom);
            if (firstIdx < 0) {
                break;
            }
            int ti = firstIdx + 1;
            int qi = 1;
            while (qi < query.length() && ti < target.length()) {
                if (target.charAt(ti) == query.charAt(qi)) {
                    qi++;
                }
                ti++;
            }
            if (qi == query.length()) {
                int span = ti - firstIdx;
                if (span < bestSpan) {
                    bestSpan = span;
                }
            }
            startFrom = firstIdx + 1;
        }
        return bestSpan == Integer.MAX_VALUE ? -1 : bestSpan;
    }

    private static boolean isAcceptableSpan(int queryLen, int span) {
        if (span < 0) {
            return false;
        }
        if (queryLen == 2) {
            return span <= 5;
        }
        return span <= queryLen * 3 + 4;
    }

    private static boolean containsCjk(String s) {
        for (int i = 0; i < s.length(); i++) {
            if (PinyinSupport.isCjk(s.charAt(i))) {
                return true;
            }
        }
        return false;
    }

    private static List<String> splitTokens(String raw) {
        String[] parts = SPLIT_TOKENS.split(raw.trim());
        List<String> list = new ArrayList<>();
        for (String p : parts) {
            if (p != null && !p.isBlank()) {
                list.add(p.trim());
            }
        }
        return list;
    }

    private void loadDefaultSynonyms() {
        try (InputStream is = getClass().getClassLoader().getResourceAsStream("search/food_synonyms.json")) {
            if (is == null) {
                log.warn("未找到 search/food_synonyms.json，跳过默认同义词加载");
                return;
            }
            ObjectMapper om = new ObjectMapper();
            JsonNode root = om.readTree(is);
            JsonNode groups = root.path("groups");
            if (groups.isArray()) {
                for (JsonNode g : groups) {
                    List<String> terms = new ArrayList<>();
                    for (JsonNode item : g) {
                        String norm = normalize(item.asText());
                        if (norm.length() >= 1) {
                            terms.add(norm);
                        }
                    }
                    registerSynonymGroup(terms);
                }
            }
            log.info("已加载通用食安同义词簇: {} 个词元", synonymGraph.size());
        } catch (Exception e) {
            log.warn("加载 search/food_synonyms.json 异常: {}", e.getMessage());
        }
    }

    /**
     * 可选复用项目自带的 dl_service/data/cn_en_auto_dict.json，增强中英跨语种通用检索。
     */
    private void loadExternalBilingualDict() {
        Path dictPath = Path.of("dl_service/data/cn_en_auto_dict.json");
        if (!Files.exists(dictPath)) {
            return;
        }
        try {
            ObjectMapper om = new ObjectMapper();
            JsonNode root = om.readTree(Files.readString(dictPath));
            int added = 0;
            Iterator<Map.Entry<String, JsonNode>> fields = root.properties().iterator();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> e = fields.next();
                String cn = normalize(e.getKey());
                String en = normalize(e.getValue().asText());
                if (cn.length() >= 2 && cn.length() <= 6 && containsCjk(cn)
                        && en.length() >= 3 && en.length() <= 20 && ASCII_ALNUM.matcher(en).matches()) {
                    synonymGraph.computeIfAbsent(cn, k -> new LinkedHashSet<>()).add(en);
                    synonymGraph.computeIfAbsent(en, k -> new LinkedHashSet<>()).add(cn);
                    added++;
                }
            }
            log.info("已自动融合中英标准食材词典: {} 对", added);
        } catch (Exception e) {
            log.debug("跳过加载 cn_en_auto_dict.json: {}", e.getMessage());
        }
    }

    private void registerSynonymGroup(List<String> terms) {
        if (terms.size() < 2) {
            return;
        }
        for (String a : terms) {
            Set<String> peers = synonymGraph.computeIfAbsent(a, k -> new LinkedHashSet<>());
            for (String b : terms) {
                if (!a.equals(b)) {
                    peers.add(b);
                }
            }
        }
    }

    private void finalizeSynonymIndexes() {
        sortedSynonymKeys.clear();
        sortedSynonymKeys.addAll(synonymGraph.keySet());
        sortedSynonymKeys.sort((a, b) -> Integer.compare(b.length(), a.length()));

        Map<String, Set<String>> pyIdx = new LinkedHashMap<>();
        for (Map.Entry<String, Set<String>> e : synonymGraph.entrySet()) {
            String term = e.getKey();
            if (!containsCjk(term) || term.length() < 2 || term.length() > 6) {
                continue;
            }
            PinyinSupport.PinyinProfile py = PinyinSupport.analyze(term);
            Set<String> expanded = new LinkedHashSet<>();
            expanded.add(term);
            expanded.addAll(e.getValue());
            if (py.primaryFull().length() >= 3) {
                pyIdx.computeIfAbsent(py.primaryFull(), k -> new LinkedHashSet<>()).addAll(expanded);
            }
            if (py.primaryInitials().length() >= 3) {
                pyIdx.computeIfAbsent(py.primaryInitials(), k -> new LinkedHashSet<>()).addAll(expanded);
            }
        }
        synonymPinyinIndex.clear();
        synonymPinyinIndex.putAll(pyIdx);
    }
}
