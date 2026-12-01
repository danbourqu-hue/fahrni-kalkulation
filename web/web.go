// Package web enthält die eingebaute Oberfläche.
package web

import (
	"embed"
	"io/fs"
)

//go:embed static
var files embed.FS

func Files() fs.FS {
	f, _ := fs.Sub(files, "static")
	return f
}
