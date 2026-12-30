// SPDX-License-Identifier: Apache-2.0

// Package guide carries the short user-facing Zeta Terminal guide in English
// and Simplified Chinese. The same Markdown files are embedded in the native
// host for the Help dialog and copied into the packaged Terminal payload.
package guide

import (
	"embed"
	"strings"
)

//go:embed user-guide.md
var english string

//go:embed user-guide.zh-CN.md
var chinese string

//go:embed topics/*.md
var topicFS embed.FS

// Locale values used by Zeta Terminal.
const (
	EnglishLocale = "en"
	ChineseLocale = "zh-CN"
	EnglishTitle  = "Zeta Terminal User Guide"
	ChineseTitle  = "Zeta Terminal 用户指南"
)

// English returns the English guide.
func English() string { return english }

// Chinese returns the Simplified Chinese guide.
func Chinese() string { return chinese }

// Topic is one short bilingual help topic embedded in the guide package.
type Topic struct {
	ID           string
	EnglishTitle string
	ChineseTitle string
	englishFile  string
	chineseFile  string
}

var topics = []Topic{
	{
		ID:           "getting-started",
		EnglishTitle: "Getting started",
		ChineseTitle: "快速上手",
		englishFile:  "topics/getting-started.md",
		chineseFile:  "topics/getting-started.zh-CN.md",
	},
	{
		ID:           "agent-basics",
		EnglishTitle: "Agent basics",
		ChineseTitle: "Agent 基础",
		englishFile:  "topics/agent-basics.md",
		chineseFile:  "topics/agent-basics.zh-CN.md",
	},
	{
		ID:           "im-and-connectors",
		EnglishTitle: "IM and connectors",
		ChineseTitle: "IM 与连接器",
		englishFile:  "topics/im-and-connectors.md",
		chineseFile:  "topics/im-and-connectors.zh-CN.md",
	},
}

// Topics returns the curated help topics in display order.
func Topics() []Topic {
	out := make([]Topic, len(topics))
	copy(out, topics)
	return out
}

// topic returns the topic metadata for id, or false when unknown.
func topic(id string) (Topic, bool) {
	for _, t := range topics {
		if t.ID == id {
			return t, true
		}
	}
	return Topic{}, false
}

// TopicTitleForLanguage returns the localized short title for a topic.
func TopicTitleForLanguage(id, tag string) string {
	t, ok := topic(id)
	if !ok {
		return ""
	}
	if Normalize(tag) == ChineseLocale {
		return t.ChineseTitle
	}
	return t.EnglishTitle
}

// TopicForLanguage returns the embedded Markdown for a topic, or "" when the
// topic is unknown or its file is missing.
func TopicForLanguage(id, tag string) string {
	t, ok := topic(id)
	if !ok {
		return ""
	}
	name := t.englishFile
	if Normalize(tag) == ChineseLocale {
		name = t.chineseFile
	}
	data, err := topicFS.ReadFile(name)
	if err != nil {
		return ""
	}
	return string(data)
}

// Normalize maps common language tags to a supported guide locale.
func Normalize(tag string) string {
	tag = strings.ToLower(strings.TrimSpace(tag))
	if strings.HasPrefix(tag, "zh") {
		return ChineseLocale
	}
	return EnglishLocale
}

// ForLanguage returns the guide for a locale tag (unknown tags fall back to English).
func ForLanguage(tag string) string {
	if Normalize(tag) == ChineseLocale {
		return chinese
	}
	return english
}

// TitleForLanguage returns the localized guide title.
func TitleForLanguage(tag string) string {
	if Normalize(tag) == ChineseLocale {
		return ChineseTitle
	}
	return EnglishTitle
}

// Index returns the language-switcher index for a locale.
func Index(tag string) int {
	if Normalize(tag) == ChineseLocale {
		return 1
	}
	return 0
}

// LanguageForIndex maps a language-switcher index back to a locale.
func LanguageForIndex(index int) string {
	if index == 1 {
		return ChineseLocale
	}
	return EnglishLocale
}

// ForIndex returns the guide for a language-switcher index.
func ForIndex(index int) string { return ForLanguage(LanguageForIndex(index)) }

// DetectLanguage chooses a startup guide locale from the process environment.
// An explicit ZETA_LANGUAGE wins, then the usual POSIX locale variables.
func DetectLanguage(getenv func(string) string) string {
	for _, key := range []string{"ZETA_LANGUAGE", "LC_ALL", "LC_MESSAGES", "LANG", "LANGUAGE"} {
		if value := strings.TrimSpace(getenv(key)); value != "" {
			return Normalize(value)
		}
	}
	return EnglishLocale
}
