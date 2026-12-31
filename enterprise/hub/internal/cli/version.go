package cli

import (
	"fmt"
	"runtime"
	"runtime/debug"

	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/migrations"
)

type versionInfo struct {
	Version       string `json:"version"`
	SchemaVersion uint   `json:"schemaVersion"`
	GoVersion     string `json:"goVersion"`
	Commit        string `json:"commit,omitempty"`
}

func newVersionCommand(a *app) *cobra.Command {
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "version",
		Short: "Print binary, schema, and build information",
		Args:  cobra.NoArgs,
		RunE: func(_ *cobra.Command, _ []string) error {
			info := versionInfo{
				Version:       Version,
				SchemaVersion: migrations.LatestVersion(),
				GoVersion:     runtime.Version(),
				Commit:        buildCommit(),
			}
			if asJSON {
				return writeJSON(a.stdout, info)
			}
			commit := ""
			if info.Commit != "" {
				commit = " " + info.Commit
			}
			_, err := fmt.Fprintf(a.stdout, "zeta-hub %s (schema %d, %s)%s\n",
				info.Version, info.SchemaVersion, info.GoVersion, commit)
			return err
		},
	}
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	return cmd
}

func buildCommit() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return ""
	}
	for _, setting := range info.Settings {
		if setting.Key == "vcs.revision" {
			if len(setting.Value) > 12 {
				return setting.Value[:12]
			}
			return setting.Value
		}
	}
	return ""
}
