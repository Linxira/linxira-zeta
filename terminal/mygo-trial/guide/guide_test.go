// SPDX-License-Identifier: Apache-2.0

package guide

import (
	"strings"
	"testing"
)

func countLines(body string) int {
	return strings.Count(strings.TrimRight(body, "\n"), "\n") + 1
}

func TestGuidesStayBilingualAndShort(t *testing.T) {
	en, zh := English(), Chinese()
	for name, body := range map[string]string{"en": en, "zh-CN": zh} {
		if strings.TrimSpace(body) == "" {
			t.Fatalf("%s guide is empty", name)
		}
		if countLines(body) > 120 {
			t.Fatalf("%s guide is too long for a quickstart: %d lines", name, countLines(body))
		}
	}
	for _, heading := range []string{"## Supported platforms", "## First launch", "## Keyboard shortcuts", "## Help and feedback"} {
		if !strings.Contains(en, heading) {
			t.Errorf("English guide missing %q", heading)
		}
	}
	for _, heading := range []string{"## 支持的平台", "## 首次启动", "## 键盘快捷键", "## 帮助与反馈"} {
		if !strings.Contains(zh, heading) {
			t.Errorf("Chinese guide missing %q", heading)
		}
	}
	if got := strings.Count(en, "\n## "); got != strings.Count(zh, "\n## ") {
		t.Fatalf("guide section counts differ: en=%d zh=%d", got, strings.Count(zh, "\n## "))
	}
}

func TestTopicsStayBilingualAndShort(t *testing.T) {
	topics := Topics()
	if len(topics)*2 < 6 || len(topics)*2 > 10 {
		t.Fatalf("expected 6-10 bilingual topic files, got %d topics (%d files)", len(topics), len(topics)*2)
	}
	seen := map[string]bool{}
	for _, topic := range topics {
		if topic.ID == "" || seen[topic.ID] {
			t.Fatalf("topic id %q is empty or duplicated", topic.ID)
		}
		seen[topic.ID] = true
		if strings.TrimSpace(topic.EnglishTitle) == "" || strings.TrimSpace(topic.ChineseTitle) == "" {
			t.Errorf("topic %s is missing a localized title", topic.ID)
		}
		for _, lang := range []string{EnglishLocale, ChineseLocale} {
			body := TopicForLanguage(topic.ID, lang)
			if strings.TrimSpace(body) == "" {
				t.Errorf("topic %s has no %s body", topic.ID, lang)
				continue
			}
			if countLines(body) > 120 {
				t.Errorf("topic %s (%s) too long: %d lines", topic.ID, lang, countLines(body))
			}
			if !strings.HasPrefix(body, "# ") {
				t.Errorf("topic %s (%s) lacks a Markdown heading", topic.ID, lang)
			}
		}
		if got := strings.Count(TopicForLanguage(topic.ID, EnglishLocale), "\n## "); got != strings.Count(TopicForLanguage(topic.ID, ChineseLocale), "\n## ") {
			t.Errorf("topic %s section counts differ: en=%d zh=%d", topic.ID, got, strings.Count(TopicForLanguage(topic.ID, ChineseLocale), "\n## "))
		}
	}
	if TopicForLanguage("does-not-exist", EnglishLocale) != "" {
		t.Fatal("unknown topic should return empty text")
	}
	if TopicTitleForLanguage("does-not-exist", EnglishLocale) != "" {
		t.Fatal("unknown topic should have no title")
	}
}

func TestGuideLanguageSelection(t *testing.T) {
	if got := Normalize("zh_CN.UTF-8"); got != ChineseLocale {
		t.Fatalf("Normalize(zh_CN.UTF-8) = %q", got)
	}
	if got := Normalize("en-US"); got != EnglishLocale {
		t.Fatalf("Normalize(en-US) = %q", got)
	}
	if ForLanguage("zh-CN") != Chinese() || ForLanguage("en") != English() {
		t.Fatal("language selection returned the wrong guide")
	}
	if ForLanguage("fr") != English() {
		t.Fatal("unknown language should fall back to English")
	}
	if LanguageForIndex(Index("zh")) != ChineseLocale || LanguageForIndex(Index("en")) != EnglishLocale {
		t.Fatal("index mapping is inconsistent")
	}
	if got := DetectLanguage(func(key string) string {
		if key == "LC_ALL" {
			return "zh_CN.UTF-8"
		}
		return ""
	}); got != ChineseLocale {
		t.Fatalf("DetectLanguage = %q", got)
	}
}
