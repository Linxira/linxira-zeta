package meter

import (
	"encoding/json"
	"os"
	"reflect"
	"sort"
	"strings"
	"testing"
)

type schemaObject struct {
	Type                 string                     `json:"type"`
	AdditionalProperties *bool                      `json:"additionalProperties"`
	Required             []string                   `json:"required"`
	Properties           map[string]json.RawMessage `json:"properties"`
}

type schemaDoc struct {
	AdditionalProperties *bool                      `json:"additionalProperties"`
	Required             []string                   `json:"required"`
	Properties           map[string]json.RawMessage `json:"properties"`
	Defs                 map[string]schemaObject    `json:"$defs"`
}

func loadSchema(t *testing.T) schemaDoc {
	t.Helper()
	raw, err := os.ReadFile("../../api/usage-event.schema.json")
	if err != nil {
		t.Fatalf("read usage event schema: %v", err)
	}
	var doc schemaDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("parse usage event schema: %v", err)
	}
	return doc
}

func jsonFieldNames(t reflect.Type) []string {
	names := make([]string, 0, t.NumField())
	for i := 0; i < t.NumField(); i++ {
		tag := t.Field(i).Tag.Get("json")
		name := strings.Split(tag, ",")[0]
		if name == "" || name == "-" {
			continue
		}
		names = append(names, name)
	}
	return names
}

func sorted(values []string) []string {
	out := append([]string(nil), values...)
	sort.Strings(out)
	return out
}

func assertSameSet(t *testing.T, label string, got, want []string) {
	t.Helper()
	g, w := sorted(got), sorted(want)
	if len(g) != len(w) {
		t.Fatalf("%s fields = %v, want %v", label, g, w)
	}
	for i := range w {
		if g[i] != w[i] {
			t.Fatalf("%s fields = %v, want %v", label, g, w)
		}
	}
}

func propertyNames(properties map[string]json.RawMessage) []string {
	names := make([]string, 0, len(properties))
	for name := range properties {
		names = append(names, name)
	}
	return names
}

func TestSchemaMatchesEventStruct(t *testing.T) {
	doc := loadSchema(t)
	if doc.AdditionalProperties == nil || *doc.AdditionalProperties {
		t.Fatal("root schema must set additionalProperties: false")
	}
	eventFields := jsonFieldNames(reflect.TypeOf(Event{}))
	assertSameSet(t, "event property", propertyNames(doc.Properties), eventFields)
	assertSameSet(t, "event required", doc.Required, eventFields)

	usageDef, ok := doc.Defs["usage"]
	if !ok {
		t.Fatal("schema has no usage definition")
	}
	if usageDef.AdditionalProperties == nil || *usageDef.AdditionalProperties {
		t.Fatal("usage definition must set additionalProperties: false")
	}
	usageFields := jsonFieldNames(reflect.TypeOf(Usage{}))
	assertSameSet(t, "usage property", propertyNames(usageDef.Properties), usageFields)
	assertSameSet(t, "usage required", usageDef.Required, usageFields)

	clientDef, ok := doc.Defs["client"]
	if !ok {
		t.Fatal("schema has no client definition")
	}
	if clientDef.AdditionalProperties == nil || *clientDef.AdditionalProperties {
		t.Fatal("client definition must set additionalProperties: false")
	}
	clientFields := jsonFieldNames(reflect.TypeOf(Client{}))
	assertSameSet(t, "client property", propertyNames(clientDef.Properties), clientFields)
	assertSameSet(t, "client required", clientDef.Required, []string{"installId", "app"})
}

func TestSchemaIsBodyFree(t *testing.T) {
	doc := loadSchema(t)
	forbidden := []string{"body", "prompt", "transcript", "content", "payload", "header", "url", "message", "completion", "secret", "hash"}
	check := func(label string, properties map[string]json.RawMessage) {
		for name := range properties {
			lower := strings.ToLower(name)
			for _, bad := range forbidden {
				if strings.Contains(lower, bad) {
					t.Fatalf("%s property %q contains forbidden marker %q", label, name, bad)
				}
			}
		}
	}
	check("event", doc.Properties)
	for name, def := range doc.Defs {
		check(name, def.Properties)
	}
}

func TestEventMarshalMatchesSchema(t *testing.T) {
	doc := loadSchema(t)
	sample := Event{
		RequestID:   "018f4b7c-0000-7000-8000-000000000000",
		OccurredAt:  1767225600000,
		OrgID:       "018f4b7c-0000-7000-8000-000000000001",
		TeamID:      "018f4b7c-0000-7000-8000-000000000002",
		PrincipalID: nil,
		KeyID:       "zhk_00000000000000000000000000_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
		OwnerType:   "team",
		Provider:    "anthropic",
		Model:       "claude-sonnet-4-5",
		Kind:        "chat",
		Protocol:    "pi-native",
		Stream:      true,
		StatusCode:  200,
		Billable:    true,
		Usage: Usage{
			Requests:    1,
			InputTokens: 10,
			CostSource:  CostSourceUnknown,
			UsageStatus: UsageNotReported,
		},
		Client: Client{InstallID: "install-1", App: "zeta"},
	}
	raw, err := json.Marshal(sample)
	if err != nil {
		t.Fatalf("marshal event: %v", err)
	}
	var decoded map[string]json.RawMessage
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unmarshal event: %v", err)
	}
	for key := range decoded {
		if _, ok := doc.Properties[key]; !ok {
			t.Fatalf("event emits undeclared property %q", key)
		}
	}
	for _, required := range doc.Required {
		if _, ok := decoded[required]; !ok {
			t.Fatalf("event omits required property %q", required)
		}
	}
	if string(decoded["principalId"]) != "null" {
		t.Fatalf("team-owned principalId = %s, want null", decoded["principalId"])
	}
}

func TestCostSourceConstants(t *testing.T) {
	want := map[CostSource]string{
		CostSourceGateway:        "gateway",
		CostSourceResponseHeader: "response_header",
		CostSourceCatalog:        "catalog",
		CostSourceUnknown:        "unknown",
	}
	for source, raw := range want {
		if string(source) != raw {
			t.Fatalf("cost source = %q, want %q", source, raw)
		}
	}
}
