package cli

import (
	"encoding/json"
	"fmt"
	"io"
	"text/tabwriter"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

// writeJSON emits indented JSON to w.
func writeJSON(w io.Writer, v any) error {
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}

// writeTable emits a simple aligned table.
func writeTable(w io.Writer, headers []string, rows [][]string) error {
	tw := tabwriter.NewWriter(w, 0, 4, 2, ' ', 0)
	for i, h := range headers {
		if i > 0 {
			fmt.Fprint(tw, "\t")
		}
		fmt.Fprint(tw, h)
	}
	fmt.Fprintln(tw)
	for _, row := range rows {
		for i, cell := range row {
			if i > 0 {
				fmt.Fprint(tw, "\t")
			}
			fmt.Fprint(tw, cell)
		}
		fmt.Fprintln(tw)
	}
	return tw.Flush()
}

// issuedKeyJSON is the single-object --json shape for key issue/rotate.
type issuedKeyJSON struct {
	ID          string     `json:"id"`
	PublicID    string     `json:"publicId"`
	Token       string     `json:"token"`
	Label       string     `json:"label"`
	OwnerType   string     `json:"ownerType"`
	PrincipalID string     `json:"principalId,omitempty"`
	TeamID      string     `json:"teamId"`
	ExpiresAt   *time.Time `json:"expiresAt,omitempty"`
	Warning     string     `json:"warning"`
}

const secretOnceWarning = "this token is shown once; store it now and never log it"

// issuedKeyView decouples output from the store type so it is unit-testable.
type issuedKeyView struct {
	ID          uuid.UUID
	PublicID    string
	Token       string
	Label       string
	OwnerType   string
	PrincipalID *uuid.UUID
	TeamID      uuid.UUID
	ExpiresAt   *time.Time
}

func viewIssuedKey(issued *store.IssuedKey) *issuedKeyView {
	return &issuedKeyView{
		ID:          issued.ID,
		PublicID:    issued.PublicID,
		Token:       issued.Token,
		Label:       issued.Label,
		OwnerType:   issued.OwnerType,
		PrincipalID: issued.PrincipalID,
		TeamID:      issued.TeamID,
		ExpiresAt:   issued.ExpiresAt,
	}
}

// printIssuedKey implements the secret-routing rule: without --json the secret
// goes to stdout alone (so scripts can capture it) and metadata goes to
// stderr. With --json a single object is emitted. The hash is never printed.
func printIssuedKey(out, errOut io.Writer, asJSON bool, issued *issuedKeyView) error {
	principalID := ""
	if issued.PrincipalID != nil {
		principalID = issued.PrincipalID.String()
	}
	if asJSON {
		return writeJSON(out, issuedKeyJSON{
			ID:          issued.ID.String(),
			PublicID:    issued.PublicID,
			Token:       issued.Token,
			Label:       issued.Label,
			OwnerType:   issued.OwnerType,
			PrincipalID: principalID,
			TeamID:      issued.TeamID.String(),
			ExpiresAt:   issued.ExpiresAt,
			Warning:     secretOnceWarning,
		})
	}

	if _, err := fmt.Fprintln(out, issued.Token); err != nil {
		return err
	}
	fmt.Fprintf(errOut, "public id: %s\nlabel: %s\nowner: %s\n", issued.PublicID, issued.Label, issued.OwnerType)
	if principalID != "" {
		fmt.Fprintf(errOut, "principal: %s\n", principalID)
	}
	if issued.ExpiresAt != nil {
		fmt.Fprintf(errOut, "expires: %s\n", issued.ExpiresAt.UTC().Format(time.RFC3339))
	}
	fmt.Fprintln(errOut, secretOnceWarning)
	return nil
}
