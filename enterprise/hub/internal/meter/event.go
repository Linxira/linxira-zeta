// Package meter defines the hub's body-free usage event contract. Parsing
// wire formats is Stage 1c; this package intentionally contains no proxy code.
package meter

// CostSource records where a cost number came from. Quota enforcement never
// trusts cost in this stage; the field exists so coverage can be measured.
type CostSource string

const (
	CostSourceGateway        CostSource = "gateway"
	CostSourceResponseHeader CostSource = "response_header"
	CostSourceCatalog        CostSource = "catalog"
	CostSourceUnknown        CostSource = "unknown"
)

// UsageStatus says whether token/cost data exists for the event. It must
// never be inferred: external ACP workers may not report usage.
type UsageStatus string

const (
	UsageReported      UsageStatus = "reported"
	UsageNotReported   UsageStatus = "not_reported"
	UsageNotApplicable UsageStatus = "not_applicable"
)

// Usage is the normalized token/cost payload.
type Usage struct {
	Requests         int         `json:"requests"`
	InputTokens      int64       `json:"inputTokens"`
	OutputTokens     int64       `json:"outputTokens"`
	CacheReadTokens  int64       `json:"cacheReadTokens"`
	CacheWriteTokens int64       `json:"cacheWriteTokens"`
	CostUsd          float64     `json:"costUsd"`
	CostSource       CostSource  `json:"costSource"`
	UsageStatus      UsageStatus `json:"usageStatus"`
}

// Client is optional attribution. Hostname is omitted unless the operator
// explicitly enables store_hostname.
type Client struct {
	InstallID string `json:"installId"`
	App       string `json:"app"`
	Hostname  string `json:"hostname,omitempty"`
}

// Event is the contract shape of api/usage-event.schema.json.
//
// It never contains prompts, transcripts, tool output, request or response
// bodies, headers, or URLs. Keep this struct and the JSON schema in sync;
// the contract test enforces the field allowlist.
type Event struct {
	RequestID   string  `json:"requestId"`
	OccurredAt  int64   `json:"occurredAt"` // Unix epoch milliseconds, request start
	OrgID       string  `json:"orgId"`
	TeamID      string  `json:"teamId"`
	PrincipalID *string `json:"principalId"`
	KeyID       string  `json:"keyId"` // public id, never the secret
	OwnerType   string  `json:"ownerType"`
	Provider    string  `json:"provider"`
	Model       string  `json:"model"`
	Kind        string  `json:"kind"`
	Protocol    string  `json:"protocol"`
	Stream      bool    `json:"stream"`
	StatusCode  int     `json:"statusCode"`
	Billable    bool    `json:"billable"`
	Usage       Usage   `json:"usage"`
	Client      Client  `json:"client"`
	DurationMs  int64   `json:"durationMs"`
}
