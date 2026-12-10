package com.campus.foodsurveillance.search;

import net.sourceforge.pinyin4j.PinyinHelper;
import net.sourceforge.pinyin4j.format.HanyuPinyinCaseType;
import net.sourceforge.pinyin4j.format.HanyuPinyinOutputFormat;
import net.sourceforge.pinyin4j.format.HanyuPinyinToneType;
import net.sourceforge.pinyin4j.format.HanyuPinyinVCharType;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 通用全汉字动态转拼音工具（基于 pinyin4j，覆盖全量 Unicode 常用及生僻汉字与多音字）。
 * 任何未来新录入的菜品、食材、添加剂、档口名均可自动实时生成全拼与首字母索引，无需手工维护映射。
 */
public final class PinyinSupport {

    private static final int MAX_POLYPHONE_VARIANTS = 8;
    private static final Map<Character, String[]> CHAR_CACHE = new ConcurrentHashMap<>();

    private static final HanyuPinyinOutputFormat FORMAT = new HanyuPinyinOutputFormat();

    static {
        FORMAT.setCaseType(HanyuPinyinCaseType.LOWERCASE);
        FORMAT.setToneType(HanyuPinyinToneType.WITHOUT_TONE);
        FORMAT.setVCharType(HanyuPinyinVCharType.WITH_V);
    }

    private PinyinSupport() {
    }

    public record PinyinProfile(
            String primaryFull,
            String primaryInitials,
            List<String> fullVariants,
            List<String> initialVariants
    ) {
        public static final PinyinProfile EMPTY = new PinyinProfile("", "", List.of(), List.of());
    }

    public static PinyinProfile analyze(String text) {
        if (text == null || text.isBlank()) {
            return PinyinProfile.EMPTY;
        }
        StringBuilder primaryFull = new StringBuilder();
        StringBuilder primaryInitials = new StringBuilder();

        List<StringBuilder> fullBuilders = new ArrayList<>();
        fullBuilders.add(new StringBuilder());
        List<StringBuilder> initBuilders = new ArrayList<>();
        initBuilders.add(new StringBuilder());

        String lower = text.toLowerCase(Locale.ROOT);
        for (int i = 0; i < lower.length(); i++) {
            char ch = lower.charAt(i);
            if (isCjk(ch)) {
                String[] readings = getCharPinyins(ch);
                if (readings.length == 0) {
                    continue;
                }
                String first = readings[0];
                primaryFull.append(first);
                if (!first.isEmpty()) {
                    primaryInitials.append(first.charAt(0));
                }

                if (readings.length == 1 || fullBuilders.size() >= MAX_POLYPHONE_VARIANTS) {
                    appendAll(fullBuilders, first);
                    if (!first.isEmpty()) {
                        appendAll(initBuilders, String.valueOf(first.charAt(0)));
                    }
                } else {
                    expandVariants(fullBuilders, readings, false);
                    expandVariants(initBuilders, readings, true);
                }
            } else if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) {
                primaryFull.append(ch);
                primaryInitials.append(ch);
                String s = String.valueOf(ch);
                appendAll(fullBuilders, s);
                appendAll(initBuilders, s);
            }
        }

        Set<String> fullSet = new LinkedHashSet<>();
        for (StringBuilder sb : fullBuilders) {
            if (!sb.isEmpty()) {
                fullSet.add(sb.toString());
            }
        }
        Set<String> initSet = new LinkedHashSet<>();
        for (StringBuilder sb : initBuilders) {
            if (!sb.isEmpty()) {
                initSet.add(sb.toString());
            }
        }
        return new PinyinProfile(
                primaryFull.toString(),
                primaryInitials.toString(),
                List.copyOf(fullSet),
                List.copyOf(initSet)
        );
    }

    public static String toFullPinyin(String text) {
        return analyze(text).primaryFull();
    }

    public static String toInitials(String text) {
        return analyze(text).primaryInitials();
    }

    public static boolean isCjk(char ch) {
        return ch >= '\u4E00' && ch <= '\u9FFF';
    }

    private static String[] getCharPinyins(char ch) {
        return CHAR_CACHE.computeIfAbsent(ch, c -> {
            try {
                String[] raw = PinyinHelper.toHanyuPinyinStringArray(c, FORMAT);
                if (raw == null || raw.length == 0) {
                    return new String[0];
                }
                Set<String> dedup = new LinkedHashSet<>();
                for (String r : raw) {
                    if (r != null && !r.isBlank()) {
                        dedup.add(r.replace("u:", "v"));
                    }
                }
                return dedup.toArray(new String[0]);
            } catch (Exception e) {
                return new String[0];
            }
        });
    }

    private static void appendAll(List<StringBuilder> builders, String token) {
        for (StringBuilder sb : builders) {
            sb.append(token);
        }
    }

    private static void expandVariants(List<StringBuilder> builders, String[] readings, boolean initialOnly) {
        Set<String> distinct = new LinkedHashSet<>();
        for (String r : readings) {
            if (r != null && !r.isEmpty()) {
                distinct.add(initialOnly ? String.valueOf(r.charAt(0)) : r);
            }
        }
        if (distinct.size() <= 1) {
            String only = distinct.isEmpty() ? "" : distinct.iterator().next();
            if (!only.isEmpty()) {
                appendAll(builders, only);
            }
            return;
        }
        List<StringBuilder> next = new ArrayList<>();
        for (StringBuilder existing : builders) {
            for (String choice : distinct) {
                if (next.size() >= MAX_POLYPHONE_VARIANTS) {
                    break;
                }
                next.add(new StringBuilder(existing).append(choice));
            }
        }
        builders.clear();
        builders.addAll(next.isEmpty() ? Collections.singletonList(new StringBuilder()) : next);
    }
}
