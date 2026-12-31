// Command zeta-hub is the standalone enterprise gateway binary. It is not
// imported by zetacode serve, Zeta Terminal, npm packages, or local profiles.
package main

import (
	"os"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/cli"
)

func main() {
	os.Exit(cli.Execute(os.Args[1:], os.Stdout, os.Stderr))
}
